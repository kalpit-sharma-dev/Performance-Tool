import { execFile } from 'node:child_process';
import { evaluatePointAlerts, sanitizeTelemetryText } from '../analytics';
import type { DeviceInfo, LogEntry, MetricPoint, SessionData, TelemetrySettings } from '../types';
import {
  crashFromEvent,
  parseBatteryMah,
  parseArtGc,
  parseDeviceEvents,
  parseFrameLogs,
  ioRateKbPerSec,
  parseProcIo,
  parseRefreshHz,
  screensFromMetrics,
  storageFromIo,
} from './androidEvents';
import { parseHttpExchanges, parseOsStateLines } from './httpCalls';
import { resolveAdb, resolveHostTool } from './hostTools';
import { nextUiTap, parseUiAutomator, parseVisibleViews } from './uiExplore';
import type { LaunchCpuSnapshot } from '../types';
import {
  parseAndroidOsFacts,
  parseAdbDevices,
  batteryPowerMw,
  gpuPercentFromCounters,
  appCpuPercentFromTicks,
  deviceCpuPercentFromProc,
  parseAndroidSample,
  parseAppCpuTicks,
  parseCpuThreads,
  parseGpuSample,
  parseThreadCount,
  parseUidIoStats,
  parseUidNetBytes,
  parsePmPackageList,
  parseLauncherComponent,
  parseCpuCoreCount,
  parseCpuinfo,
  parseDfKilobytes,
  parseGetprop,
  parseMaxFreqGhz,
  parseMeminfo,
  parseProcMeminfoKb,
  parseUptimeSeconds,
  splitMarkedSections,
  type AndroidRawSample,
} from './androidParse';
import {
  bytesPerIntervalToKb,
  matchAppProcess,
  parseBatteryDomain,
  parseFpsText,
  parseInstalledApps,
  parseIosCrashLines,
  parseIosUrlLoads,
  parseNetworkCounters,
  parseSysmonProcesses,
  parseSysmonSystem,
} from './iosCollect';
import { componentReadingsForSample, framesBelowRefresh, parseDisplayRefreshHz, parseGraphicsCounters, parseIosRadioText, stampComponents } from './deviceComponents';
import { deviceFromIosInfo, iosBatteryPercent, parseIosDeviceList, parseKeyValueDump } from './iosParse';
import { buildReplaySample, replayViewDump, REPLAY_FRAME_COUNT, REPLAY_PACKAGE } from './replayCapture';
import { parseDebuggerd, parseStackshot, stacksToHotspots, threadSamplesFromStacks } from './stackSample';
import type { MemoryComponentSlice, ThreadStackSample } from '../types';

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
  prevAppTicks: Record<string, number> | null;
  prevAppSampleAt: number | null;
  prevNetRx: number | null;
  prevNetTx: number | null;
  prevReadBytes: number | null;
  prevWriteBytes: number | null;
  prevReadOps: number | null;
  prevWriteOps: number | null;
  prevGpuBusy?: number | null;
  prevGpuTotal?: number | null;
  captureMode?: 'manual' | 'auto';
  exploreCount?: number;
  explored?: Set<string>;
  samplesTaken: number;
  warned: Set<string>;
  seenLogs: Set<string>;
  iosProcessName: string | null;
  iosRefreshHz: number | null;
  stackWarned?: boolean;
  viewDumps?: number;
  lastViewDumpAt?: number;
  lastViewScreen?: string;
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
  captureMode?: 'manual' | 'auto';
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
  return resolveAdb();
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
      { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, encoding: encoding === 'buffer' ? 'buffer' : 'utf8', windowsHide: true },
      (error, stdout, stderr) => {
        const code = (error as NodeJS.ErrnoException | null)?.code;
        const text = encoding === 'buffer' ? (stdout ?? Buffer.alloc(0)) : String(stdout ?? '').replace(/\r/g, '');
        resolve({
          stdout: text,
          stderr: String(stderr ?? error?.message ?? '').replace(/\r/g, ''),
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

function assertPackageName(packageName: string): string {
  const pkg = packageName.trim();
  if (!/^[A-Za-z][\w.]*$/.test(pkg)) throw new Error('Package name is not valid');
  return pkg;
}

/**
 * Find the app pid with pidof. A `/proc/[0-9]*` glob expands every process on the
 * phone and can abort the shell before dumpsys meminfo and battery run, which
 * drops the whole Live Monitor sample.
 */
export function appProcessLines(packageName: string): string[] {
  const pkg = assertPackageName(packageName);
  return [
    `pids=$(pidof ${pkg} 2>/dev/null)`,
    `if [ -z "$pids" ]; then pids=$(ps -A 2>/dev/null | awk -v p="${pkg}" 'index($0,p){print $2}'); fi`,
    'pid=""',
    'for p in $pids; do if [ -r "/proc/$p/stat" ]; then echo "STAT:$(cat /proc/$p/stat)"; if [ -z "$pid" ]; then pid=$p; fi; fi; done',
    'echo "PID:$pid"',
    'if [ -n "$pid" ]; then echo "THREADS:$(ls /proc/$pid/task 2>/dev/null | wc -l)"; fi',
    "uid=$(awk '/^Uid:/ { print $2; exit }' /proc/$pid/status 2>/dev/null)",
    `if [ -z "$uid" ]; then uid=$(dumpsys package ${pkg} | sed -n 's/.*userId=\\([0-9][0-9]*\\).*/\\1/p' | head -n 1); fi`,
    'echo "UID:$uid"',
    'clk=$(getconf CLK_TCK 2>/dev/null)',
    'echo "CLK:${clk:-100}"',
  ];
}

/**
 * PSS, resident RAM, device RAM, battery, per-core CPU, and app CPU.
 * Two /proc/stat reads make a core delta inside this sample. dumpsys cpuinfo
 * supplies app CPU when the shell cannot see the app's /proc entries.
 */
export function androidCoreScript(packageName: string): string {
  const pkg = assertPackageName(packageName);
  return [
    'echo ---MEMINFO---',
    `dumpsys meminfo ${pkg}`,
    'echo ---PROCMEM---',
    'cat /proc/meminfo',
    'echo ---BATTERY---',
    'dumpsys battery',
    'echo "current now: $(cat /sys/class/power_supply/battery/current_now 2>/dev/null)"',
    'echo "voltage_now: $(cat /sys/class/power_supply/battery/voltage_now 2>/dev/null)"',
    'echo ---CPU0---',
    'cat /proc/stat',
    'sleep 0.25',
    'echo ---CPU1---',
    'cat /proc/stat',
    'echo ---CPUINFO---',
    'dumpsys cpuinfo',
  ].join('\n');
}

/** Frames and the app pid. A failure here still leaves CPU, cores, PSS, and RAM. */
export function androidDetailScript(packageName: string): string {
  const pkg = assertPackageName(packageName);
  return [
    'echo ---GFXINFO---',
    `dumpsys gfxinfo ${pkg}`,
    'echo ---ACTIVITY---',
    'dumpsys activity activities | grep -E "topResumedActivity|mResumedActivity" | head -n 5',
    'echo ---PROC---',
    ...appProcessLines(pkg),
  ].join('\n');
}

/** Detail that must not block the chart when dumpsys is slow. */
export function androidExtraScript(packageName: string): string {
  const pkg = assertPackageName(packageName);
  return [
    'echo ---THERMAL---',
    'dumpsys thermalservice',
    'echo ---WIFI---',
    'dumpsys wifi | grep -E "curState|Link speed|CONNECTED|RSSI|rssi" | head -n 30',
    'echo ---TELEPHONY---',
    'dumpsys telephony.registry | grep -E "mDataConnectionState|mDataNetworkType|rsrp|rssi|ssRsrp|mSignalStrength" | head -n 30',
    'echo ---DISPLAY---',
    'dumpsys display | grep -E "fps=|refreshRate|renderFrameRate" | head -n 15',
    'echo ---GPU---',
    'for f in /sys/devices/platform/*.mali/utilization /sys/devices/platform/*mali*/utilization /sys/class/misc/mali0/device/utilization /sys/class/misc/mali0/device/utilisation; do if [ -r "$f" ]; then echo "PCT:$(cat "$f")"; break; fi; done',
    'if [ -r /sys/class/kgsl/kgsl-3d0/gpu_busy_percentage ]; then echo "PCT:$(cat /sys/class/kgsl/kgsl-3d0/gpu_busy_percentage)"; fi',
    'if [ -r /sys/class/kgsl/kgsl-3d0/gpubusy ]; then echo "BUSY:$(head -n 1 /sys/class/kgsl/kgsl-3d0/gpubusy)"; fi',
    'for f in /sys/class/devfreq/*gpu*/load /sys/class/devfreq/*mali*/load /sys/class/devfreq/*kgsl*/load; do if [ -r "$f" ]; then echo "LOAD:$(cat "$f")"; break; fi; done',
    'echo ---SENSORS---',
    'dumpsys sensorservice | grep -E "Sensor List:|Active sensors:|name:|type:|minDelay:|power:|sampling_period|batching period|minRate=|maxRate=" | head -n 80',
    'echo ---CPUFREQ---',
    'for c in /sys/devices/system/cpu/cpu[0-9]*; do if [ -r "$c/cpufreq/scaling_cur_freq" ]; then cat "$c/cpufreq/scaling_cur_freq"; fi; done',
    'echo ---PROCIO---',
    ...appProcessLines(pkg).slice(0, 9),
    'if [ -n "$pid" ]; then cat /proc/$pid/io 2>/dev/null; fi',
    'echo ---UIDIO---',
    'if [ -n "$uid" ] && [ -r /proc/uid_io/stats ]; then awk -v u="$uid" \'$1==u { print }\' /proc/uid_io/stats; fi',
    'echo ---NET---',
    'rx=""; tx=""',
    'if [ -n "$uid" ] && [ -r /proc/net/xt_qtaguid/stats ]; then rx=$(awk -v u="$uid" \'$4==u {s+=$6} END {print s+0}\' /proc/net/xt_qtaguid/stats); tx=$(awk -v u="$uid" \'$4==u {s+=$8} END {print s+0}\' /proc/net/xt_qtaguid/stats); fi',
    'if [ -z "$rx" ] && [ -n "$uid" ] && [ -r "/proc/uid_stat/$uid/tcp_rcv" ]; then rx=$(cat /proc/uid_stat/$uid/tcp_rcv); tx=$(cat /proc/uid_stat/$uid/tcp_snd); fi',
    'if [ -z "$rx" ] && [ -n "$uid" ]; then dumpsys netstats | awk -v u="$uid" \'$0 ~ ("uid=" u "([^0-9]|$)") && /rxBytes=|txBytes=/ { print }\' | head -n 40; fi',
    'echo "NETBYTES:${rx}:${tx}"',
    'echo ---GFXFRAMES---',
    `dumpsys gfxinfo ${pkg} framestats`,
  ].join('\n');
}

export function launchCpuScript(packageName: string): string {
  const lines = appProcessLines(packageName);
  return [
    'echo ---STAT1---',
    'cat /proc/stat',
    'sleep 0.25',
    'echo ---STAT2---',
    'cat /proc/stat',
    'echo ---CPUINFO---',
    'dumpsys cpuinfo',
    'echo ---HOST---',
    'echo "DEVTHREADS:$(ps -A -T 2>/dev/null | wc -l)"',
    'clk=$(getconf CLK_TCK 2>/dev/null)',
    'echo "CLK:${clk:-100}"',
    'echo ---APP2---',
    ...lines,
  ].join('\n');
}

/** Join a shell script for `adb shell`. A semicolon after then, else, do, or { is a syntax error. */
export function joinShellScript(script: string): string {
  const lines = script
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  let joined = '';
  for (const line of lines) {
    if (!joined) {
      joined = line;
      continue;
    }
    const control = /(?:^|[\s;])(?:then|else|do|\{)$/.test(joined);
    joined = control ? `${joined} ${line}` : `${joined}; ${line}`;
  }
  return joined;
}

async function adbShell(serial: string, script: string, timeoutMs = 12000): Promise<string> {
  const oneLine = joinShellScript(script);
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

  const iosBin = resolveHostTool('idevice_id');
  const iosInfoBin = resolveHostTool('ideviceinfo');
  const iosIds = await execCommand(iosBin, ['-l'], 4000);
  const iosOk = !iosIds.missing && iosIds.code === 0;
  if (iosIds.missing) {
    notes.push('idevice_id was not found. Install libimobiledevice, or on macOS use Xcode devicectl.');
  } else if (iosIds.code !== 0) {
    notes.push(`idevice_id failed: ${iosIds.stderr.trim() || 'unknown error'}`);
  } else {
    for (const udid of parseIosDeviceList(String(iosIds.stdout))) {
      const info = await execCommand(iosInfoBin, ['-u', udid], 6000);
      const battery = await execCommand(iosInfoBin, ['-u', udid, '-q', 'com.apple.mobile.battery'], 6000);
      if (info.code !== 0) {
        notes.push(`${udid}: ideviceinfo failed`);
        continue;
      }
      const device = deviceFromIosInfo(parseKeyValueDump(String(info.stdout)), parseKeyValueDump(String(battery.stdout)));
      const level = iosBatteryPercent(parseKeyValueDump(String(battery.stdout)));
      if (level != null) device.batteryLevelPct = level;
      devices.push(device);
    }
  }

  if (devices.every((device) => device.osName !== 'iOS') && process.platform === 'darwin') {
    const listed = await execCommand('xcrun', ['devicectl', 'list', 'devices'], 8000);
    if (!listed.missing && listed.code === 0) {
      for (const row of parseDevicectlList(String(listed.stdout))) {
        if (devices.some((device) => device.deviceId === row.udid)) continue;
        devices.push(deviceFromIosInfo({ UniqueDeviceID: row.udid, DeviceName: row.name, ProductVersion: row.version }, {}));
        notes.push(`${row.name || row.udid} was listed by devicectl. Battery and syslog need libimobiledevice. CPU, memory, and FPS need pymobiledevice3 with Developer Mode.`);
      }
    }
  }

  return { devices, tools: { adb: adbOk, ios: iosOk || devices.some((device) => device.osName === 'iOS') }, notes };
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
      'echo ---UNAME---',
      'uname -r',
    ].join('\n')
  );
  const sections = splitMarkedSections(`\n${blob}`);
  const props = parseGetprop(sections.GETPROP ?? '');
  const cores = parseCpuCoreCount(sections.CPUINFO ?? '') ?? 0;
  const mem = parseProcMeminfoKb(sections.MEMINFO ?? '');
  const df = parseDfKilobytes(sections.DF ?? '');
  const freq = parseMaxFreqGhz(sections.FREQ ?? '');
  const uptime = parseUptimeSeconds(sections.UPTIME ?? '');
  const os = parseAndroidOsFacts(props, sections.UNAME ?? '');

  return {
    deviceId: safeSerial,
    manufacturer: props['ro.product.manufacturer'] || (safeSerial.startsWith('emulator-') ? 'Android Emulator' : 'Android'),
    model: props['ro.product.model'] || fallbackModel || safeSerial,
    osName: 'Android',
    osVersion: props['ro.build.version.release'] || 'unknown',
    buildNumber: props['ro.build.display.id'] || props['ro.build.id'] || '',
    securityPatch: props['ro.build.version.security_patch'] || '',
    apiLevel: os.apiLevel || undefined,
    kernelVersion: os.kernelVersion || undefined,
    hardwareModel: os.hardwareModel || undefined,
    cpuArchitecture: props['ro.product.cpu.abi'] || '',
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
      batteryDrainApp: 'unavailable',
      thermalState: 'available',
      frameJank: 'available',
      anrDiagnostics: 'available',
      networkSpeed: 'available',
    },
  };
}

async function sampleLaunchCpu(serial: string, packageName: string, phase: LaunchCpuSnapshot['phase']): Promise<LaunchCpuSnapshot> {
  const blob = await adbShell(serial, launchCpuScript(packageName), 8000);
  return launchCpuFromBlob(blob, packageName, phase);
}

export function launchCpuFromBlob(blob: string, packageName: string, phase: LaunchCpuSnapshot['phase']): LaunchCpuSnapshot {
  const sections = splitMarkedSections(`\n${blob}`);
  const ticks1 = parseAppCpuTicks(sections.APP1 ?? '');
  const ticks2 = parseAppCpuTicks(sections.APP2 ?? '');
  const clk = Number((`${sections.HOST ?? ''}\n${sections.APP2 ?? ''}`).match(/CLK:(\d+)/)?.[1] ?? 100);
  const taskLines = (sections.APP2 ?? '').match(/THREADS:\s*(\d+)/g) ?? [];
  const threads = taskLines.reduce((sum, line) => sum + Number(line.replace(/THREADS:\s*/, '')), 0);
  const processCount = Object.keys(ticks2).length;
  const fromDump = parseCpuinfo(sections.CPUINFO ?? '', packageName);
  const deviceThreadLines = Number((sections.HOST ?? '').match(/DEVTHREADS:\s*(\d+)/)?.[1] ?? '');
  const deviceThreads = Number.isFinite(deviceThreadLines) && deviceThreadLines > 1 ? deviceThreadLines - 1 : null;
  const hotThreads = parseCpuThreads(sections.CPUINFO ?? '', packageName, 300)
    .filter((thread) => thread.name !== 'process')
    .sort((left, right) => right.cpuPercent - left.cpuPercent)
    .slice(0, 6)
    .map((thread) => ({ name: thread.name, cpuPercent: thread.cpuPercent }));
  const appRunning = processCount > 0 || fromDump.appCpuPercent != null;
  return {
    at: new Date().toISOString(),
    phase,
    appRunning,
    appCpuPercent: appCpuPercentFromTicks(ticks1, ticks2, 300, clk) ?? fromDump.appCpuPercent,
    deviceCpuPercent: deviceCpuPercentFromProc(sections.STAT1 ?? '', sections.STAT2 ?? '') ?? fromDump.deviceCpuPercent,
    threads: threads > 0 ? threads : null,
    deviceThreads,
    processCount: processCount > 0 ? processCount : appRunning ? 1 : null,
    hotThreads,
    appMemoryMb: null,
    residentMemoryMb: null,
  };
}

async function sampleLaunchMemory(serial: string, packageName: string): Promise<{ appMemoryMb: number | null; residentMemoryMb: number | null }> {
  try {
    const dump = await adbShell(serial, `dumpsys meminfo ${packageName}`, 8000);
    const memory = parseMeminfo(dump, '');
    return { appMemoryMb: memory.appPssMb, residentMemoryMb: memory.appRssMb };
  } catch {
    return { appMemoryMb: null, residentMemoryMb: null };
  }
}

async function exploreAndroidUi(job: ActiveJob, session: SessionData): Promise<void> {
  if (!job.serial || (job.exploreCount ?? 0) >= 30) return;
  const serial = job.serial;
  await execCommand(adbBin(), ['-s', serial, 'shell', 'uiautomator', 'dump', '/sdcard/mpidp-ui.xml'], 8000);
  const dump = await execCommand(adbBin(), ['-s', serial, 'shell', 'cat', '/sdcard/mpidp-ui.xml'], 5000);
  if (dump.missing || dump.code !== 0) {
    pushLog(session, 'WARN', 'Auto', 'uiautomator dump was not available, so the app was not tapped.', session.metrics.at(-1)?.offsetMs ?? 0);
    job.exploreCount = 30;
    return;
  }
  job.explored ??= new Set();
  const tap = nextUiTap(parseUiAutomator(String(dump.stdout), job.packageName), job.explored);
  if (!tap) {
    await execCommand(adbBin(), ['-s', serial, 'shell', 'input', 'swipe', '540', '1400', '540', '500', '300'], 4000);
    job.exploreCount = (job.exploreCount ?? 0) + 1;
    session.autoTour = [
      ...(session.autoTour ?? []),
      { screen: job.packageName, action: 'scroll', durationMs: 0, ok: true, detail: 'No new control was visible, so the screen was scrolled.' },
    ].slice(-80);
    return;
  }
  job.explored.add(`${tap.label}:${tap.x}:${tap.y}`);
  const started = Date.now();
  const tapped = await execCommand(adbBin(), ['-s', serial, 'shell', 'input', 'tap', String(tap.x), String(tap.y)], 4000);
  job.exploreCount = (job.exploreCount ?? 0) + 1;
  const ok = !tapped.missing && tapped.code === 0;
  session.autoTour = [
    ...(session.autoTour ?? []),
    {
      screen: job.packageName,
      action: `tap ${tap.label}`,
      durationMs: Date.now() - started,
      ok,
      detail: ok ? `Tapped ${tap.label} at ${tap.x},${tap.y}.` : 'The tap command failed.',
    },
  ].slice(-80);
  pushLog(session, ok ? 'INFO' : 'WARN', 'Auto', ok ? `Tapped ${tap.label}` : `Could not tap ${tap.label}`, session.metrics.at(-1)?.offsetMs ?? 0);
}

async function launchAndroidPackage(serial: string, packageName: string): Promise<string> {
  await execCommand(adbBin(), ['-s', serial, 'shell', 'input', 'keyevent', 'KEYCODE_WAKEUP'], 4000);
  const resolved = await execCommand(
    adbBin(),
    ['-s', serial, 'shell', 'cmd', 'package', 'resolve-activity', '--brief', '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER', packageName],
    8000
  );
  const component = parseLauncherComponent(String(resolved.stdout), packageName);
  if (component) {
    const started = await execCommand(adbBin(), ['-s', serial, 'shell', 'am', 'start', '-W', '-n', component], 15000);
    const startedText = `${started.stdout}\n${started.stderr}`;
    if (!started.missing && (started.code === 0 || /Status:\s*ok|Starting: Intent/i.test(startedText))) {
      return component;
    }
  }
  const monkey = await execCommand(
    adbBin(),
    ['-s', serial, 'shell', 'monkey', '-p', packageName, '-c', 'android.intent.category.LAUNCHER', '1'],
    15000
  );
  const monkeyText = `${monkey.stdout}\n${monkey.stderr}`;
  if (!monkey.missing && monkey.code === 0 && /Events injected:\s*[1-9]/.test(monkeyText) && !/No activities found|monkey aborted/i.test(monkeyText)) {
    return packageName;
  }
  const detail = [resolved.stderr, monkey.stderr, String(monkey.stdout)].map((item) => item.trim()).find((item) => item.length > 0);
  throw new Error(detail || `${packageName} has no launcher activity`);
}

export async function listAndroidPackages(serial: string): Promise<Array<{ packageName: string; versionName: string }>> {
  const safeSerial = assertId(serial, 'serial');
  const attempts = ['pm list packages -3', 'cmd package list packages -3', 'pm list packages'];
  let lastError = 'No packages were returned';
  for (const command of attempts) {
    try {
      const listed = await adbShell(safeSerial, command, 20000);
      const packages = parsePmPackageList(listed);
      if (packages.length > 0) {
        return packages.map((packageName) => ({ packageName, versionName: '' }));
      }
    } catch (error) {
      lastError = error instanceof Error ? error.message : lastError;
    }
  }
  throw new Error(lastError);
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
    monitoringOverheadCpuPct: null,
    monitoringOverheadRamMb: null,
    authorizedConsent: true,
    selectedCategories: input.categories,
    device: input.device,
    application: {
      packageName: input.packageName,
      appName: input.appName,
      version: input.version || 'unknown',
      buildNumber: input.version || 'unknown',
      pid: input.pid,
      coldStartMs: null,
      warmStartMs: null,
      hotStartMs: null,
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

function ioCounters(
  procText: string,
  uidText: string,
  uid: number,
  source: 'proc' | 'uid' | null
): { readBytes: number | null; writeBytes: number | null; source: 'proc' | 'uid' | 'none' } {
  const proc = parseProcIo(procText);
  const procOk = proc.readBytes != null || proc.writeBytes != null;
  const uidIo = parseUidIoStats(uidText, uid);
  if (source === 'proc' && procOk) return { readBytes: proc.readBytes, writeBytes: proc.writeBytes, source: 'proc' };
  if (source === 'uid' && uidIo) return { readBytes: uidIo.readBytes, writeBytes: uidIo.writeBytes, source: 'uid' };
  if (source == null && procOk) return { readBytes: proc.readBytes, writeBytes: proc.writeBytes, source: 'proc' };
  if (source == null && uidIo) return { readBytes: uidIo.readBytes, writeBytes: uidIo.writeBytes, source: 'uid' };
  return { readBytes: null, writeBytes: null, source: 'none' };
}

function procIoText(readBytes: number | null, writeBytes: number | null): string {
  if (readBytes == null && writeBytes == null) return '';
  return `read_bytes: ${readBytes ?? 0}\nwrite_bytes: ${writeBytes ?? 0}\n`;
}

async function optionalAdbShell(serial: string, script: string, timeoutMs: number): Promise<string> {
  const result = await execCommand(adbBin(), ['-s', serial, 'shell', joinShellScript(script)], timeoutMs);
  const stdout = String(result.stdout ?? '');
  if (result.missing || !stdout.includes('---')) return '';
  return stdout;
}

async function readAndroidSample(
  serial: string,
  packageName: string,
  intervalMs: number,
  prev: { proc: string | null; rx: number | null; tx: number | null }
): Promise<AndroidRawSample> {
  const core = await adbShell(serial, androidCoreScript(packageName), 12000);
  const detail = await optionalAdbShell(serial, androidDetailScript(packageName), 6000);
  const extra = await optionalAdbShell(serial, androidExtraScript(packageName), 7000);
  const sections = splitMarkedSections(`\n${core}\n${detail}\n${extra}`);
  const proc = [sections.PROC, sections.NET].filter(Boolean).join('\n');
  const pid = Number(proc.match(/PID:(\d+)/)?.[1] ?? '');
  const threads = parseThreadCount(proc);
  const net = proc.match(/NETBYTES:(\d+):(\d+)/);
  const uid = Number(proc.match(/UID:(\d+)/)?.[1] ?? '');
  const netstats = net ? null : parseUidNetBytes(proc, uid);
  await execCommand(adbBin(), ['-s', serial, 'shell', 'dumpsys', 'gfxinfo', packageName, 'reset'], 4000);

  return {
    packageName,
    cpuCores: 0,
    intervalMs,
    cpuinfo: sections.CPUINFO ?? '',
    meminfo: sections.MEMINFO ?? '',
    procMeminfo: sections.PROCMEM ?? '',
    gfxinfo: [sections.GFXINFO, sections.GFXFRAMES].filter(Boolean).join('\n'),
    battery: sections.BATTERY ?? '',
    activity: sections.ACTIVITY ?? '',
    thermal: sections.THERMAL ?? '',
    procStat: sections.CPU1 || sections.PROCSTAT || '',
    prevProcStat: prev.proc,
    appStat: proc,
    clkTck: Number(proc.match(/CLK:(\d+)/)?.[1] ?? 100),
    wifi: sections.WIFI ?? '',
    telephony: sections.TELEPHONY ?? '',
    threadCount: threads,
    pid: Number.isFinite(pid) && pid > 0 ? pid : null,
    refreshHz: parseRefreshHz(sections.DISPLAY ?? '') ?? undefined,
    procIo: sections.PROCIO ?? '',
    sensors: sections.SENSORS ?? '',
    cpuFreq: sections.CPUFREQ ?? '',
    netRxBytes: net ? Number(net[1]) : netstats ? netstats.rx : null,
    netTxBytes: net ? Number(net[2]) : netstats ? netstats.tx : null,
    prevNetRxBytes: prev.rx,
    prevNetTxBytes: prev.tx,
    spanProcStat: sections.CPU0 ?? null,
    detailRead: Boolean(detail),
    extraRead: Boolean(extra),
    spanAppStat: null,
    spanMs: null,
    uidIo: sections.UIDIO ?? '',
    spanProcIo: '',
    spanUidIo: '',
    netRxStart: null,
    netTxStart: null,
    gpu: sections.GPU ?? '',
    uid: Number.isFinite(uid) && uid > 0 ? uid : null,
  };
}

async function appendAndroidSample(job: ActiveJob, session: SessionData): Promise<void> {
  const serial = job.serial;
  if (!serial) throw new Error('Android profile is missing a device serial');
  const started = Date.now();
  const firstSample = job.prevAppSampleAt == null;
  const raw = await readAndroidSample(serial, job.packageName, session.samplingIntervalMs, {
    proc: job.prevProcStat,
    rx: job.prevNetRx,
    tx: job.prevNetTx,
  });
  const sampledAt = Date.now();
  if (firstSample && raw.spanProcStat) raw.prevProcStat = raw.spanProcStat;
  if (firstSample && raw.spanAppStat) {
    raw.prevAppTicks = parseAppCpuTicks(raw.spanAppStat);
    raw.appElapsedMs = raw.spanMs ?? null;
  } else {
    raw.prevAppTicks = job.prevAppTicks;
    raw.appElapsedMs = job.prevAppSampleAt == null ? null : sampledAt - job.prevAppSampleAt;
  }
  if (firstSample && raw.netRxStart != null && raw.netTxStart != null) {
    raw.prevNetRxBytes = raw.netRxStart;
    raw.prevNetTxBytes = raw.netTxStart;
    if (raw.appElapsedMs == null) raw.appElapsedMs = raw.spanMs ?? null;
  }
  const parsed = parseAndroidSample(raw);
  if (raw.detailRead === false) parsed.warnings.push('The process and frame dump did not return, so FPS, screen, and threads can stay empty for this sample');
  if (raw.extraRead === false) parsed.warnings.push('The thermal, network, and frame-stat dump did not return for this sample');
  const ticks = parseAppCpuTicks(raw.appStat ?? '');
  if (Object.keys(ticks).length > 0) {
    job.prevAppTicks = ticks;
    job.prevAppSampleAt = sampledAt;
  }
  job.prevProcStat = raw.procStat || job.prevProcStat;
  const offsetMs = session.metrics.length === 0 ? 0 : session.metrics[session.metrics.length - 1].offsetMs + session.samplingIntervalMs;
  if (!parsed.ok) {
    rememberWarnings(job, session, parsed.warnings, offsetMs);
    const reason = parsed.warnings.find((warning) => warning.trim()) ?? 'CPU, memory, and battery were empty';
    pushLog(session, 'ERROR', 'Collector', `Sample dropped because ${reason}`, offsetMs);
    return;
  }
  job.prevNetRx = raw.netRxBytes;
  job.prevNetTx = raw.netTxBytes;
  const point = { ...parsed.point, timestamp: new Date().toISOString(), offsetMs };
  session.metrics.push(point);
  if (session.metrics.length > 3600) session.metrics.splice(0, session.metrics.length - 3600);
  session.componentReadings = [...(session.componentReadings ?? []), ...stampComponents(parsed.components, offsetMs)].slice(-800);
  if (parsed.pid && session.application.pid !== parsed.pid) session.application.pid = parsed.pid;
  session.threadSamples = parsed.threadSamples;
  session.memoryByComponent = parsed.memoryByComponent;
  const gpu = parseGpuSample(raw.gpu ?? '');
  const measuredGpu = gpuPercentFromCounters(gpu, job.prevGpuBusy ?? null, job.prevGpuTotal ?? null);
  if (measuredGpu != null && point.gpuPercent == null) point.gpuPercent = measuredGpu;
  if (gpu.busy != null && gpu.total != null && gpu.total > 1_000_000_000) {
    job.prevGpuBusy = gpu.busy;
    job.prevGpuTotal = gpu.total;
  }
  const uid = raw.uid ?? 0;
  const endIo = ioCounters(raw.procIo ?? '', raw.uidIo ?? '', uid, null);
  const startIo = ioCounters(raw.spanProcIo ?? '', raw.spanUidIo ?? '', uid, endIo.source === 'none' ? null : endIo.source);
  const hadIo = job.prevReadBytes != null || job.prevWriteBytes != null;
  if (!hadIo && (startIo.readBytes != null || startIo.writeBytes != null)) {
    job.prevReadBytes = startIo.readBytes;
    job.prevWriteBytes = startIo.writeBytes;
  }
  applyProcIo(job, session, procIoText(endIo.readBytes, endIo.writeBytes), hadIo ? raw.appElapsedMs : raw.spanMs ?? raw.appElapsedMs);
  if (job.samplesTaken % 5 === 0) {
    const mah = await readAppBatteryMah(serial, job.packageName);
    if (mah != null) point.appBatteryMah = mah;
  }
  job.samplesTaken += 1;
  noteScreen(session, parsed.screen, offsetMs);
  session.screens = screensFromMetrics(session.metrics);
  const baseline = session.metrics[0]?.appMemoryMb ?? point.appMemoryMb ?? 0;
  const freshAlerts = evaluatePointAlerts(point, baseline, requireStore().readSettings().thresholds).filter(
    (alert) => !session.alerts.some((existing) => existing.category === alert.category && Math.abs(existing.offsetMs - alert.offsetMs) < 5000)
  );
  session.alerts = [...freshAlerts, ...session.alerts].slice(0, 50);
  rememberWarnings(job, session, parsed.warnings, offsetMs);
  if (session.collector) session.collector.lastSampleDurationMs = Date.now() - started;
  if ((job.samplesTaken === 1 || job.samplesTaken % 5 === 0) && session.application.pid) {
    await captureAndroidStacks(job, session, serial, offsetMs);
  }
  await captureJankViews(job, session, serial, point);
  await appendLogcat(job, session, serial, offsetMs);
}

async function captureJankViews(job: ActiveJob, session: SessionData, serial: string, point: MetricPoint): Promise<void> {
  const janky = (point.renderJanks ?? 0) > 0 || (point.jankFrames?.length ?? 0) > 0;
  const slowShow = (point.screenLoadMs ?? 0) >= 1500;
  if (!janky && !slowShow) return;
  if ((job.viewDumps ?? 0) >= 16) return;
  const now = Date.now();
  if (job.lastViewScreen === point.activeScreen && job.lastViewDumpAt != null && now - job.lastViewDumpAt < 4000) return;
  await execCommand(adbBin(), ['-s', serial, 'shell', 'uiautomator', 'dump', '/sdcard/mpidp-ui.xml'], 8000);
  const dump = await execCommand(adbBin(), ['-s', serial, 'shell', 'cat', '/sdcard/mpidp-ui.xml'], 5000);
  if (dump.missing || dump.code !== 0 || !String(dump.stdout).includes('<node')) {
    if (!job.warned.has('views')) {
      job.warned.add('views');
      pushLog(session, 'WARN', 'Collector', 'uiautomator dump did not return the views on screen.', point.offsetMs);
    }
    return;
  }
  const views = parseVisibleViews(String(dump.stdout), job.packageName).map((view) => ({
    ...view,
    text: sanitizeTelemetryText(view.text).sanitized,
  }));
  if (views.length === 0) return;
  point.visibleViews = views;
  job.viewDumps = (job.viewDumps ?? 0) + 1;
  job.lastViewDumpAt = now;
  job.lastViewScreen = point.activeScreen;
}

function iosMemoryComponents(app: NonNullable<ReturnType<typeof matchAppProcess>>): MemoryComponentSlice[] {
  const rows = [
    ['Physical footprint', app.memoryMb],
    ['Resident', app.residentMb],
    ['Anonymous', app.anonMb],
    ['Compressed', app.compressedMb],
    ['Private resident', app.privateMb],
    ['Shared resident', app.sharedMb],
    ['Purgeable', app.purgeableMb],
    ['Wired', app.wiredMb],
  ] as const;
  const present = rows.filter((row) => row[1] != null) as Array<[string, number]>;
  const peak = present.reduce((max, row) => Math.max(max, row[1]), 0);
  return present.map(([component, mb]) => ({
    component,
    allocatedMb: mb,
    retainedMb: mb,
    sharePct: peak > 0 ? Number(((mb / peak) * 100).toFixed(1)) : 0,
  }));
}

function rememberStacks(session: SessionData, stacks: ThreadStackSample[]): void {
  if (stacks.length === 0) return;
  session.threadStacks = stacks.slice(0, 40);
  const latest = session.metrics.at(-1);
  if (latest) latest.threadStacks = stacks.slice(0, 12);
  const measuredCpu = (session.threadSamples ?? []).some((thread) => thread.cpuPercent > 0 || thread.cpuTimeMs > 0);
  if (!measuredCpu) session.threadSamples = threadSamplesFromStacks(stacks);
  const mapped = stacksToHotspots(stacks);
  session.cpuHotspots = mapped.hotspots;
  session.flameFrames = mapped.flames;
}

async function captureIosStacks(job: ActiveJob, session: SessionData, offsetMs: number): Promise<void> {
  if (!job.serial) return;
  try {
    const text = await captureIosStackshot(job.serial, job.iosProcessName || job.packageName);
    const stacks = parseStackshot(text, job.iosProcessName || job.packageName, session.application.pid || null);
    rememberStacks(session, stacks);
    if (stacks.length === 0 && !job.stackWarned) {
      job.stackWarned = true;
      pushLog(session, 'WARN', 'iOS', 'The stackshot did not include thread stacks for this app.', offsetMs);
    }
  } catch (error) {
    if (!job.stackWarned) {
      job.stackWarned = true;
      pushLog(session, 'WARN', 'iOS', error instanceof Error ? error.message : 'Stackshot failed', offsetMs);
    }
  }
}

async function captureAndroidStacks(job: ActiveJob, session: SessionData, serial: string, offsetMs: number): Promise<void> {
  const dump = await execCommand(adbBin(), ['-s', serial, 'shell', 'debuggerd', '-b', String(session.application.pid)], 6000);
  const stacks = parseDebuggerd(`${dump.stdout}\n${dump.stderr}`);
  rememberStacks(session, stacks);
  if (stacks.length === 0 && !job.stackWarned) {
    job.stackWarned = true;
    pushLog(session, 'WARN', 'Collector', 'debuggerd did not return thread stacks. Many phones allow this only for a debuggable app or a root shell.', offsetMs);
  }
}

function applyProcIo(job: ActiveJob, session: SessionData, text: string, elapsedMs?: number | null): void {
  const current = parseProcIo(text);
  const previous = {
    readBytes: job.prevReadBytes,
    writeBytes: job.prevWriteBytes,
    readOps: job.prevReadOps,
    writeOps: job.prevWriteOps,
  };
  const hadPrevious = previous.readBytes != null || previous.writeBytes != null;
  const summary = storageFromIo(hadPrevious ? previous : null, current, session.storageSummary);
  if (summary) session.storageSummary = summary;
  const latest = session.metrics.at(-1);
  const intervalMs = elapsedMs != null && elapsedMs >= 50 ? elapsedMs : session.samplingIntervalMs;
  if (latest && hadPrevious) {
    latest.diskReadKb = ioRateKbPerSec(previous.readBytes, current.readBytes, intervalMs);
    latest.diskWriteKb = ioRateKbPerSec(previous.writeBytes, current.writeBytes, intervalMs);
  }
  job.prevReadBytes = current.readBytes;
  job.prevWriteBytes = current.writeBytes;
  job.prevReadOps = current.readOps;
  job.prevWriteOps = current.writeOps;
}

async function readAppBatteryMah(serial: string, packageName: string): Promise<number | null> {
  const result = await execCommand(
    adbBin(),
    ['-s', serial, 'shell', 'dumpsys', 'batterystats', packageName],
    2500
  );
  if (result.missing || result.code !== 0) return null;
  return parseBatteryMah(String(result.stdout));
}

async function appendLogcat(job: ActiveJob, session: SessionData, serial: string, offsetMs: number): Promise<void> {
  const main = await execCommand(adbBin(), ['-s', serial, 'logcat', '-d', '-t', '80', '-v', 'threadtime', '*:W'], 5000);
  const crash = await execCommand(adbBin(), ['-s', serial, 'logcat', '-b', 'crash', '-d', '-t', '80', '-v', 'threadtime'], 5000);
  const events = await execCommand(adbBin(), ['-s', serial, 'logcat', '-d', '-t', '40', '-v', 'threadtime', 'ActivityTaskManager:I', '*:S'], 5000);
  const http = await execCommand(
    adbBin(),
    ['-s', serial, 'logcat', '-d', '-t', '250', '-v', 'threadtime', 'OkHttp:D', 'okhttp.OkHttpClient:D', 'Volley:D', 'Cronet:D', 'HttpURLConnection:D', '*:S'],
    5000
  );
  const frames = await execCommand(
    adbBin(),
    ['-s', serial, 'logcat', '-d', '-t', '160', '-v', 'threadtime', 'Choreographer:I', 'OpenGLRenderer:I', 'HWUI:I', 'StrictMode:D', '*:S'],
    5000
  );
  const gcLog = await execCommand(adbBin(), ['-s', serial, 'logcat', '-d', '-t', '80', '-v', 'threadtime', 'art:I', '*:S'], 5000);
  const chunks = [main, crash, events].filter((result) => !result.missing && String(result.stdout).trim());
  const httpText = !http.missing && http.code === 0 ? String(http.stdout) : '';
  const frameText = !frames.missing ? String(frames.stdout) : '';
  const gcText = !gcLog.missing && gcLog.code === 0 ? String(gcLog.stdout) : '';
  if (chunks.length === 0 && !httpText.trim() && !frameText.trim() && !gcText.trim()) {
    rememberWarnings(job, session, ['logcat could not be read'], offsetMs);
    return;
  }
  const text = chunks.map((result) => String(result.stdout)).join('\n');
  for (const line of text.split(/\n/)) {
    if (!line.includes(job.packageName)) continue;
    const levelToken = line.match(/\s([WEF])\s/)?.[1];
    const level = levelToken === 'F' ? 'FATAL' : levelToken === 'E' ? 'ERROR' : levelToken === 'W' ? 'WARN' : 'INFO';
    const message = line.slice(0, 500);
    if (job.seenLogs.has(message)) continue;
    job.seenLogs.add(message);
    if (level !== 'INFO') pushLog(session, level, 'logcat', message, offsetMs);
  }
  if (gcText.trim()) {
    const fresh: string[] = [];
    for (const line of gcText.split(/\n/)) {
      if (!/\bGC\b/.test(line) || !/paused/i.test(line)) continue;
      if (job.seenLogs.has(line)) continue;
      job.seenLogs.add(line);
      fresh.push(line);
    }
    const gc = parseArtGc(fresh.join('\n'));
    const latestGc = session.metrics.at(-1);
    if (gc && latestGc) {
      latestGc.gcCount = gc.count;
      latestGc.gcPauseMs = gc.pauseMs;
    }
  }
  if (frameText.trim()) {
    const appPid = session.application.pid > 0 ? session.application.pid : null;
    for (const line of parseFrameLogs(frameText, appPid)) {
      const message = `${line.tag}: ${line.message}`.slice(0, 500);
      if (job.seenLogs.has(message)) continue;
      job.seenLogs.add(message);
      pushLog(session, line.level, 'Frame', message, offsetMs);
    }
  }
  for (const event of parseDeviceEvents(text, job.packageName)) {
    if (job.seenLogs.has(event.dedupeKey)) continue;
    job.seenLogs.add(event.dedupeKey);
    if (event.kind === 'startup' && event.startupMs != null) {
      if (session.application.coldStartMs == null) session.application.coldStartMs = event.startupMs;
      else session.application.warmStartMs = event.startupMs;
      const latest = session.metrics.at(-1);
      if (latest && (!event.screen || latest.activeScreen === event.screen)) latest.screenLoadMs = event.startupMs;
      session.screens = screensFromMetrics(session.metrics);
      pushLog(session, 'INFO', 'ActivityTaskManager', event.stack, offsetMs);
      continue;
    }
    session.crashes = [crashFromEvent(event, offsetMs, session), ...session.crashes].slice(0, 40);
    pushLog(session, event.kind === 'anr' ? 'ERROR' : 'FATAL', event.kind === 'anr' ? 'ANR' : 'Crash', event.title, offsetMs);
  }

  const latest = session.metrics.at(-1);
  const screen = latest?.activeScreen ?? '';
  const networkType = latest?.networkType ?? null;
  for (const call of parseHttpExchanges(`${text}\n${httpText}`)) {
    if (job.seenLogs.has(call.dedupeKey)) continue;
    job.seenLogs.add(call.dedupeKey);
    const path = call.endpoint.toLowerCase();
    session.apis.push({
      id: `API_${session.apis.length + 1}_${offsetMs}`,
      timestamp: new Date().toISOString(),
      offsetMs,
      endpoint: call.endpoint,
      method: call.method,
      category: /\/(login|auth|oauth|token)\b/.test(path) ? 'Auth / Login' : 'Backend API',
      durationMs: call.durationMs,
      dnsMs: null,
      tlsMs: null,
      ttfbMs: null,
      status: call.status,
      reqBytes: call.reqBytes,
      resBytes: call.resBytes,
      screen,
      traceId: '',
      retryCount: 0,
      failureReason: call.failureReason,
      networkType,
    });
  }
  session.apis = session.apis.slice(-400);
  for (const event of parseOsStateLines(`${text}\n${httpText}`)) {
    if (job.seenLogs.has(event.dedupeKey)) continue;
    job.seenLogs.add(event.dedupeKey);
    session.systemEvents = [
      ...(session.systemEvents ?? []),
      {
        id: `EVT_${(session.systemEvents ?? []).length + 1}_${offsetMs}`,
        timestamp: new Date().toISOString(),
        offsetMs,
        type: event.type,
        detail: event.detail,
      },
    ].slice(-80);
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
  if ((point.renderJanks ?? 0) > 0) point.visibleViews = parseVisibleViews(replayViewDump(point.activeScreen), REPLAY_PACKAGE);
  session.metrics.push(point);
  session.componentReadings = [...(session.componentReadings ?? []), ...stampComponents(parsed.components, offsetMs)].slice(-800);
  session.threadSamples = parsed.threadSamples;
  session.memoryByComponent = parsed.memoryByComponent;
  applyProcIo(job, session, raw.procIo ?? '');
  noteScreen(session, parsed.screen, offsetMs);
  session.screens = screensFromMetrics(session.metrics);
  const baseline = session.metrics[0]?.appMemoryMb ?? point.appMemoryMb ?? 0;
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
      try {
        if (job.kind === 'capture-replay') await appendReplaySample(job, session);
        else if (job.kind === 'adb') await appendAndroidSample(job, session);
        else await appendIosSample(job, session);
        if (job.captureMode === 'auto' && job.kind === 'adb' && job.samplesTaken % 2 === 0) {
          await exploreAndroidUi(job, session);
        }
      } catch (error) {
        pushLog(session, 'ERROR', 'Collector', error instanceof Error ? error.message : 'Sample failed', session.metrics.at(-1)?.offsetMs ?? 0);
      }
      requireStore().writeSession(session);
    });
  } finally {
    job.busy = false;
  }
}

function parseDevicectlList(text: string): Array<{ udid: string; name: string; version: string }> {
  const rows: Array<{ udid: string; name: string; version: string }> = [];
  for (const line of text.split('\n')) {
    const udid = line.match(/\b([0-9A-Fa-f]{8}-[0-9A-Fa-f-]{8,})\b/)?.[1];
    if (!udid || rows.some((row) => row.udid === udid)) continue;
    const name = line.match(/\b(iPhone|iPad|iPod)[^|]*/)?.[0]?.trim() ?? '';
    const version = line.match(/\b(\d+\.\d+(?:\.\d+)?)\b/)?.[1] ?? '';
    rows.push({ udid, name, version });
  }
  return rows;
}

let pymobiledevicePrefix: string[] | null | undefined;

async function resolvePymobiledevice(): Promise<string[] | null> {
  if (pymobiledevicePrefix !== undefined) return pymobiledevicePrefix;
  const direct = resolveHostTool('pymobiledevice3');
  const probe = await execCommand(direct, ['--help'], 4000);
  if (!probe.missing) {
    pymobiledevicePrefix = [direct];
    return pymobiledevicePrefix;
  }
  const python = process.platform === 'win32' ? 'py' : 'python3';
  const module = await execCommand(python, ['-m', 'pymobiledevice3', '--help'], 6000);
  pymobiledevicePrefix = !module.missing && module.code === 0 ? [python, '-m', 'pymobiledevice3'] : null;
  return pymobiledevicePrefix;
}

async function runPymobiledevice(args: string[], timeoutMs: number): Promise<{ stdout: string; stderr: string; code: number; missing: boolean }> {
  const prefix = await resolvePymobiledevice();
  if (!prefix) return { stdout: '', stderr: 'pymobiledevice3 was not found', code: 1, missing: true };
  const result = await execCommand(prefix[0], [...prefix.slice(1), ...args], timeoutMs);
  return { stdout: String(result.stdout), stderr: result.stderr, code: result.code, missing: result.missing };
}

function toolFailure(result: { stderr: string; missing: boolean }, fallback: string): string {
  if (result.missing) return fallback;
  const line = result.stderr.split('\n').map((item) => item.trim()).find((item) => item.length > 0);
  return (line || fallback).slice(0, 280);
}

async function appendIosSample(job: ActiveJob, session: SessionData): Promise<void> {
  const started = Date.now();
  if (!job.serial) return;
  const offsetMs = session.metrics.length === 0 ? 0 : session.metrics[session.metrics.length - 1].offsetMs + session.samplingIntervalMs;
  const warnings: string[] = [];
  const serial = job.serial;
  const batteryDump = await execCommand(resolveHostTool('ideviceinfo'), ['-u', serial, '-q', 'com.apple.mobile.battery'], 5000);
  const battery = batteryDump.code === 0 ? parseBatteryDomain(parseKeyValueDump(String(batteryDump.stdout))) : parseBatteryDomain({});
  if (batteryDump.missing) warnings.push('ideviceinfo was not found. Install libimobiledevice to read iPhone battery.');
  else if (batteryDump.code !== 0) warnings.push(toolFailure(batteryDump, 'ideviceinfo could not read the battery domain.'));
  if (battery.percent != null) session.device.batteryLevelPct = battery.percent;

  if (!job.iosProcessName) {
    const listed = await runPymobiledevice(['apps', 'list', '--udid', serial], 8000);
    const installer = listed.missing
      ? await execCommand(resolveHostTool('ideviceinstaller'), ['-u', serial, '-l'], 8000)
      : { stdout: '', code: 1, missing: true, stderr: '' };
    const apps = parseInstalledApps(`${listed.stdout}\n${String(installer.stdout ?? '')}`);
    const match = apps.find((app) => app.packageName === job.packageName);
    if (match) {
      job.iosProcessName = match.appName;
      session.application.appName = match.appName || session.application.appName;
      if (match.versionName) session.application.version = match.versionName;
    }
  }

  const sysmon = await runPymobiledevice(['developer', 'dvt', 'sysmon', 'process', 'single', '--udid', serial], 12000);
  if (sysmon.missing) {
    warnings.push('pymobiledevice3 is not installed. Process CPU, memory, FPS, network, screenshots, and stackshots stay uncollected. pip install pymobiledevice3, then enable Developer Mode.');
  } else if (sysmon.code !== 0 && !sysmon.stdout.includes('cpuUsage')) {
    warnings.push(toolFailure(sysmon, 'sysmon did not return a process snapshot. Developer Mode and a mounted developer disk image are required.'));
  }
  const processes = parseSysmonProcesses(sysmon.stdout);
  const app = matchAppProcess(processes, [job.packageName, job.iosProcessName ?? '', session.application.appName]);
  if (processes.length > 0 && !app) {
    warnings.push(`sysmon listed ${processes.length} processes and none matched ${job.packageName}. Load apps and profile the installed bundle id.`);
  }
  if (app?.pid) session.application.pid = app.pid;

  const systemDump = sysmon.missing ? null : await runPymobiledevice(['developer', 'dvt', 'sysmon', 'system', '--udid', serial], 8000);
  const system = parseSysmonSystem(systemDump?.stdout ?? '');
  const fpsDump = sysmon.missing ? null : await runPymobiledevice(['developer', 'dvt', 'fps', '--udid', serial], 2500);
  const fps = parseFpsText(fpsDump?.stdout ?? '');
  if (fpsDump && !fpsDump.missing && fps == null && fpsDump.code !== 0) {
    warnings.push(toolFailure(fpsDump, 'Core Animation FPS was not returned.'));
  }
  if (job.iosRefreshHz == null && !sysmon.missing) {
    const info = await runPymobiledevice(['developer', 'dvt', 'device-information', '--udid', serial], 8000);
    job.iosRefreshHz = parseDisplayRefreshHz(info.stdout) ?? -1;
  }
  let graphicsText = '';
  if (!sysmon.missing && job.samplesTaken % 5 === 0) {
    const graphics = await runPymobiledevice(['developer', 'dvt', 'graphics', '--udid', serial], 1500);
    graphicsText = graphics.stdout;
  }
  const renderJanks = framesBelowRefresh(fps, job.iosRefreshHz);
  if (renderJanks != null) {
    warnings.push('iPhone jank is the frames below the display refresh during that FPS sample. Core Animation does not report per-frame deadlines.');
  }

  let uploadKb: number | null = null;
  let downloadKb: number | null = null;
  if (app?.pid) {
    const network = await runPymobiledevice(['developer', 'dvt', 'network-statistics', '--udid', serial, '--interval', '500', String(app.pid)], 2000);
    const counters = parseNetworkCounters(network.stdout);
    uploadKb = bytesPerIntervalToKb(job.prevNetTx, counters.txBytes, session.samplingIntervalMs);
    downloadKb = bytesPerIntervalToKb(job.prevNetRx, counters.rxBytes, session.samplingIntervalMs);
    if (counters.rxBytes != null) job.prevNetRx = counters.rxBytes;
    if (counters.txBytes != null) job.prevNetTx = counters.txBytes;
  }

  const graphics = parseGraphicsCounters(graphicsText);
  const point: MetricPoint = {
    timestamp: new Date().toISOString(),
    offsetMs,
    appCpuPercent: app?.cpuPercent ?? null,
    deviceCpuPercent: system.deviceCpuPercent,
    threads: app?.threads ?? null,
    perCoreCpuPercent: system.perCoreCpuPercent,
    hotCorePercent: system.perCoreCpuPercent && system.perCoreCpuPercent.length > 0 ? Math.max(...system.perCoreCpuPercent) : null,
    appMemoryMb: app?.memoryMb ?? null,
    deviceMemoryMb: system.deviceMemoryMb,
    residentMemoryMb: app?.residentMb ?? null,
    virtualMemoryMb: app?.virtualMb ?? null,
    anonMemoryMb: app?.anonMb ?? null,
    compressedMemoryMb: app?.compressedMb ?? null,
    privateMemoryMb: app?.privateMb ?? null,
    sharedMemoryMb: app?.sharedMb ?? null,
    purgeableMemoryMb: app?.purgeableMb ?? null,
    wiredMemoryMb: app?.wiredMb ?? null,
    dalvikMemoryMb: null,
    nativeMemoryMb: null,
    heapUsedMb: null,
    heapAllocatedMb: null,
    gcCount: null,
    gcPauseMs: null,
    fps,
    renderJanks,
    layoutMeasureMs: null,
    drawTimeMs: null,
    inputEventsMs: null,
    animationsMs: null,
    networkUploadKb: uploadKb,
    networkDownloadKb: downloadKb,
    energyScore: app?.powerScore ?? null,
    batteryPercent: battery.percent,
    batteryTempC: battery.tempC,
    thermalState: null,
    chargingState: battery.chargingState,
    networkType: null as ReturnType<typeof parseIosRadioText>['networkType'],
    radioTechnology: null as string | null,
    networkSpeedMbps: null,
    batteryCurrentMa: battery.currentMa,
    batteryVoltageMv: battery.voltageMv,
    devicePowerMw: batteryPowerMw(battery.currentMa, battery.voltageMv),
    gpuPercent: graphics.gpuPercent,
    gpuFrameMs: graphics.frameTimeMs,
    diskReadKb: null,
    diskWriteKb: null,
    activeScreen: session.metrics.at(-1)?.activeScreen || session.application.appName || job.packageName,
  };
  const measured = [point.appCpuPercent, point.appMemoryMb, point.fps, point.batteryPercent, point.deviceCpuPercent, point.networkUploadKb, point.networkDownloadKb].some((value) => value != null);
  if (!measured) {
    rememberWarnings(job, session, warnings.length ? warnings : ['No iPhone sample was stored. Battery, sysmon, and FPS all came back empty.'], offsetMs);
    return;
  }
  session.metrics.push(point);
  if (session.metrics.length > 3600) session.metrics.splice(0, session.metrics.length - 3600);
  if (app) session.memoryByComponent = iosMemoryComponents(app);
  if (app && point.memoryParts == null && session.memoryByComponent?.length) {
    point.memoryParts = session.memoryByComponent.map((part) => ({ component: part.component, mb: part.allocatedMb }));
  }
  if (job.samplesTaken % 5 === 0) {
    await captureIosStacks(job, session, offsetMs);
  }
  if (app) {
    const summary = storageFromIo(
      job.samplesTaken === 0 ? null : { readBytes: job.prevReadBytes, writeBytes: job.prevWriteBytes, readOps: null, writeOps: null },
      { readBytes: app.diskReadBytes, writeBytes: app.diskWriteBytes, readOps: null, writeOps: null },
      session.storageSummary
    );
    if (summary) session.storageSummary = summary;
    const hadPrevious = job.prevReadBytes != null || job.prevWriteBytes != null;
    if (hadPrevious) {
      point.diskReadKb = ioRateKbPerSec(job.prevReadBytes, app.diskReadBytes, session.samplingIntervalMs);
      point.diskWriteKb = ioRateKbPerSec(job.prevWriteBytes, app.diskWriteBytes, session.samplingIntervalMs);
    }
    job.prevReadBytes = app.diskReadBytes;
    job.prevWriteBytes = app.diskWriteBytes;
  }
  job.samplesTaken += 1;
  if (system.cpuCount && system.cpuCount > 0) session.device.cpuCores = system.cpuCount;
  session.device.capabilities = {
    ...session.device.capabilities,
    appCpu: point.appCpuPercent == null ? session.device.capabilities.appCpu : 'available',
    deviceCpu: point.deviceCpuPercent == null ? session.device.capabilities.deviceCpu : 'available',
    perCoreCpu: system.perCoreCpuPercent ? 'available' : session.device.capabilities.perCoreCpu,
    frameJank: renderJanks == null ? 'unavailable' : 'available',
    networkSpeed: point.networkUploadKb == null && point.networkDownloadKb == null ? session.device.capabilities.networkSpeed : 'available',
    nativeHeap: point.anonMemoryMb == null && point.nativeMemoryMb == null ? session.device.capabilities.nativeHeap : 'available',
    batteryDrainApp: 'unavailable',
  };
  session.screens = screensFromMetrics(session.metrics);
  const baseline = session.metrics.find((sample) => sample.appMemoryMb != null)?.appMemoryMb ?? 0;
  if (point.appMemoryMb != null) {
    const freshAlerts = evaluatePointAlerts(point, baseline, requireStore().readSettings().thresholds).filter(
      (alert) => !session.alerts.some((existing) => existing.category === alert.category && Math.abs(existing.offsetMs - alert.offsetMs) < 5000)
    );
    session.alerts = [...freshAlerts, ...session.alerts].slice(0, 50);
  }
  if (session.collector) session.collector.lastSampleDurationMs = Date.now() - started;
  rememberWarnings(job, session, warnings, offsetMs);
  const radio = await appendIosSyslog(job, session, serial, offsetMs);
  if (radio.networkType) {
    point.networkType = radio.networkType;
    point.radioTechnology = radio.radioTechnology;
  }
  session.componentReadings = [
    ...(session.componentReadings ?? []),
    ...stampComponents(
      componentReadingsForSample({ thermal: '', sensors: '', gfxinfo: '', graphicsText, radio }),
      offsetMs
    ),
  ].slice(-800);
}

async function appendIosSyslog(job: ActiveJob, session: SessionData, serial: string, offsetMs: number) {
  const syslog = await execCommand(resolveHostTool('idevicesyslog'), ['-u', serial], 1500);
  const text = String(syslog.stdout);
  const radio = parseIosRadioText(text);
  if (syslog.missing) {
    rememberWarnings(job, session, ['idevicesyslog could not be read'], offsetMs);
    return radio;
  }
  if (!text.trim()) return radio;
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && line.includes(job.packageName))
    .slice(-20);
  for (const line of lines) {
    const messageLine = line.slice(0, 500);
    if (job.seenLogs.has(messageLine)) continue;
    job.seenLogs.add(messageLine);
    const levelName = /error|fatal|crash|terminating/i.test(messageLine) ? 'ERROR' : 'INFO';
    pushLog(session, levelName, 'idevicesyslog', messageLine, offsetMs);
  }
  const latest = session.metrics.at(-1);
  for (const call of [...parseHttpExchanges(text), ...parseIosUrlLoads(text)]) {
    const key = `${call.method} ${call.endpoint} ${call.durationMs}`;
    if (job.seenLogs.has(key)) continue;
    job.seenLogs.add(key);
    const path = call.endpoint.toLowerCase();
    session.apis.push({
      id: `API_${session.apis.length + 1}_${offsetMs}`,
      timestamp: new Date().toISOString(),
      offsetMs,
      endpoint: call.endpoint,
      method: call.method,
      category: /\/(login|auth|oauth|token)\b/.test(path) ? 'Auth / Login' : 'Backend API',
      durationMs: call.durationMs,
      dnsMs: null,
      tlsMs: null,
      ttfbMs: null,
      status: call.status,
      reqBytes: null,
      resBytes: null,
      screen: latest?.activeScreen ?? '',
      traceId: '',
      retryCount: 0,
      failureReason: call.status != null && call.status >= 400 ? `HTTP ${call.status}` : null,
      networkType: latest?.networkType ?? null,
    });
  }
  session.apis = session.apis.slice(-400);
  for (const crash of parseIosCrashLines(text, job.packageName)) {
    if (job.seenLogs.has(crash.title)) continue;
    job.seenLogs.add(crash.title);
    session.crashes = [
      crashFromEvent(
        { kind: 'crash', title: crash.title, stack: crash.stack, threadName: 'main', startupMs: null, screen: latest?.activeScreen ?? null, dedupeKey: crash.title },
        offsetMs,
        session
      ),
      ...session.crashes,
    ].slice(0, 40);
  }
  return radio;
}

