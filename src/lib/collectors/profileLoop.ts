import { execFile } from 'node:child_process';
import { evaluatePointAlerts, sanitizeTelemetryText } from '../analytics';
import type { DeviceInfo, LogEntry, SessionData, TelemetrySettings } from '../types';
import {
  parseAdbDevices,
  parseAndroidSample,
  parseCpuCoreCount,
  parseDfKilobytes,
  parseGetprop,
  parseMaxFreqGhz,
  parseProcMeminfoKb,
  parseUptimeSeconds,
  splitMarkedSections,
  type AndroidRawSample,
} from './androidParse';
import { deviceFromIosInfo, iosBatteryPercent, IOS_COLLECTION_LIMIT, parseIosDeviceList, parseKeyValueDump } from './iosParse';
import { buildReplaySample, REPLAY_FRAME_COUNT, REPLAY_PACKAGE } from './replayCapture';

export interface ProfileStore {
  readSession(id: string): SessionData | null;
  writeSession(session: SessionData): void;
  readSettings(): TelemetrySettings;
}

interface ActiveJob {
  sessionId: string;
  kind: 'adb' | 'ios' | 'capture-replay';
  serial: string | null;
  packageName: string;
  paused: boolean;
  busy: boolean;
  nextAt: number;
  replayIndex: number;
  prevProcStat: string | null;
  prevNetRx: number | null;
  prevNetTx: number | null;
  warned: Set<string>;
  seenLogs: Set<string>;
  timer: ReturnType<typeof setInterval> | null;
}

export interface ProfileStartRequest {
  name?: string;
  serial?: string;
  packageName?: string;
  appName?: string;
  version?: string;
  categories?: string[];
  authorizedConsent?: boolean;
  samplingMode?: TelemetrySettings['samplingMode'];
}

const jobs = new Map<string, ActiveJob>();
const locks = new Map<string, Promise<unknown>>();
let store: ProfileStore | null = null;

const INTERVALS: Record<TelemetrySettings['samplingMode'], number> = {
  low: 2000,
  standard: 1000,
  deep: 250,
};

export function attachProfileStore(next: ProfileStore): void {
  store = next;
}

export function isProfiling(sessionId: string): boolean {
  const job = jobs.get(sessionId);
  return Boolean(job && !job.paused);
}

export function withCollectorLock<T>(sessionId: string, fn: () => Promise<T> | T): Promise<T> {
  const prev = locks.get(sessionId) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  locks.set(
    sessionId,
    run.then(
      () => undefined,
      () => undefined
    )
  );
  return run;
}

function requireStore(): ProfileStore {
  if (!store) throw new Error('Profile store is not attached');
  return store;
}

function adbBin(): string {
  return process.env.ADB_PATH || 'adb';
}

export function execCommand(
  command: string,
  args: string[],
  timeoutMs = 8000,
  encoding: BufferEncoding | 'buffer' = 'utf8'
): Promise<{ stdout: string | Buffer; stderr: string; code: number; missing: boolean }> {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, encoding: encoding === 'buffer' ? 'buffer' : 'utf8' },
      (error, stdout, stderr) => {
        const code = (error as NodeJS.ErrnoException | null)?.code;
        resolve({
          stdout: stdout ?? (encoding === 'buffer' ? Buffer.alloc(0) : ''),
          stderr: String(stderr ?? error?.message ?? ''),
          code: error ? 1 : 0,
          missing: code === 'ENOENT',
        });
      }
    );
  });
}

function assertId(value: string, label: string): string {
  if (!/^[A-Za-z0-9._:-]+$/.test(value)) {
    throw new Error(`${label} contains unsupported characters`);
  }
  return value;
}

function newSessionId(): string {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '_');
  return `SESSION_${stamp}_${Math.floor(100 + Math.random() * 900)}`;
}

async function adbShell(serial: string, script: string, timeoutMs = 12000): Promise<string> {
  const oneLine = script
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join('; ');
  const result = await execCommand(adbBin(), ['-s', serial, 'shell', oneLine], timeoutMs);
  if (result.missing) throw new Error('adb is not installed or not on PATH');
  if (result.code !== 0 && !String(result.stdout).trim()) {
    throw new Error(result.stderr.trim() || 'adb shell failed');
  }
  return String(result.stdout);
}

export async function scanHostDevices(): Promise<{
  devices: DeviceInfo[];
  tools: { adb: boolean; ios: boolean };
  notes: string[];
}> {
  const notes: string[] = [];
  const devices: DeviceInfo[] = [];

  const adbList = await execCommand(adbBin(), ['devices', '-l'], 4000);
  const adbOk = !adbList.missing && adbList.code === 0;
  if (adbList.missing) notes.push('adb was not found on PATH. Install Android platform-tools to profile a USB device.');
  else if (adbList.code !== 0) notes.push(`adb devices failed: ${adbList.stderr.trim() || 'unknown error'}`);

  if (adbOk) {
    for (const row of parseAdbDevices(String(adbList.stdout))) {
      if (row.state !== 'device') {
        notes.push(`${row.serial} is ${row.state}. Unlock the phone and accept the USB debugging prompt.`);
        continue;
      }
      try {
        devices.push(await readAndroidDevice(row.serial, row.model, row.usb));
      } catch (error) {
        notes.push(`${row.serial}: ${error instanceof Error ? error.message : 'device read failed'}`);
      }
    }
  }

  const iosIds = await execCommand('idevice_id', ['-l'], 4000);
  const iosOk = !iosIds.missing && iosIds.code === 0;
  if (iosIds.missing) {
    notes.push('idevice_id was not found. iOS discovery needs libimobiledevice, or Xcode devicectl on macOS.');
  } else if (iosIds.code !== 0) {
    notes.push(`idevice_id failed: ${iosIds.stderr.trim() || 'unknown error'}`);
  } else {
    for (const udid of parseIosDeviceList(String(iosIds.stdout))) {
      const info = await execCommand('ideviceinfo', ['-u', udid], 6000);
      const battery = await execCommand('ideviceinfo', ['-u', udid, '-q', 'com.apple.mobile.battery'], 6000);
      if (info.code !== 0) {
        notes.push(`${udid}: ideviceinfo failed`);
        continue;
      }
      devices.push(deviceFromIosInfo(parseKeyValueDump(String(info.stdout)), parseKeyValueDump(String(battery.stdout))));
    }
  }

  return { devices, tools: { adb: adbOk, ios: iosOk }, notes };
}

async function readAndroidDevice(serial: string, fallbackModel: string | null, usb: boolean): Promise<DeviceInfo> {
  const safeSerial = assertId(serial, 'serial');
  const blob = await adbShell(
    safeSerial,
    [
      'echo ---GETPROP---',
      'getprop',
      'echo ---CPUINFO---',
      'cat /proc/cpuinfo',
      'echo ---MEMINFO---',
      'cat /proc/meminfo',
      'echo ---FREQ---',
      'cat /sys/devices/system/cpu/cpu0/cpufreq/cpuinfo_max_freq 2>/dev/null || echo 0',
      'echo ---DF---',
      'df -k /data 2>/dev/null || df -k /',
      'echo ---UPTIME---',
      'cat /proc/uptime',
    ].join('\n')
  );
  const sections = splitMarkedSections(`\n${blob}`);
  const props = parseGetprop(sections.GETPROP ?? '');
  const cores = parseCpuCoreCount(sections.CPUINFO ?? '') ?? 0;
  const mem = parseProcMeminfoKb(sections.MEMINFO ?? '');
  const df = parseDfKilobytes(sections.DF ?? '');
  const freq = parseMaxFreqGhz(sections.FREQ ?? '');
  const uptime = parseUptimeSeconds(sections.UPTIME ?? '');

  return {
    deviceId: safeSerial,
    manufacturer: props['ro.product.manufacturer'] || (safeSerial.startsWith('emulator-') ? 'Android Emulator' : 'Android'),
    model: props['ro.product.model'] || fallbackModel || safeSerial,
    osName: 'Android',
    osVersion: props['ro.build.version.release'] || 'unknown',
    buildNumber: props['ro.build.display.id'] || props['ro.build.id'] || '',
    securityPatch: props['ro.build.version.security_patch'] || '',
    cpuArchitecture: props['ro.product.cpu.abi'] || 'arm64-v8a',
    cpuCores: cores,
    maxFreqGhz: freq ?? 0,
    totalRamMb: mem.totalKb ? Math.round(mem.totalKb / 1024) : 0,
    availableRamMb: mem.availableKb ? Math.round(mem.availableKb / 1024) : 0,
    totalStorageGb: df.totalKb ? Math.round((df.totalKb / 1024 / 1024) * 10) / 10 : 0,
    usedStorageGb: df.usedKb ? Math.round((df.usedKb / 1024 / 1024) * 10) / 10 : 0,
    connectionMode: usb ? 'USB / ADB' : 'Wireless ADB',
    connected: true,
    uptimeSeconds: uptime ?? undefined,
    capabilities: {
      deviceCpu: 'available',
      appCpu: 'available',
      perCoreCpu: 'available',
      dalvikHeap: 'available',
      nativeHeap: 'available',
      batteryDrainApp: 'estimated',
      thermalState: 'available',
      frameJank: 'available',
      anrDiagnostics: 'restricted',
      networkSpeed: 'available',
    },
  };
}