export async function listIosApps(serial: string): Promise<Array<{ packageName: string; versionName: string }>> {
  const safeSerial = assertId(serial, 'serial');
  const listed = await runPymobiledevice(['apps', 'list', '--udid', safeSerial], 12000);
  const installer = await execCommand(resolveHostTool('ideviceinstaller'), ['-u', safeSerial, '-l'], 12000);
  const apps = parseInstalledApps(`${listed.stdout}\n${String(installer.stdout)}`);
  if (apps.length === 0) {
    throw new Error(listed.missing && installer.missing
      ? 'Neither pymobiledevice3 nor ideviceinstaller is installed, so the iPhone app list was not read.'
      : toolFailure(listed.missing ? installer : listed, 'The iPhone app list was empty.'));
  }
  return apps.map((app) => ({ packageName: app.packageName, versionName: app.versionName }));
}

export async function captureIosScreenshot(serial: string, dest: string): Promise<void> {
  const safeSerial = assertId(serial, 'serial');
  const primary = await runPymobiledevice(['developer', 'core-device', 'screen-capture', 'screenshot', dest, '--udid', safeSerial], 20000);
  if (primary.missing) throw new Error('pymobiledevice3 is not installed, so the iPhone screenshot was not taken.');
  const fs = await import('node:fs');
  if (!fs.existsSync(dest) || fs.statSync(dest).size < 32) {
    const fallback = await runPymobiledevice(['developer', 'dvt', 'screenshot', dest, '--udid', safeSerial], 20000);
    if (!fs.existsSync(dest) || fs.statSync(dest).size < 32) {
      throw new Error(toolFailure(fallback.code === 0 ? primary : fallback, 'iPhone screenshot failed. Developer Mode has to be on.'));
    }
  }
}