export async function listAndroidPackages(serial: string): Promise<Array<{ packageName: string; versionName: string }>> {
  const safeSerial = assertId(serial, 'serial');
  const listed = await adbShell(safeSerial, 'pm list packages -3');
  const packages = [...String(listed).matchAll(/^package:(\S+)/gm)].map((match) => match[1]);
  const apps: Array<{ packageName: string; versionName: string }> = [];
  for (const packageName of packages.slice(0, 40)) {
    if (!/^[A-Za-z][\w.]*$/.test(packageName)) continue;
    const dumped = await adbShell(safeSerial, `dumpsys package ${packageName} | grep -m 1 versionName`);
    const version = dumped.match(/versionName=(\S+)/)?.[1] ?? '';
    apps.push({ packageName, versionName: version });
  }
  return apps;
}

function blankSession(input: {
  name: string;
  source: NonNullable<SessionData['collectionSource']>;
  device: DeviceInfo;
  packageName: string;
  appName: string;
  version: string;
  pid: number;
  categories: string[];
  samplingMode: TelemetrySettings['samplingMode'];
  intervalMs: number;
  transport: 'adb' | 'ios' | 'capture-replay';
  serial: string | null;
  overheadNote: string;
}): SessionData {
  const now = new Date().toISOString();
  return {
    schemaVersion: '2.2.0',
    sessionId: newSessionId(),
    name: input.name,
    collectionSource: input.source,
    collector: {
      transport: input.transport,
      serial: input.serial,
      packageName: input.packageName,
      lastSampleDurationMs: null,
      overheadNote: input.overheadNote,
    },
    startTime: now,
    endTime: null,
    status: 'running',
    samplingMode: input.samplingMode,
    samplingIntervalMs: input.intervalMs,
    monitoringOverheadCpuPct: 0,
    monitoringOverheadRamMb: 0,
    authorizedConsent: true,
    selectedCategories: input.categories,
    device: input.device,
    application: {
      packageName: input.packageName,
      appName: input.appName,
      version: input.version || 'unknown',
      buildNumber: input.version || 'unknown',
      pid: input.pid,
      coldStartMs: 0,
      warmStartMs: 0,
      hotStartMs: 0,
      hashUserId: 'not-collected',
    },
    metrics: [],
    sdks: [],
    apis: [],
    screens: [],
    logs: [],
    crashes: [],
    marks: [
      {
        id: `MK_${Date.now()}`,
        timestamp: now,
        offsetMs: 0,
        label: 'Session started',
        category: 'journey',
        note: `Collecting ${input.categories.join(', ') || 'default metrics'} via ${input.transport}`,
      },
    ],
    alerts: [],
    cpuHotspots: [],
    threadSamples: [],
    flameFrames: [],
    memoryByComponent: [],
    notes: input.overheadNote,
  };
}

function pushLog(session: SessionData, level: LogEntry['level'], module: string, message: string, offsetMs: number): void {
  const settings = requireStore().readSettings();
  const masked = settings.maskSensitiveData ? sanitizeTelemetryText(message) : { sanitized: message, maskedCount: 0 };
  session.logs.push({
    id: `LOG_${Date.now()}_${session.logs.length}`,
    timestamp: new Date().toISOString(),
    offsetMs,
    level,
    module,
    message: masked.sanitized,
    threadId: 'collector',
    traceId: session.sessionId,
    sessionId: session.sessionId,
    masked: masked.maskedCount > 0,
  });
  if (session.logs.length > 400) session.logs.splice(0, session.logs.length - 400);
}

function rememberWarnings(job: ActiveJob, session: SessionData, warnings: string[], offsetMs: number): void {
  for (const warning of warnings) {
    if (job.warned.has(warning)) continue;
    job.warned.add(warning);
    pushLog(session, 'WARN', 'Collector', warning, offsetMs);
  }
}

async function readAndroidSample(
  serial: string,
  packageName: string,
  intervalMs: number,
  prev: { proc: string | null; rx: number | null; tx: number | null }
): Promise<AndroidRawSample> {
  const blob = await adbShell(
    serial,
    [
      'echo ---CPUINFO---',
      'dumpsys cpuinfo',
      'echo ---MEMINFO---',
      `dumpsys meminfo ${packageName}`,
      'echo ---PROCMEM---',
      'cat /proc/meminfo',
      'echo ---GFXINFO---',
      `dumpsys gfxinfo ${packageName}`,
      'echo ---BATTERY---',
      'dumpsys battery',
      'echo ---ACTIVITY---',
      'dumpsys activity activities | grep -E "topResumedActivity|mResumedActivity" | head -n 5',
      'echo ---THERMAL---',
      'dumpsys thermalservice',
      'echo ---PROCSTAT---',
      'cat /proc/stat',
      'echo ---WIFI---',
      'dumpsys wifi | grep -E "curState|Link speed|CONNECTED" | head -n 20',
      'echo ---TELEPHONY---',
      'dumpsys telephony.registry | grep -E "mDataConnectionState|mDataNetworkType" | head -n 10',
      'echo ---PROC---',
      `pid=$(pidof ${packageName} | awk '{print $1}')`,
      'echo "PID:${pid}"',
      'if [ -n "$pid" ]; then echo "THREADS:$(ls /proc/$pid/task 2>/dev/null | wc -l)"; fi',
      `uid=$(dumpsys package ${packageName} | sed -n 's/.*userId=\\([0-9][0-9]*\\).*/\\1/p' | head -n 1)`,
      'echo "UID:${uid}"',
      'rx=""; tx=""',
      'if [ -n "$uid" ] && [ -r /proc/net/xt_qtaguid/stats ]; then',
      `  rx=$(awk -v u="$uid" '$4==u {s+=$6} END {print s+0}' /proc/net/xt_qtaguid/stats)`,
      `  tx=$(awk -v u="$uid" '$4==u {s+=$8} END {print s+0}' /proc/net/xt_qtaguid/stats)`,
      'fi',
      'if [ -z "$rx" ] && [ -n "$uid" ] && [ -r "/proc/uid_stat/$uid/tcp_rcv" ]; then',
      '  rx=$(cat /proc/uid_stat/$uid/tcp_rcv)',
      '  tx=$(cat /proc/uid_stat/$uid/tcp_snd)',
      'fi',
      'echo "NETBYTES:${rx}:${tx}"',
    ].join('\n')
  );
  const sections = splitMarkedSections(`\n${blob}`);
  const proc = sections.PROC ?? '';
  const pid = Number(proc.match(/PID:(\d+)/)?.[1] ?? '');
  const threads = Number(proc.match(/THREADS:(\d+)/)?.[1] ?? '');
  const net = proc.match(/NETBYTES:(\d+):(\d+)/);
  await execCommand(adbBin(), ['-s', serial, 'shell', 'dumpsys', 'gfxinfo', packageName, 'reset'], 4000);

  return {
    packageName,
    cpuCores: 0,
    intervalMs,
    cpuinfo: sections.CPUINFO ?? '',
    meminfo: sections.MEMINFO ?? '',
    procMeminfo: sections.PROCMEM ?? '',
    gfxinfo: sections.GFXINFO ?? '',
    battery: sections.BATTERY ?? '',
    activity: sections.ACTIVITY ?? '',
    thermal: sections.THERMAL ?? '',
    procStat: sections.PROCSTAT ?? '',
    prevProcStat: prev.proc,
    wifi: sections.WIFI ?? '',
    telephony: sections.TELEPHONY ?? '',
    threadCount: Number.isFinite(threads) && threads > 0 ? threads : null,
    pid: Number.isFinite(pid) && pid > 0 ? pid : null,
    netRxBytes: net ? Number(net[1]) : null,
    netTxBytes: net ? Number(net[2]) : null,
    prevNetRxBytes: prev.rx,
    prevNetTxBytes: prev.tx,
  };
}