export async function captureIosStackshot(serial: string, packageName: string): Promise<string> {
  const safeSerial = assertId(serial, 'serial');
  const leaf = packageName.split('.').pop() || packageName;
  const attempts = [packageName, leaf].filter((value, index, all) => value && all.indexOf(value) === index);
  let lastError = 'Stackshot did not return thread stacks.';
  for (const processName of attempts) {
    const symbolicated = await runPymobiledevice(
      ['developer', 'dvt', 'core-profile-session', 'stackshot', '--process', processName, '--udid', safeSerial],
      20000
    );
    if (symbolicated.missing) throw new Error('pymobiledevice3 is not installed, so no iPhone stackshot was captured.');
    const text = symbolicated.stdout.trim();
    if (/Thread\s+\d+/.test(text)) return text;
    lastError = toolFailure(symbolicated, lastError);
  }
  for (const processName of attempts) {
    const result = await runPymobiledevice(
      ['developer', 'dvt', 'core-profile-session', 'stackshot', '--json', '--process', processName, '--udid', safeSerial],
      20000
    );
    const text = result.stdout.trim();
    const start = Math.min(...[text.indexOf('{'), text.indexOf('[')].filter((index) => index >= 0));
    if (Number.isFinite(start)) {
      const body = text.slice(start);
      if (body.startsWith('{') || body.startsWith('[')) return body;
    }
    lastError = toolFailure(result, lastError);
  }
  throw new Error(lastError);
}