async function appendAndroidSample(job: ActiveJob, session: SessionData): Promise<void> {
  const serial = job.serial;
  if (!serial) throw new Error('Android profile is missing a device serial');
  const started = Date.now();
  const raw = await readAndroidSample(serial, job.packageName, session.samplingIntervalMs, {
    proc: job.prevProcStat,
    rx: job.prevNetRx,
    tx: job.prevNetTx,
  });
  const parsed = parseAndroidSample(raw);
  const offsetMs = session.metrics.length === 0 ? 0 : session.metrics[session.metrics.length - 1].offsetMs + session.samplingIntervalMs;
  if (!parsed.ok) {
    rememberWarnings(job, session, parsed.warnings, offsetMs);
    pushLog(session, 'ERROR', 'Collector', 'Sample dropped because CPU, memory, FPS, or battery could not be read.', offsetMs);
    return;
  }
  job.prevProcStat = raw.procStat || job.prevProcStat;
  job.prevNetRx = raw.netRxBytes;
  job.prevNetTx = raw.netTxBytes;
  const point = { ...parsed.point, timestamp: new Date().toISOString(), offsetMs };
  session.metrics.push(point);
  if (session.metrics.length > 3600) session.metrics.splice(0, session.metrics.length - 3600);
  if (parsed.pid && session.application.pid !== parsed.pid) session.application.pid = parsed.pid;
  session.threadSamples = parsed.threadSamples;
  session.memoryByComponent = parsed.memoryByComponent;
  noteScreen(session, parsed.screen, offsetMs);
  const baseline = session.metrics[0]?.appMemoryMb ?? point.appMemoryMb;
  const freshAlerts = evaluatePointAlerts(point, baseline, requireStore().readSettings().thresholds).filter(
    (alert) => !session.alerts.some((existing) => existing.category === alert.category && Math.abs(existing.offsetMs - alert.offsetMs) < 5000)
  );
  session.alerts = [...freshAlerts, ...session.alerts].slice(0, 50);
  rememberWarnings(job, session, parsed.warnings, offsetMs);
  if (session.collector) session.collector.lastSampleDurationMs = Date.now() - started;
  await appendLogcat(job, session, serial, offsetMs);
}

async function appendLogcat(job: ActiveJob, session: SessionData, serial: string, offsetMs: number): Promise<void> {
  const result = await execCommand(adbBin(), ['-s', serial, 'logcat', '-d', '-t', '30', '-v', 'threadtime', '*:W'], 5000);
  if (result.missing || result.code !== 0) {
    rememberWarnings(job, session, ['logcat could not be read'], offsetMs);
    return;
  }
  for (const line of String(result.stdout).split(/\r?\n/)) {
    if (!line.includes(job.packageName)) continue;
    const levelToken = line.match(/\s([WEF])\s/)?.[1];
    const level = levelToken === 'E' ? 'ERROR' : levelToken === 'F' ? 'FATAL' : 'WARN';
    const message = line.slice(0, 500);
    if (job.seenLogs.has(message)) continue;
    job.seenLogs.add(message);
    pushLog(session, level, 'logcat', message, offsetMs);
  }
}

async function appendReplaySample(job: ActiveJob, session: SessionData): Promise<void> {
  const started = Date.now();
  const raw = buildReplaySample(job.replayIndex);
  job.replayIndex = (job.replayIndex + 1) % REPLAY_FRAME_COUNT;
  const parsed = parseAndroidSample(raw);
  const offsetMs = session.metrics.length === 0 ? 0 : session.metrics[session.metrics.length - 1].offsetMs + session.samplingIntervalMs;
  if (!parsed.ok) {
    pushLog(session, 'ERROR', 'Replay', parsed.warnings.join(' '), offsetMs);
    return;
  }
  const point = { ...parsed.point, timestamp: new Date().toISOString(), offsetMs };
  session.metrics.push(point);
  session.threadSamples = parsed.threadSamples;
  session.memoryByComponent = parsed.memoryByComponent;
  noteScreen(session, parsed.screen, offsetMs);
  const baseline = session.metrics[0]?.appMemoryMb ?? point.appMemoryMb;
  const freshAlerts = evaluatePointAlerts(point, baseline, requireStore().readSettings().thresholds).filter(
    (alert) => !session.alerts.some((existing) => existing.category === alert.category && Math.abs(existing.offsetMs - alert.offsetMs) < 5000)
  );
  session.alerts = [...freshAlerts, ...session.alerts].slice(0, 50);
  if (session.collector) session.collector.lastSampleDurationMs = Date.now() - started;
  if (session.metrics.length === 1) {
    pushLog(session, 'INFO', 'Replay', 'Playing a recorded Android dumpsys capture through the same parser used for USB devices.', 0);
  }
}