async function sampleIosLaunch(
  serial: string,
  packageName: string,
  appName: string,
  phase: 'before' | 'during'
): Promise<import('../types').LaunchCpuSnapshot | null> {
  try {
    const sysmon = await runPymobiledevice(['developer', 'dvt', 'sysmon', 'process', 'single', '--udid', serial], 12000);
    const systemDump = await runPymobiledevice(['developer', 'dvt', 'sysmon', 'system', '--udid', serial], 8000);
    const processes = parseSysmonProcesses(sysmon.stdout);
    const app = matchAppProcess(processes, [packageName, appName]);
    const system = parseSysmonSystem(systemDump.stdout);
    const deviceThreads = processes.reduce((sum, process) => sum + (process.threads ?? 0), 0);
    return {
      at: new Date().toISOString(),
      phase,
      appRunning: app != null,
      appCpuPercent: app?.cpuPercent ?? null,
      deviceCpuPercent: system.deviceCpuPercent,
      threads: app?.threads ?? null,
      appMemoryMb: app?.memoryMb ?? null,
      residentMemoryMb: app?.residentMb ?? null,
      deviceThreads: deviceThreads > 0 ? deviceThreads : null,
      processCount: app ? 1 : null,
      hotThreads: [],
    };
  } catch {
    return null;
  }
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

  let versionName = input.version || 'unknown';
  try {
    const versionDump = await adbShell(serial, `dumpsys package ${packageName} | grep -m 1 versionName`);
    versionName = versionDump.match(/versionName=(\S+)/)?.[1] || versionName;
  } catch {
    // A missing version line must not block the profile. The package name is enough to sample.
  }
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
  const captureMode = input.captureMode === 'auto' ? 'auto' : 'manual';
  session.captureMode = captureMode;
  let beforeLaunch: LaunchCpuSnapshot | null = null;
  try {
    beforeLaunch = await sampleLaunchCpu(serial, packageName, 'before');
    const beforeMemory = await sampleLaunchMemory(serial, packageName);
    beforeLaunch = { ...beforeLaunch, ...beforeMemory };
  } catch (error) {
    pushLog(session, 'WARN', 'Collector', error instanceof Error ? error.message : 'CPU before launch was not read', 0);
  }
  let opened = '';
  try {
    opened = await launchAndroidPackage(serial, packageName);
  } catch (error) {
    opened = '';
    pushLog(session, 'WARN', 'Collector', error instanceof Error ? error.message : 'Could not open the app', 0);
  }
  let duringLaunch: LaunchCpuSnapshot | null = null;
  try {
    duringLaunch = await sampleLaunchCpu(serial, packageName, 'during');
    const duringMemory = await sampleLaunchMemory(serial, packageName);
    duringLaunch = { ...duringLaunch, ...duringMemory };
  } catch (error) {
    pushLog(session, 'WARN', 'Collector', error instanceof Error ? error.message : 'CPU during launch was not read', 0);
  }
  if (beforeLaunch) session.launchComparison = { before: beforeLaunch, during: duringLaunch };
  pushLog(
    session,
    'INFO',
    'Collector',
    opened
      ? `Opened ${opened} on the device and started profiling ${packageName} on ${serial}.`
      : `Profiling ${packageName} on ${serial} without opening the app. Unlock the phone if the screen is locked.`,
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
    prevAppTicks: null,
    prevAppSampleAt: null,
    prevNetRx: null,
    prevNetTx: null,
    prevReadBytes: null,
    prevWriteBytes: null,
    prevReadOps: null,
    prevWriteOps: null,
    captureMode,
    exploreCount: 0,
    explored: new Set(),
    samplesTaken: 0,
    warned: new Set(),
    seenLogs: new Set(),
    iosProcessName: null,
    iosRefreshHz: null,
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
    categories: input.categories?.length ? input.categories : ['CPU', 'Memory', 'Render', 'Network', 'Energy'],
    samplingMode,
    intervalMs: INTERVALS[samplingMode],
    transport: 'ios',
    serial,
    overheadNote:
      'iPhone battery comes from libimobiledevice. Process CPU, footprint, resident and anonymous memory, thread stacks, display FPS, network bytes, and disk bytes come from pymobiledevice3 when Developer Mode is on. Layout time and a Java heap are not provided by those tools.',
  });
  session.captureMode = input.captureMode === 'auto' ? 'auto' : 'manual';
  const beforeLaunch = await sampleIosLaunch(serial, session.application.packageName, session.application.appName, 'before');
  let openedIos = false;
  if (session.application.packageName && session.application.packageName !== 'unknown.ios.app') {
    const launched = await runPymobiledevice(['developer', 'dvt', 'launch', session.application.packageName, '--udid', serial], 20000);
    openedIos = !launched.missing && launched.code === 0;
    if (!openedIos) {
      pushLog(session, 'WARN', 'iOS', toolFailure(launched, 'Could not open the app on the iPhone'), 0);
    }
  }
  pushLog(
    session,
    'INFO',
    'iOS',
    openedIos
      ? `Opened ${session.application.packageName} on the iPhone and started profiling.`
      : `Profiling ${session.application.packageName} on ${serial}. CPU and memory are read from sysmon, FPS from Core Animation, and battery from ideviceinfo.`,
    0
  );
  const duringLaunch = await sampleIosLaunch(serial, session.application.packageName, session.application.appName, 'during');
  if (beforeLaunch) session.launchComparison = { before: beforeLaunch, during: duringLaunch };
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
    prevAppTicks: null,
    prevAppSampleAt: null,
    prevNetRx: null,
    prevNetTx: null,
    prevReadBytes: null,
    prevWriteBytes: null,
    prevReadOps: null,
    prevWriteOps: null,
    samplesTaken: 0,
    warned: new Set(),
    seenLogs: new Set(),
    iosProcessName: null,
    iosRefreshHz: null,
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
        batteryDrainApp: 'unavailable',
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
  session.captureMode = input.captureMode === 'auto' ? 'auto' : 'manual';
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
    prevAppTicks: null,
    prevAppSampleAt: null,
    prevNetRx: null,
    prevNetTx: null,
    prevReadBytes: null,
    prevWriteBytes: null,
    prevReadOps: null,
    prevWriteOps: null,
    samplesTaken: 0,
    warned: new Set(),
    seenLogs: new Set(),
    iosProcessName: null,
    iosRefreshHz: null,
    timer: null,
  };
  await pauseOtherJobs(session.sessionId);
  requireStore().writeSession(session);
  jobs.set(session.sessionId, job);
  await tick(session.sessionId);
  arm(job);
  return requireStore().readSession(session.sessionId) ?? session;
}