function noteScreen(session: SessionData, screen: string, offsetMs: number): void {
  const events = session.lifecycleEvents ?? [];
  if (events.at(-1)?.event === screen) return;
  session.lifecycleEvents = [
    ...events,
    {
      id: `LC_${offsetMs}`,
      timestamp: new Date().toISOString(),
      offsetMs,
      event: screen,
      foreground: true,
      detail: 'Resumed activity reported by dumpsys activity',
    },
  ];
}

async function tick(sessionId: string): Promise<void> {
  const job = jobs.get(sessionId);
  if (!job || job.paused || job.busy) return;
  if (Date.now() < job.nextAt) return;
  job.busy = true;
  try {
    await withCollectorLock(sessionId, async () => {
      const session = requireStore().readSession(sessionId);
      if (!session || session.status !== 'running') return;
      job.nextAt = Date.now() + Math.max(250, session.samplingIntervalMs);
      if (job.kind === 'capture-replay') await appendReplaySample(job, session);
      else if (job.kind === 'adb') await appendAndroidSample(job, session);
      else await appendIosNote(job, session);
      requireStore().writeSession(session);
    });
  } finally {
    job.busy = false;
  }
}

async function appendIosNote(job: ActiveJob, session: SessionData): Promise<void> {
  const offsetMs = session.metrics.at(-1)?.offsetMs ?? 0;
  if (!job.serial) return;
  const battery = await execCommand('ideviceinfo', ['-u', job.serial, '-q', 'com.apple.mobile.battery'], 5000);
  const level = battery.code === 0 ? iosBatteryPercent(parseKeyValueDump(String(battery.stdout))) : null;
  const message = level === null ? IOS_COLLECTION_LIMIT : `${IOS_COLLECTION_LIMIT} Battery level read from the device: ${level}%.`;
  rememberWarnings(job, session, [message], offsetMs);
}

async function pauseOtherJobs(exceptId: string): Promise<void> {
  const ids = [...jobs.keys()].filter((id) => id !== exceptId);
  for (const id of ids) {
    try {
      await pauseProfile(id);
    } catch {
      stopJob(id);
    }
  }
}

function arm(job: ActiveJob): void {
  if (job.timer) clearInterval(job.timer);
  job.timer = setInterval(() => {
    void tick(job.sessionId);
  }, 250);
}

function stopJob(sessionId: string): void {
  const job = jobs.get(sessionId);
  if (!job) return;
  if (job.timer) clearInterval(job.timer);
  jobs.delete(sessionId);
}

export async function startAndroidProfile(input: ProfileStartRequest): Promise<SessionData> {
  if (!input.authorizedConsent) throw new Error('Device profiling requires explicit authorization');
  if (!input.serial) throw new Error('Choose a connected Android device');
  if (!input.packageName) throw new Error('Choose an application package');
  const serial = assertId(input.serial, 'serial');
  const packageName = input.packageName.trim();
  if (!/^[A-Za-z][\w.]*$/.test(packageName)) throw new Error('Package name is not valid');

  const scanned = await scanHostDevices();
  const device = scanned.devices.find((item) => item.deviceId === serial && item.osName === 'Android');
  if (!device) throw new Error(scanned.notes[0] || `Android device ${serial} is not connected`);

  const versionDump = await adbShell(serial, `dumpsys package ${packageName} | grep -m 1 versionName`);
  const versionName = versionDump.match(/versionName=(\S+)/)?.[1] || input.version || 'unknown';
  const settings = requireStore().readSettings();
  const samplingMode = input.samplingMode ?? settings.samplingMode;
  const session = blankSession({
    name: input.name?.trim() || `${device.model} ${packageName}`,
    source: 'adb',
    device,
    packageName,
    appName: input.appName?.trim() || packageName,
    version: versionName,
    pid: 0,
    categories: input.categories?.length ? input.categories : ['CPU', 'Memory', 'Render', 'Network', 'Energy'],
    samplingMode,
    intervalMs: INTERVALS[samplingMode],
    transport: 'adb',
    serial,
    overheadNote:
      'Host round-trip time is recorded per sample. On-device collector CPU is not separated from the app under test, so overhead CPU stays 0 until a differential measurement is taken.',
  });
  pushLog(
    session,
    'INFO',
    'Collector',
    `ADB profiling started for ${packageName} on ${serial}. CPU is the dumpsys cpuinfo percentage of one core and can exceed 100 on multi-core devices.`,
    0
  );

  const job: ActiveJob = {
    sessionId: session.sessionId,
    kind: 'adb',
    serial,
    packageName,
    paused: false,
    busy: false,
    nextAt: Date.now(),
    replayIndex: 0,
    prevProcStat: null,
    prevNetRx: null,
    prevNetTx: null,
    warned: new Set(),
    seenLogs: new Set(),
    timer: null,
  };
  await pauseOtherJobs(session.sessionId);
  requireStore().writeSession(session);
  jobs.set(session.sessionId, job);
  await tick(session.sessionId);
  arm(job);
  return requireStore().readSession(session.sessionId) ?? session;
}

export async function startIosProfile(input: ProfileStartRequest): Promise<SessionData> {
  if (!input.authorizedConsent) throw new Error('Device profiling requires explicit authorization');
  if (!input.serial) throw new Error('Choose a connected iOS device');
  const serial = assertId(input.serial, 'serial');
  const scanned = await scanHostDevices();
  const device = scanned.devices.find((item) => item.deviceId === serial && item.osName === 'iOS');
  if (!device) throw new Error(`iOS device ${serial} is not connected`);
  const settings = requireStore().readSettings();
  const samplingMode = input.samplingMode ?? settings.samplingMode;
  const session = blankSession({
    name: input.name?.trim() || `${device.model} iOS session`,
    source: 'ios',
    device,
    packageName: input.packageName?.trim() || 'unknown.ios.app',
    appName: input.appName?.trim() || device.model,
    version: input.version || 'unknown',
    pid: 0,
    categories: input.categories ?? ['Battery'],
    samplingMode,
    intervalMs: INTERVALS[samplingMode],
    transport: 'ios',
    serial,
    overheadNote: IOS_COLLECTION_LIMIT,
  });
  pushLog(session, 'WARN', 'iOS', IOS_COLLECTION_LIMIT, 0);
  const job: ActiveJob = {
    sessionId: session.sessionId,
    kind: 'ios',
    serial,
    packageName: session.application.packageName,
    paused: false,
    busy: false,
    nextAt: Date.now(),
    replayIndex: 0,
    prevProcStat: null,
    prevNetRx: null,
    prevNetTx: null,
    warned: new Set(),
    seenLogs: new Set(),
    timer: null,
  };
  await pauseOtherJobs(session.sessionId);
  requireStore().writeSession(session);
  jobs.set(session.sessionId, job);
  await tick(session.sessionId);
  arm(job);
  return requireStore().readSession(session.sessionId) ?? session;
}

export async function startReplayProfile(input: ProfileStartRequest = {}): Promise<SessionData> {
  const settings = requireStore().readSettings();
  const samplingMode = input.samplingMode ?? settings.samplingMode;
  const session = blankSession({
    name: input.name?.trim() || 'Android capture replay',
    source: 'capture-replay',
    device: {
      deviceId: 'CAPTURE_REPLAY_ANDROID',
      manufacturer: 'Example',
      model: 'Recorded Android capture',
      osName: 'Android',
      osVersion: '14',
      buildNumber: 'replay',
      securityPatch: '',
      cpuArchitecture: 'arm64-v8a',
      cpuCores: 8,
      maxFreqGhz: 3.1,
      totalRamMb: Math.round(8024124 / 1024),
      availableRamMb: Math.round(3011224 / 1024),
      totalStorageGb: 128,
      usedStorageGb: 64,
      connectionMode: 'USB / ADB',
      connected: false,
      capabilities: {
        deviceCpu: 'available',
        appCpu: 'available',
        perCoreCpu: 'available',
        dalvikHeap: 'available',
        nativeHeap: 'available',
        batteryDrainApp: 'estimated',
        thermalState: 'available',
        frameJank: 'available',
        anrDiagnostics: 'restricted',
        networkSpeed: 'available',
      },
    },
    packageName: REPLAY_PACKAGE,
    appName: input.appName?.trim() || 'Example Mobile',
    version: '1.0.0',
    pid: 4321,
    categories: ['CPU', 'Memory', 'Render', 'Network', 'Energy'],
    samplingMode,
    intervalMs: INTERVALS[samplingMode],
    transport: 'capture-replay',
    serial: null,
    overheadNote: 'Samples are parsed from recorded dumpsys, gfxinfo, meminfo, battery, and /proc/stat text. They are not random placeholders.',
  });
  const job: ActiveJob = {
    sessionId: session.sessionId,
    kind: 'capture-replay',
    serial: null,
    packageName: REPLAY_PACKAGE,
    paused: false,
    busy: false,
    nextAt: Date.now(),
    replayIndex: 0,
    prevProcStat: null,
    prevNetRx: null,
    prevNetTx: null,
    warned: new Set(),
    seenLogs: new Set(),
    timer: null,
  };
  await pauseOtherJobs(session.sessionId);
  requireStore().writeSession(session);
  jobs.set(session.sessionId, job);
  await tick(session.sessionId);
  arm(job);
  return requireStore().readSession(session.sessionId) ?? session;
}