export function resetCollectorBaselines(sessionId: string): void {
  const job = jobs.get(sessionId);
  if (!job) return;
  job.prevProcStat = null;
  job.prevAppTicks = null;
  job.prevAppSampleAt = null;
  job.prevNetRx = null;
  job.prevNetTx = null;
  job.prevReadBytes = null;
  job.prevWriteBytes = null;
  job.prevReadOps = null;
  job.prevWriteOps = null;
  job.prevGpuBusy = null;
  job.prevGpuTotal = null;
  job.samplesTaken = 0;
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

export async function setCaptureMode(sessionId: string, mode: 'manual' | 'auto'): Promise<SessionData> {
  return withCollectorLock(sessionId, async () => {
    const session = requireStore().readSession(sessionId);
    if (!session) throw new Error('Session not found');
    session.captureMode = mode;
    requireStore().writeSession(session);
    const job = jobs.get(sessionId);
    if (job) job.captureMode = mode;
    return requireStore().readSession(sessionId) ?? session;
  });
}

export async function resumeProfile(sessionId: string): Promise<SessionData> {
  const existing = requireStore().readSession(sessionId);
  if (!existing) throw new Error('Session not found');
  if (existing.status === 'completed') throw new Error('This session is stopped. Start a new profiling session.');
  if (!existing.collector) {
    throw new Error('This session is a recorded example. Connect a phone and start a device profile to collect CPU, memory, FPS, and render timings.');
  }
  if (existing.collector.transport === 'adb' || existing.collector.transport === 'ios') {
    const scanned = await scanHostDevices();
    const osName = existing.collector.transport === 'ios' ? 'iOS' : 'Android';
    const connected = scanned.devices.some(
      (device) => device.deviceId === existing.collector?.serial && device.osName === osName && device.connected
    );
    if (!connected) {
      const note = scanned.notes.find((item) =>
        existing.collector?.transport === 'adb'
          ? /adb|Android|USB debugging/i.test(item)
          : /idevice|iPhone|pymobiledevice|devicectl|libimobiledevice/i.test(item)
      );
      const label = osName === 'iOS' ? 'iPhone' : 'Android device';
      throw new Error(note || `${label} ${existing.collector.serial} is not connected`);
    }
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
    prevAppTicks: null,
    prevAppSampleAt: null,
      prevNetRx: null,
      prevNetTx: null,
    prevReadBytes: null,
    prevWriteBytes: null,
    prevReadOps: null,
    prevWriteOps: null,
    captureMode: existing.captureMode === 'auto' ? 'auto' : 'manual',
    exploreCount: existing.autoTour?.filter((step) => step.action.startsWith('tap ') || step.action === 'scroll').length ?? 0,
    explored: new Set(),
    samplesTaken: 0,
      warned: new Set(),
      seenLogs: new Set(existing.logs.map((log) => log.message)),
      iosProcessName: null,
      iosRefreshHz: null,
      timer: null,
    };
    jobs.set(sessionId, job);
    arm(job);
  }
  if (existing.metrics.length === 0) resetCollectorBaselines(sessionId);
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