export async function pauseProfile(sessionId: string): Promise<SessionData> {
  return withCollectorLock(sessionId, async () => {
    const session = requireStore().readSession(sessionId);
    if (!session) throw new Error('Session not found');
    const job = jobs.get(sessionId);
    if (job) job.paused = true;
    session.status = 'paused';
    requireStore().writeSession(session);
    return session;
  });
}

export async function resumeProfile(sessionId: string): Promise<SessionData> {
  const existing = requireStore().readSession(sessionId);
  if (!existing) throw new Error('Session not found');
  if (existing.status === 'completed') throw new Error('This session is stopped. Start a new profiling session.');
  if (!existing.collector) {
    throw new Error('This session is a recorded example. Connect a device or replay the sample capture to collect CPU, memory, FPS, and render timings.');
  }
  await pauseOtherJobs(sessionId);
  let job = jobs.get(sessionId);
  if (!job) {
    job = {
      sessionId,
      kind: existing.collector.transport,
      serial: existing.collector.serial,
      packageName: existing.collector.packageName,
      paused: false,
      busy: false,
      nextAt: Date.now(),
      replayIndex: existing.metrics.length % REPLAY_FRAME_COUNT,
      prevProcStat: null,
      prevNetRx: null,
      prevNetTx: null,
      warned: new Set(),
      seenLogs: new Set(existing.logs.map((log) => log.message)),
      timer: null,
    };
    jobs.set(sessionId, job);
    arm(job);
  }
  job.paused = false;
  return withCollectorLock(sessionId, async () => {
    const session = requireStore().readSession(sessionId);
    if (!session) throw new Error('Session not found');
    session.status = 'running';
    session.endTime = null;
    requireStore().writeSession(session);
    return session;
  });
}

export async function stopProfile(sessionId: string): Promise<SessionData | null> {
  stopJob(sessionId);
  return withCollectorLock(sessionId, async () => {
    const session = requireStore().readSession(sessionId);
    if (!session) return null;
    session.status = 'completed';
    session.endTime = new Date().toISOString();
    requireStore().writeSession(session);
    return session;
  });
}

export async function captureAndroidScreenshot(serial: string): Promise<Buffer> {
  const safe = assertId(serial, 'serial');
  const result = await execCommand(adbBin(), ['-s', safe, 'exec-out', 'screencap', '-p'], 15000, 'buffer');
  if (result.missing) throw new Error('adb is not installed');
  const buffer = Buffer.isBuffer(result.stdout) ? result.stdout : Buffer.from(result.stdout);
  if (result.code !== 0 || buffer.length < 32) {
    throw new Error(result.stderr.trim() || 'screencap failed');
  }
  return buffer;
}

export async function captureAndroidTrace(serial: string, destFile: string): Promise<{ bytes: number; pulledTo: string }> {
  const safe = assertId(serial, 'serial');
  const remote = '/data/misc/perfetto-traces/mpidp.pftrace';
  const recorded = await execCommand(
    adbBin(),
    ['-s', safe, 'shell', 'perfetto', '-o', remote, '-t', '3s', 'sched', 'freq', 'idle', 'am', 'wm', 'gfx', 'view'],
    20000
  );
  if (recorded.missing) throw new Error('adb is not installed');
  if (recorded.code !== 0) {
    throw new Error(recorded.stderr.trim() || String(recorded.stdout).trim() || 'perfetto capture failed');
  }
  const pulled = await execCommand(adbBin(), ['-s', safe, 'pull', remote, destFile], 15000);
  if (pulled.code !== 0) throw new Error(pulled.stderr.trim() || 'adb pull failed');
  const { statSync } = await import('node:fs');
  return { bytes: statSync(destFile).size, pulledTo: destFile };
}

export function selfTestProfile(): { frames: number; sample: ReturnType<typeof parseAndroidSample> } {
  return { frames: REPLAY_FRAME_COUNT, sample: parseAndroidSample(buildReplaySample(0)) };
}
