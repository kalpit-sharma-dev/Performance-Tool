import type { DeviceComponentReading, JankFrame, MemoryComponentSlice, MetricPoint, ThermalState, ThreadCpuSample } from '../types';
import { parseAndroidDuration, parseFrameHistogram, parseFrameTimeHistogram, type FrameHistogram } from './androidEvents';
import { classifyRadio, componentReadingsForSample, parseGraphicsCounters, parseSignalDbm } from './deviceComponents';

type ChargingState = MetricPoint['chargingState'];

export interface AndroidRawSample {
  packageName: string;
  cpuCores: number;
  intervalMs: number;
  cpuinfo: string;
  meminfo: string;
  procMeminfo: string;
  gfxinfo: string;
  battery: string;
  activity: string;
  thermal: string;
  procStat: string;
  prevProcStat: string | null;
  wifi: string;
  telephony: string;
  threadCount: number | null;
  netRxBytes: number | null;
  netTxBytes: number | null;
  prevNetRxBytes: number | null;
  prevNetTxBytes: number | null;
  pid: number | null;
  refreshHz?: number;
  procIo?: string;
  batteryStats?: string;
  sensors?: string;
  cpuFreq?: string;
  /** `/proc/<pid>/stat` lines for every process of the package, prefixed with `STAT:`. */
  appStat?: string;
  clkTck?: number | null;
  /** utime+stime from the previous sample, keyed by pid. */
  prevAppTicks?: Record<string, number> | null;
  /** Milliseconds since those ticks were read. */
  appElapsedMs?: number | null;
  /** /proc/stat captured at the start of this sample, used when no earlier sample exists. */
  spanProcStat?: string | null;
  /** App `/proc/<pid>/stat` lines captured at the start of this sample. */
  spanAppStat?: string | null;
  /** Milliseconds between the start and end snapshots inside this sample. */
  spanMs?: number | null;
  uidIo?: string | null;
  spanProcIo?: string | null;
  spanUidIo?: string | null;
  netRxStart?: number | null;
  netTxStart?: number | null;
  gpu?: string | null;
  uid?: number | null;
}

export interface ParsedAndroidSample {
  ok: true;
  point: Omit<MetricPoint, 'timestamp' | 'offsetMs'>;
  warnings: string[];
  pid: number | null;
  screen: string;
  threadSamples: ThreadCpuSample[];
  memoryByComponent: MemoryComponentSlice[];
  components: DeviceComponentReading[];
}

export interface RejectedAndroidSample {
  ok: false;
  warnings: string[];
}

function round(n: number, digits = 2): number {
  const p = 10 ** digits;
  return Math.round(n * p) / p;
}

function kbToMb(kb: number): number {
  return round(kb / 1024);
}

/** Package names from `pm list packages`. Version text and blank lines are ignored. */
export function parsePmPackageList(text: string): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  for (const line of text.split(/\n/)) {
    const match = line.trim().match(/^package:([A-Za-z][\w.]*)/);
    if (!match) continue;
    const name = match[1];
    if (!name.includes('.') || seen.has(name)) continue;
    seen.add(name);
    names.push(name);
  }
  names.sort((a, b) => a.localeCompare(b));
  return names;
}

/** Last launcher component from `cmd package resolve-activity --brief`. */
export function parseLauncherComponent(text: string, packageName: string): string | null {
  const lines = text.split('\n').map((line) => line.trim()).filter((line) => line.length > 0);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const token = lines[index].split(/\s+/)[0];
    const pkg = token.split('/')[0];
    if (pkg !== packageName || !token.includes('/')) continue;
    if (!/^[A-Za-z][\w.]*\/\.?[\w.$]+$/.test(token)) continue;
    return token;
  }
  return null;
}

export function parseAdbDevices(text: string): Array<{
  serial: string;
  state: 'device' | 'unauthorized' | 'offline' | 'unknown';
  model: string | null;
  usb: boolean;
  emulator: boolean;
}> {
  const rows: Array<{
    serial: string;
    state: 'device' | 'unauthorized' | 'offline' | 'unknown';
    model: string | null;
    usb: boolean;
    emulator: boolean;
  }> = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('List of devices') || trimmed.startsWith('*')) continue;
    const parts = trimmed.split(/\s+/);
    if (parts.length < 2) continue;
    const serial = parts[0];
    const stateToken = parts[1];
    const state =
      stateToken === 'device' || stateToken === 'unauthorized' || stateToken === 'offline'
        ? stateToken
        : 'unknown';
    const modelMatch = trimmed.match(/\bmodel:(\S+)/);
    rows.push({
      serial,
      state,
      model: modelMatch ? modelMatch[1].replace(/_/g, ' ') : null,
      usb: /\busb:/.test(trimmed),
      emulator: serial.startsWith('emulator-'),
    });
  }
  return rows;
}

export function parseAndroidOsFacts(props: Record<string, string>, uname: string): {
  apiLevel: string;
  kernelVersion: string;
  hardwareModel: string;
} {
  const kernel = uname.trim().split(/\s+/)[0] || props['ro.kernel.version'] || props['ro.build.kernel.id'] || '';
  return {
    apiLevel: props['ro.build.version.sdk'] || '',
    kernelVersion: kernel,
    hardwareModel: props['ro.product.board'] || props['ro.hardware'] || props['ro.product.device'] || '',
  };
}

export function parseGetprop(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /\[([^\]]+)\]:\s*\[([^\]]*)\]/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) {
    out[match[1]] = match[2];
  }
  return out;
}

export function parseProcMeminfoKb(text: string): { totalKb: number | null; availableKb: number | null } {
  const total = text.match(/^MemTotal:\s+(\d+)\s+kB/m);
  const available = text.match(/^MemAvailable:\s+(\d+)\s+kB/m);
  return {
    totalKb: total ? Number(total[1]) : null,
    availableKb: available ? Number(available[1]) : null,
  };
}

export function parseCpuCoreCount(cpuinfo: string): number | null {
  const count = cpuinfo.split(/\r?\n/).filter((line) => /^processor\s*:/.test(line)).length;
  return count > 0 ? count : null;
}

export function parseMaxFreqGhz(khzText: string): number | null {
  const n = Number(String(khzText).trim());
  if (!Number.isFinite(n) || n <= 0) return null;
  return round(n / 1_000_000, 2);
}

export function parseUptimeSeconds(text: string): number | null {
  const match = text.trim().match(/^([\d.]+)/);
  if (!match) return null;
  const seconds = Number(match[1]);
  return Number.isFinite(seconds) ? Math.round(seconds) : null;
}

export function parseDfKilobytes(text: string): { totalKb: number | null; usedKb: number | null } {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^Filesystem/.test(line));
  const last = lines[lines.length - 1];
  if (!last) return { totalKb: null, usedKb: null };
  const parts = last.split(/\s+/);
  const nums = parts.map((part) => Number(part.replace(/,/g, ''))).filter((n) => Number.isFinite(n));
  if (nums.length < 2) return { totalKb: null, usedKb: null };
  return { totalKb: nums[0], usedKb: nums[1] };
}

const CPU_ROW = /^\s*([+-])?\s*([\d.]+)%\s+(\d+)\/(.+?):\s*\d/;

function processNameMatches(name: string, packageName: string): boolean {
  if (name === packageName || name.startsWith(`${packageName}:`)) return true;
  return name.split(':').some((part) => part === packageName);
}

function readCpuRow(line: string): { prefix: string; pct: number; tid: number; name: string } | null {
  const proc = line.match(CPU_ROW);
  if (!proc) return null;
  return { prefix: proc[1] ?? '', pct: Number(proc[2]), tid: Number(proc[3]), name: proc[4] };
}

export function parseCpuinfo(
  text: string,
  packageName: string
): { appCpuPercent: number | null; deviceCpuPercent: number | null; warnings: string[] } {
  const warnings: string[] = [];
  if (!text.trim()) {
    return { appCpuPercent: null, deviceCpuPercent: null, warnings: ['dumpsys cpuinfo was empty'] };
  }

  let app = 0;
  let appFound = false;
  let device: number | null = null;
  let lastMatchedPackage = false;

  for (const line of text.split(/\r?\n/)) {
    const total = line.match(/([\d.]+)%\s+TOTAL\b/i);
    if (total && !/\d+\//.test(line)) {
      device = Number(total[1]);
      continue;
    }
    const proc = readCpuRow(line);
    if (!proc) continue;
    const matchesPkg = processNameMatches(proc.name, packageName);
    // A "+" prefix means "added" on a process row and "thread" on the following rows.
    // The process row already includes its threads, so thread rows are not added again.
    if (matchesPkg) {
      app += proc.pct;
      appFound = true;
      lastMatchedPackage = true;
    } else if (proc.prefix === '+' && lastMatchedPackage) {
      lastMatchedPackage = true;
    } else {
      lastMatchedPackage = false;
    }
  }

  if (!appFound) warnings.push(`dumpsys cpuinfo had no rows for ${packageName}`);
  if (device === null) warnings.push('dumpsys cpuinfo had no TOTAL row');
  return {
    appCpuPercent: appFound ? round(app, 1) : null,
    deviceCpuPercent: device === null ? null : round(device, 1),
    warnings,
  };
}

function firstNumber(line: string): number | null {
  const match = line.match(/([\d,]+)/);
  return match ? Number(match[1].replace(/,/g, '')) : null;
}

export function parseMeminfo(text: string, procMeminfo: string): {
  appPssMb: number | null;
  appRssMb: number | null;
  privateDirtyMb: number | null;
  javaMb: number | null;
  nativeMb: number | null;
  heapUsedMb: number | null;
  heapAllocatedMb: number | null;
  deviceUsedMb: number | null;
  gcCount: number | null;
  gcPauseMs: number | null;
  viewCount: number | null;
  activityCount: number | null;
  warnings: string[];
} {
  const warnings: string[] = [];
  const summaryAt = text.search(/App Summary/i);
  const summary = summaryAt >= 0 ? text.slice(summaryAt) : '';
  const table = summaryAt >= 0 ? text.slice(0, summaryAt) : text;

  const javaSummary = summary.match(/Java Heap:\s+([\d,]+)/i);
  const nativeSummary = summary.match(/Native Heap:\s+([\d,]+)/i);
  const totalPss = summary.match(/TOTAL PSS:\s+([\d,]+)/i) ?? summary.match(/^\s*TOTAL:\s+([\d,]+)/im);
  const totalRss = summary.match(/TOTAL RSS:\s+([\d,]+)/i);

  let appPssKb = totalPss ? Number(totalPss[1].replace(/,/g, '')) : null;
  let appRssKb = totalRss ? Number(totalRss[1].replace(/,/g, '')) : null;
  let privateDirtyKb: number | null = null;
  let javaKb = javaSummary ? Number(javaSummary[1].replace(/,/g, '')) : null;
  let nativeKb = nativeSummary ? Number(nativeSummary[1].replace(/,/g, '')) : null;

  const dalvikLine = table.split(/\r?\n/).find((line) => /^\s*Dalvik Heap\s+[\d,]/.test(line));
  const javaTableLine = table.split(/\r?\n/).find((line) => /^\s*Java Heap\s+[\d,]/.test(line));
  const nativeTableLine = table.split(/\r?\n/).find((line) => /^\s*Native Heap\s+[\d,]/.test(line));
  const totalLine = table.split(/\r?\n/).find((line) => /^\s*TOTAL\s+[\d,]/.test(line));

  if (appPssKb === null && totalLine) appPssKb = firstNumber(totalLine);
  if (totalLine) {
    const totalNums = [...totalLine.matchAll(/[\d,]+/g)].map((match) => Number(match[0].replace(/,/g, '')));
    if (totalNums.length >= 2) privateDirtyKb = totalNums[1];
    if (appRssKb === null && /Rss/i.test(table) && totalNums.length >= 5) appRssKb = totalNums[4];
  }
  if (javaKb === null && (dalvikLine || javaTableLine)) javaKb = firstNumber((dalvikLine ?? javaTableLine) as string);
  if (nativeKb === null && nativeTableLine) nativeKb = firstNumber(nativeTableLine);

  const heapSource = dalvikLine ?? javaTableLine ?? '';
  const heapNums = [...heapSource.matchAll(/[\d,]+/g)].map((match) => Number(match[0].replace(/,/g, '')));
  let heapAllocatedKb: number | null = heapNums.length >= 5 ? heapNums[4] : null;
  let heapUsedKb: number | null = heapNums.length >= 6 ? heapNums[5] : null;

  if ((heapUsedKb === null || heapAllocatedKb === null) && javaKb !== null) {
    warnings.push('Dalvik/Java heap Size and Alloc columns were missing; heap figures fall back to Java Heap PSS.');
    heapUsedKb = heapUsedKb ?? javaKb;
    heapAllocatedKb = heapAllocatedKb ?? javaKb;
  }
  if (appPssKb === null) warnings.push('dumpsys meminfo had no TOTAL PSS');

  const mem = parseProcMeminfoKb(procMeminfo);
  let deviceUsedMb: number | null = null;
  if (mem.totalKb !== null && mem.availableKb !== null) {
    deviceUsedMb = kbToMb(Math.max(0, mem.totalKb - mem.availableKb));
  } else if (procMeminfo.trim()) {
    warnings.push('/proc/meminfo did not include MemTotal and MemAvailable');
  } else {
    warnings.push('/proc/meminfo was empty');
  }

  const gcCountMatch = text.match(/GC count:\s+(\d+)/i);
  const gcPauseMatch = text.match(/GC pause(?: total)?:\s+([\d.]+)/i);
  const objects = text.match(/^\s*Views:\s+(\d+)/m);
  const activities = text.match(/^\s*Activities:\s+(\d+)/m);

  return {
    appPssMb: appPssKb === null ? null : kbToMb(appPssKb),
    appRssMb: appRssKb === null ? null : kbToMb(appRssKb),
    privateDirtyMb: privateDirtyKb === null ? null : kbToMb(privateDirtyKb),
    javaMb: javaKb === null ? null : kbToMb(javaKb),
    nativeMb: nativeKb === null ? null : kbToMb(nativeKb),
    heapUsedMb: heapUsedKb === null ? null : kbToMb(heapUsedKb),
    heapAllocatedMb: heapAllocatedKb === null ? null : kbToMb(heapAllocatedKb),
    deviceUsedMb,
    gcCount: gcCountMatch ? Number(gcCountMatch[1]) : null,
    gcPauseMs: gcPauseMatch ? round(Number(gcPauseMatch[1]), 1) : null,
    viewCount: objects ? Number(objects[1]) : null,
    activityCount: activities ? Number(activities[1]) : null,
    warnings,
  };
}

export function parseCpuThreads(text: string, packageName: string, intervalMs: number): ThreadCpuSample[] {
  const threads: ThreadCpuSample[] = [];
  let insidePackage = false;
  for (const line of text.split(/\r?\n/)) {
    const proc = readCpuRow(line);
    if (!proc) continue;
    const matchesPkg = processNameMatches(proc.name, packageName);
    if (matchesPkg) {
      insidePackage = true;
      threads.push({
        tid: proc.tid,
        name: 'process',
        state: 'RUNNABLE',
        cpuPercent: round(proc.pct, 1),
        cpuTimeMs: Math.round((proc.pct / 100) * intervalMs),
      });
    } else if (proc.prefix === '+' && insidePackage) {
      threads.push({
        tid: proc.tid,
        name: proc.name,
        state: 'RUNNABLE',
        cpuPercent: round(proc.pct, 1),
        cpuTimeMs: Math.round((proc.pct / 100) * intervalMs),
      });
    } else {
      insidePackage = false;
    }
  }
  return threads;
}

export function parseMemoryComponents(meminfo: string): MemoryComponentSlice[] {
  const summaryAt = meminfo.search(/App Summary/i);
  if (summaryAt < 0) return [];
  const summary = meminfo.slice(summaryAt);
  const labels = ['Java Heap', 'Native Heap', 'Code', 'Stack', 'Graphics', 'Private Other', 'System'];
  const rows: Array<{ component: string; kb: number }> = [];
  for (const label of labels) {
    const match = summary.match(new RegExp(`${label}:\\s+([\\d,]+)`, 'i'));
    if (!match) continue;
    rows.push({ component: label, kb: Number(match[1].replace(/,/g, '')) });
  }
  const total = rows.reduce((sum, row) => sum + row.kb, 0);
  return rows.map((row) => ({
    component: row.component,
    allocatedMb: kbToMb(row.kb),
    retainedMb: kbToMb(row.kb),
    sharePct: total > 0 ? round((row.kb / total) * 100, 1) : 0,
  }));
}

export function parseGfxinfo(
  text: string,
  intervalMs: number,
  refreshHz = 60
): {
  fps: number | null;
  renderJanks: number | null;
  framesRendered: number | null;
  layoutMeasureMs: number | null;
  drawTimeMs: number | null;
  inputEventsMs: number | null;
  animationsMs: number | null;
  histogram: FrameHistogram;
  jankFrames: JankFrame[];
  warnings: string[];
} {
  const warnings: string[] = [];
  if (!text.trim()) {
    return {
      fps: null,
      renderJanks: null,
      framesRendered: null,
      layoutMeasureMs: null,
      drawTimeMs: null,
      inputEventsMs: null,
      animationsMs: null,
      histogram: parseFrameHistogram(text),
      jankFrames: [],
      warnings: ['dumpsys gfxinfo was empty'],
    };
  }

  const framesMatch = text.match(/Total frames rendered:\s+(\d+)/i);
  const jankMatch = text.match(/Janky frames:\s+(\d+)/i);
  const framesRendered = framesMatch ? Number(framesMatch[1]) : null;
  const windowMs = parseGfxWindowMs(text) ?? intervalMs;

  let fps: number | null = null;
  if (framesRendered === null) {
    warnings.push('dumpsys gfxinfo had no "Total frames rendered" line');
  } else if (windowMs <= 0) {
    warnings.push('gfxinfo frame window was 0 ms');
  } else {
    fps = round(framesRendered / (windowMs / 1000), 2);
  }

  const inputs: number[] = [];
  const anims: number[] = [];
  const layouts: number[] = [];
  const draws: number[] = [];
  let profileFrames = 0;
  let slowFrames = 0;
  const jankFrames: JankFrame[] = [];
  const deadlineNs = (1000 / Math.max(1, refreshHz)) * 1e6;
  const profile = text.split('---PROFILEDATA---')[1] ?? '';
  for (const line of profile.split(/\r?\n/)) {
    if (!/^\d/.test(line.trim())) continue;
    const cols = line.split(',').map((value) => Number(value.trim()));
    if (cols.length < 14 || cols.some((value) => Number.isNaN(value))) continue;
    const intended = cols[1];
    const inputStart = cols[5];
    const animStart = cols[6];
    const traversals = cols[7];
    const drawStart = cols[8];
    const syncQueued = cols[9];
    const swapBuffers = cols[12];
    const completed = cols[13];
    if (intended <= 0 || completed <= intended) continue;
    profileFrames += 1;
    const durationNs = completed - intended;
    if (durationNs > deadlineNs) {
      slowFrames += 1;
      jankFrames.push(
        buildJankFrame({
          inputStart,
          animStart,
          traversals,
          drawStart,
          syncQueued,
          swapBuffers,
          completed,
          durationNs,
          deadlineNs,
          intended,
          vsync: cols[2],
          oldestInput: cols[3],
          issueDraw: cols[11],
          dequeueNs: cols[14],
          queueNs: cols[15],
          gpuCompleted: cols[16],
        })
      );
    }
    if (inputStart > 0 && animStart >= inputStart) inputs.push((animStart - inputStart) / 1e6);
    if (animStart > 0 && traversals >= animStart) anims.push((traversals - animStart) / 1e6);
    if (traversals > 0 && drawStart >= traversals) layouts.push((drawStart - traversals) / 1e6);
    if (drawStart > 0 && syncQueued >= drawStart) draws.push((syncQueued - drawStart) / 1e6);
  }
  jankFrames.sort((left, right) => right.durationMs - left.durationMs);

  const avg = (values: number[]) => (values.length ? round(values.reduce((sum, value) => sum + value, 0) / values.length, 2) : null);
  if (!profile.trim()) {
    warnings.push('gfxinfo PROFILEDATA rows were missing, so layout, draw, input, and animation times were not collected');
  }

  const reportedJanks = jankMatch ? Number(jankMatch[1]) : null;
  return {
    fps,
    renderJanks: reportedJanks != null ? reportedJanks : profileFrames > 0 ? slowFrames : null,
    framesRendered,
    layoutMeasureMs: avg(layouts),
    drawTimeMs: avg(draws),
    inputEventsMs: avg(inputs),
    animationsMs: avg(anims),
    histogram: parseFrameHistogram(text),
    jankFrames: reportedJanks === 0 ? [] : jankFrames.slice(0, 40),
    warnings,
  };
}

function buildJankFrame(times: {
  inputStart: number;
  animStart: number;
  traversals: number;
  drawStart: number;
  syncQueued: number;
  swapBuffers: number;
  completed: number;
  durationNs: number;
  deadlineNs: number;
  intended: number;
  vsync?: number;
  oldestInput?: number;
  issueDraw?: number;
  dequeueNs?: number;
  queueNs?: number;
  gpuCompleted?: number;
}): JankFrame {
  const delta = (later: number, earlier: number) => (earlier > 0 && later >= earlier ? later - earlier : 0);
  const asMs = (value: number | undefined) => (value != null && Number.isFinite(value) && value > 0 ? round(value / 1e6, 2) : 0);
  const inputMs = round(delta(times.animStart, times.inputStart) / 1e6, 2);
  const animationMs = round(delta(times.traversals, times.animStart) / 1e6, 2);
  const layoutMs = round(delta(times.drawStart, times.traversals) / 1e6, 2);
  const drawMs = round(delta(times.syncQueued, times.drawStart) / 1e6, 2);
  const gpuMs = round(delta(times.completed, times.swapBuffers) / 1e6, 2);
  const ranked: Array<[JankFrame['stage'], number]> = [
    ['input', inputMs],
    ['animation', animationMs],
    ['layout', layoutMs],
    ['draw', drawMs],
    ['gpu', gpuMs],
  ];
  ranked.sort((left, right) => right[1] - left[1]);
  const stage = ranked[0][1] > 0 ? ranked[0][0] : 'unknown';
  const frame: JankFrame = {
    durationMs: round(times.durationNs / 1e6, 2),
    deadlineMs: round(times.deadlineNs / 1e6, 2),
    overByMs: round((times.durationNs - times.deadlineNs) / 1e6, 2),
    stage,
    inputMs,
    animationMs,
    layoutMs,
    drawMs,
    gpuMs,
    vsyncDelayMs: round(delta(times.vsync ?? 0, times.intended) / 1e6, 2),
    inputLatencyMs: round(delta(times.inputStart, times.oldestInput ?? 0) / 1e6, 2),
    syncMs: round(delta(times.issueDraw ?? 0, times.syncQueued) / 1e6, 2),
    commandMs: round(delta(times.swapBuffers, times.issueDraw ?? 0) / 1e6, 2),
    dequeueBufferMs: asMs(times.dequeueNs),
    queueBufferMs: asMs(times.queueNs),
    gpuDoneMs: round(delta(times.gpuCompleted ?? 0, times.completed) / 1e6, 2),
    cause: '',
  };
  frame.cause = jankFrameCause(frame);
  return frame;
}

export function jankFrameCause(frame: JankFrame): string {
  const timing = `Input ${frame.inputMs.toFixed(1)} ms, animation ${frame.animationMs.toFixed(1)} ms, layout ${frame.layoutMs.toFixed(1)} ms, draw ${frame.drawMs.toFixed(1)} ms, GPU ${frame.gpuMs.toFixed(1)} ms.`;
  if (frame.stage === 'input') return `Input handling took ${frame.inputMs.toFixed(1)} ms before drawing started. Check touch listeners that run on the UI thread. ${timing}`;
  if (frame.stage === 'animation') return `Animation work took ${frame.animationMs.toFixed(1)} ms on the UI thread. Check animators and transitions running during this frame. ${timing}`;
  if (frame.stage === 'layout') return `Layout and measure took ${frame.layoutMs.toFixed(1)} ms on the UI thread. Check onMeasure, onLayout, and requestLayout during this frame. ${timing}`;
  if (frame.stage === 'draw') return `Recording draw commands took ${frame.drawMs.toFixed(1)} ms. Check onDraw, custom drawables, and a large display list. ${timing}`;
  if (frame.stage === 'gpu') return `GPU or buffer swap took ${frame.gpuMs.toFixed(1)} ms after the UI thread finished. Check overdraw, large bitmaps, and GPU work. ${timing}`;
  return `This frame ran ${frame.overByMs.toFixed(1)} ms past the ${frame.deadlineMs.toFixed(1)} ms deadline. The profile row did not split that time across input, animation, layout, draw, or GPU.`;
}

export function parseBatteryCurrentMa(text: string): number | null {
  const match = text.match(/\bcurrent now:\s*(-?\d+)/i);
  if (!match) return null;
  const raw = Number(match[1]);
  if (!Number.isFinite(raw)) return null;
  return Math.abs(raw) >= 10000 ? Math.round(raw / 1000) : raw;
}

export function parseBatteryVoltageMv(text: string): number | null {
  const match = text.match(/\bvoltage(?:_now)?:\s*(-?\d+(?:\.\d+)?)/i);
  if (!match) return null;
  const raw = Number(match[1]);
  if (!Number.isFinite(raw) || raw <= 0) return null;
  if (raw >= 100_000) return Math.round(raw / 1000);
  return raw < 20 ? Math.round(raw * 1000) : Math.round(raw);
}

/** gfxinfo `Stats since` as milliseconds. Accepts `5432ms ago`, `2s500ms`, and a nanosecond count. */
export function parseGfxWindowMs(text: string): number | null {
  const line = text.match(/Stats since:\s*([^\n]+)/i)?.[1];
  if (!line) return null;
  const nanos = line.match(/(\d+)\s*ns\b/i);
  if (nanos && !/ms/i.test(line)) return Math.max(1, Math.round(Number(nanos[1]) / 1e6));
  const compact = line.replace(/\s*ago\s*$/i, '').replace(/\s+/g, '');
  const duration = parseAndroidDuration(compact);
  if (duration != null && duration > 0) return duration;
  const plain = line.match(/(\d+)\s*ms/i);
  return plain ? Number(plain[1]) : null;
}

/** Thread count from `THREADS: 120`, including the spaces `wc -l` prints. */
export function parseThreadCount(text: string): number | null {
  const threads = Number(text.match(/THREADS:\s*(\d+)/)?.[1] ?? '');
  return Number.isFinite(threads) && threads > 0 ? threads : null;
}

/**
 * Cumulative per-UID bytes from `dumpsys netstats` lines that name the uid and the counters.
 * The same iface and totals are counted once. History buckets that omit the uid are ignored.
 */
export function parseUidNetBytes(text: string, uid: number): { rx: number; tx: number } | null {
  if (!Number.isFinite(uid) || uid <= 0) return null;
  const uidRe = new RegExp(`\\buid=${uid}(?!\\d)`);
  const seen = new Set<string>();
  let rx = 0;
  let tx = 0;
  let found = false;
  for (const line of text.split(/\n/)) {
    if (!uidRe.test(line)) continue;
    const rxMatch = line.match(/\brxBytes=(\d+)/) ?? line.match(/\brb=(\d+)/);
    const txMatch = line.match(/\btxBytes=(\d+)/) ?? line.match(/\btb=(\d+)/);
    if (!rxMatch && !txMatch) continue;
    const iface = line.match(/\biface=(\S+)/)?.[1] ?? '';
    const key = `${iface}:${rxMatch?.[1] ?? ''}:${txMatch?.[1] ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    found = true;
    rx += Number(rxMatch?.[1] ?? 0);
    tx += Number(txMatch?.[1] ?? 0);
  }
  return found ? { rx, tx } : null;
}

/** Signed device power. Negative means the battery is discharging. */
export function batteryPowerMw(currentMa: number | null, voltageMv: number | null): number | null {
  if (currentMa == null || voltageMv == null || voltageMv <= 0) return null;
  if (!Number.isFinite(currentMa) || !Number.isFinite(voltageMv)) return null;
  return round((currentMa * voltageMv) / 1000, 1);
}

/**
 * `/proc/uid_io/stats` row for one uid. Read and write are storage bytes, foreground plus background.
 * Chars are syscall bytes and are not included.
 */
export function parseUidIoStats(text: string, uid: number): { readBytes: number; writeBytes: number } | null {
  if (!Number.isFinite(uid) || uid <= 0) return null;
  for (const line of text.split(/\n/)) {
    const fields = line.trim().split(/\s+/);
    if (fields.length < 11) continue;
    const lineUid = Number(fields[0].replace(/:$/, ''));
    if (lineUid !== uid) continue;
    const nums = fields.slice(1, 11).map(Number);
    if (nums.some((value) => !Number.isFinite(value) || value < 0)) continue;
    return { readBytes: nums[2] + nums[6], writeBytes: nums[3] + nums[7] };
  }
  return null;
}

/** GPU sysfs text: `PCT:` is already a percent, `BUSY:` and `LOAD:` may be a busy/total pair. */
export function parseGpuSample(text: string): { instant: number | null; busy: number | null; total: number | null } {
  let instant: number | null = null;
  let busy: number | null = null;
  let total: number | null = null;
  const asPercent = (raw: string): number | null => {
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0 || value > 100) return null;
    return value;
  };
  for (const line of text.split(/\n/)) {
    const pct = line.match(/^PCT:\s*([\d.]+)/);
    if (pct) {
      const value = asPercent(pct[1]);
      if (value != null) instant = value;
      continue;
    }
    const load = line.match(/^LOAD:\s*([\d.]+)(?:\s+([\d.]+))?/);
    if (load) {
      if (load[2]) {
        busy = Number(load[1]);
        total = Number(load[2]);
      } else {
        const value = asPercent(load[1]);
        if (value != null) instant = value;
      }
      continue;
    }
    const pair = line.match(/^BUSY:\s*([\d.]+)\s+([\d.]+)/);
    if (pair) {
      busy = Number(pair[1]);
      total = Number(pair[2]);
    }
  }
  return { instant, busy, total };
}

/** Instant percent, a short busy/total window, or a delta of cumulative counters. */
export function gpuPercentFromCounters(
  sample: { instant: number | null; busy: number | null; total: number | null },
  prevBusy: number | null,
  prevTotal: number | null
): number | null {
  if (sample.instant != null) return round(sample.instant, 1);
  const { busy, total } = sample;
  if (busy == null || total == null || total <= 0 || busy < 0) return null;
  if (total <= 1_000_000_000 && busy <= total) return round(Math.min(100, (busy / total) * 100), 1);
  if (prevBusy == null || prevTotal == null || total <= prevTotal || busy < prevBusy) return null;
  const deltaTotal = total - prevTotal;
  if (deltaTotal <= 0) return null;
  return round(Math.max(0, Math.min(100, ((busy - prevBusy) / deltaTotal) * 100)), 1);
}

export function parseCpuFreqMhz(text: string): number | null {
  const khz = text
    .split(/\s+/)
    .map(Number)
    .filter((value) => Number.isFinite(value) && value > 0 && value < 10_000_000);
  if (khz.length === 0) return null;
  const mean = khz.reduce((sum, value) => sum + value, 0) / khz.length;
  return Math.round(mean / 1000);
}

export function parseBattery(text: string): {
  level: number | null;
  tempC: number | null;
  chargingState: ChargingState;
  healthCode: number | null;
  currentMa: number | null;
  voltageMv: number | null;
  warnings: string[];
} {
  const warnings: string[] = [];
  if (!text.trim()) {
    return { level: null, tempC: null, chargingState: 'discharging', healthCode: null, currentMa: null, voltageMv: null, warnings: ['dumpsys battery was empty'] };
  }
  const levelMatch = text.match(/^  level:\s+(\d+)/m) ?? text.match(/\blevel:\s+(\d+)/);
  const tempMatch = text.match(/^  temperature:\s+(\d+)/m) ?? text.match(/\btemperature:\s+(\d+)/);
  const statusMatch = text.match(/^  status:\s+(\d+)/m) ?? text.match(/\bstatus:\s+(\d+)/);
  const healthMatch = text.match(/^  health:\s+(\d+)/m);
  const powered = /(?:AC|USB|Wireless) powered:\s*true/i.test(text);
  const status = statusMatch ? Number(statusMatch[1]) : null;
  let chargingState: ChargingState = 'discharging';
  if (status === 5) chargingState = 'full';
  else if (status === 2 || powered) chargingState = 'charging';
  if (!levelMatch) warnings.push('dumpsys battery had no level');
  if (!tempMatch) warnings.push('dumpsys battery had no temperature');
  return {
    level: levelMatch ? Number(levelMatch[1]) : null,
    tempC: tempMatch ? round(Number(tempMatch[1]) / 10, 1) : null,
    chargingState,
    healthCode: healthMatch ? Number(healthMatch[1]) : null,
    currentMa: parseBatteryCurrentMa(text),
    voltageMv: parseBatteryVoltageMv(text),
    warnings,
  };
}

export function parseThermal(text: string, tempC: number | null): { state: ThermalState; estimated: boolean } {
  const match = text.match(/(?:ThermalStatus|mThermalStatus|thermal status)\s*[:=]\s*(\d+)/i);
  if (!match) {
    const temp = tempC ?? 0;
    const state: ThermalState = temp >= 42 ? 'critical' : temp >= 38 ? 'serious' : temp >= 35 ? 'fair' : 'nominal';
    return { state, estimated: true };
  }
  const code = Number(match[1]);
  const state: ThermalState = code >= 4 ? 'critical' : code === 3 ? 'serious' : code === 2 ? 'fair' : 'nominal';
  return { state, estimated: false };
}

export function parseResumedScreen(activity: string, packageName: string): { screen: string; warnings: string[] } {
  const match = activity.match(/(?:topResumedActivity|mResumedActivity)[^\n]*\s([\w.]+)\/([^\s}]+)/);
  if (!match) {
    return { screen: 'Unknown', warnings: ['No resumed activity was visible in dumpsys activity'] };
  }
  const pkg = match[1];
  const className = match[2].replace(/^\./, '');
  const screen = className.split('.').filter(Boolean).pop() ?? className;
  const warnings = pkg === packageName ? [] : [`Foreground activity ${pkg}/${screen} is not ${packageName}`];
  return { screen, warnings };
}

export function parseNetwork(wifi: string, telephony: string) {
  return classifyRadio(wifi, telephony);
}

export function parseProcStat(text: string): Record<string, { busy: number; idle: number; total: number }> {
  const out: Record<string, { busy: number; idle: number; total: number }> = {};
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^(cpu\d*)\s+(.+)$/);
    if (!match) continue;
    const parts = match[2].trim().split(/\s+/).map(Number);
    if (parts.length < 4 || parts.some((value) => Number.isNaN(value))) continue;
    const [user, nice, system, idle, iowait = 0, irq = 0, softirq = 0, steal = 0] = parts;
    const busy = user + nice + system + irq + softirq + steal;
    out[match[1]] = { busy, idle, total: busy + idle + iowait };
  }
  return out;
}

/** Whole-device CPU, 0–100. Idle is the only non-busy state, so iowait counts as used, matching dumpsys TOTAL. */
export function deviceCpuPercentFromProc(prevText: string | null, currText: string): number | null {
  if (!prevText || !currText.trim()) return null;
  const prev = parseProcStat(prevText).cpu;
  const curr = parseProcStat(currText).cpu;
  if (!prev || !curr) return null;
  const deltaTotal = curr.total - prev.total;
  const deltaIdle = curr.idle - prev.idle;
  if (deltaTotal <= 0) return null;
  return round(Math.max(0, Math.min(100, (1 - deltaIdle / deltaTotal) * 100)), 1);
}

/** utime+stime for each `STAT:` line or raw `/proc/<pid>/stat` line. Keys are pid strings. */
export function parseAppCpuTicks(text: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const line of text.split(/\r?\n/)) {
    const body = line.replace(/^\s*STAT:/, '').trim();
    const pidMatch = body.match(/^(\d+)\s+\(/);
    const end = body.lastIndexOf(')');
    if (!pidMatch || end < 0) continue;
    const rest = body.slice(end + 1).trim().split(/\s+/);
    const utime = Number(rest[11]);
    const stime = Number(rest[12]);
    if (!Number.isFinite(utime) || !Number.isFinite(stime)) continue;
    out[pidMatch[1]] = utime + stime;
  }
  return out;
}

/**
 * App CPU as a share of one core over the elapsed wall time. 100 means one core was full.
 * Several cores can push it past 100. Ticks are jiffies (CLK_TCK). A pid that appears for the
 * first time, or whose counter went backwards, does not add its lifetime total.
 */
export function appCpuPercentFromTicks(
  prev: Record<string, number> | null,
  curr: Record<string, number>,
  elapsedMs: number | null,
  clkTck: number | null
): number | null {
  if (!prev || elapsedMs == null || elapsedMs < 50) return null;
  const hz = clkTck != null && clkTck > 0 ? clkTck : 100;
  let delta = 0;
  let matched = false;
  for (const [pid, ticks] of Object.entries(curr)) {
    const before = prev[pid];
    if (before == null || !Number.isFinite(ticks)) continue;
    matched = true;
    if (ticks >= before) delta += ticks - before;
  }
  if (!matched) return null;
  const percent = (delta / hz / (elapsedMs / 1000)) * 100;
  if (!Number.isFinite(percent)) return null;
  return round(Math.max(0, percent), 1);
}

export function perCorePercent(prevText: string | null, currText: string): number[] | null {
  if (!prevText || !currText.trim()) return null;
  const prev = parseProcStat(prevText);
  const curr = parseProcStat(currText);
  const cores: number[] = [];
  for (let index = 0; index < 64; index += 1) {
    const key = `cpu${index}`;
    if (!curr[key] || !prev[key]) break;
    const deltaBusy = curr[key].busy - prev[key].busy;
    const deltaTotal = curr[key].total - prev[key].total;
    cores.push(deltaTotal <= 0 ? 0 : round(Math.max(0, Math.min(100, (deltaBusy / deltaTotal) * 100)), 1));
  }
  return cores.length > 0 ? cores : null;
}

export function parseAndroidSample(raw: AndroidRawSample): ParsedAndroidSample | RejectedAndroidSample {
  const warnings: string[] = [];
  const cpu = parseCpuinfo(raw.cpuinfo, raw.packageName);
  const procDevice = deviceCpuPercentFromProc(raw.prevProcStat, raw.procStat);
  const procApp = appCpuPercentFromTicks(
    raw.prevAppTicks ?? null,
    parseAppCpuTicks(raw.appStat ?? ''),
    raw.appElapsedMs ?? null,
    raw.clkTck ?? null
  );
  const appCpuPercent = procApp ?? cpu.appCpuPercent;
  const deviceCpuPercent = procDevice ?? cpu.deviceCpuPercent;
  const memory = parseMeminfo(raw.meminfo, raw.procMeminfo);
  const gfx = parseGfxinfo(raw.gfxinfo, raw.intervalMs, raw.refreshHz ?? 60);
  const battery = parseBattery(raw.battery);
  const thermal = parseThermal(raw.thermal, battery.tempC);
  const screen = parseResumedScreen(raw.activity, raw.packageName);
  const network = parseNetwork(raw.wifi, raw.telephony);
  warnings.push(
    ...cpu.warnings.filter((warning) => {
      if (procApp != null && warning.includes('had no rows')) return false;
      if (procDevice != null && warning.includes('no TOTAL row')) return false;
      return true;
    }),
    ...memory.warnings,
    ...gfx.warnings,
    ...battery.warnings,
    ...screen.warnings,
    ...network.warnings
  );
  if (procApp == null && cpu.appCpuPercent == null && raw.appStat != null && raw.prevAppTicks == null) {
    warnings.push('App CPU is read from /proc and needs one more sample before it can show a rate');
  }

  if (thermal.estimated) {
    warnings.push('Thermal status was estimated from battery temperature because thermalservice did not report a status code');
  }

  let uploadKb: number | null = null;
  let downloadKb: number | null = null;
  if (
    raw.netRxBytes !== null &&
    raw.netTxBytes !== null &&
    raw.prevNetRxBytes !== null &&
    raw.prevNetTxBytes !== null &&
    (raw.appElapsedMs != null && raw.appElapsedMs >= 50 ? raw.appElapsedMs : raw.intervalMs) > 0
  ) {
    const seconds = (raw.appElapsedMs != null && raw.appElapsedMs >= 50 ? raw.appElapsedMs : raw.intervalMs) / 1000;
    downloadKb = round(Math.max(0, raw.netRxBytes - raw.prevNetRxBytes) / 1024 / seconds, 2);
    uploadKb = round(Math.max(0, raw.netTxBytes - raw.prevNetTxBytes) / 1024 / seconds, 2);
  } else {
    warnings.push('Per-app network byte counters were not available for this sample');
  }

  const perCore = perCorePercent(raw.prevProcStat, raw.procStat);
  if (!perCore) warnings.push('Per-core CPU needs two /proc/stat samples; this sample has no delta');

  const hasReading =
    appCpuPercent != null ||
    deviceCpuPercent != null ||
    memory.appPssMb != null ||
    memory.deviceUsedMb != null ||
    battery.level != null;
  if (!hasReading) {
    return { ok: false, warnings };
  }

  const graphics = parseGraphicsCounters(raw.gfxinfo);
  const threadSamples = parseCpuThreads(raw.cpuinfo, raw.packageName, raw.intervalMs);
  const memoryByComponent = parseMemoryComponents(raw.meminfo);
  const frameHistogram = parseFrameTimeHistogram(raw.gfxinfo);
  const hotThreads = [...threadSamples].sort((left, right) => right.cpuPercent - left.cpuPercent).slice(0, 6).map((thread) => ({
    name: thread.name === 'process' ? 'App process' : thread.name,
    cpuPercent: thread.cpuPercent,
  }));
  const energyScore =
    appCpuPercent == null || battery.tempC == null
      ? null
      : round(
          appCpuPercent * 1.1 + ((uploadKb ?? 0) + (downloadKb ?? 0)) * 0.04 + Math.max(0, battery.tempC - 30) * 3,
          1
        );
  warnings.push('energyScore is estimated from CPU, radio bytes, and temperature. Android did not attribute coulomb drain to the app.');

  return {
    ok: true,
    warnings,
    pid: raw.pid,
    screen: screen.screen,
    threadSamples,
    memoryByComponent,
    point: {
      appCpuPercent,
      deviceCpuPercent,
      threads: raw.threadCount,
      perCoreCpuPercent: perCore,
      appMemoryMb: memory.appPssMb,
      deviceMemoryMb: memory.deviceUsedMb,
      residentMemoryMb: memory.appRssMb,
      privateMemoryMb: memory.privateDirtyMb,
      dalvikMemoryMb: memory.javaMb,
      nativeMemoryMb: memory.nativeMb,
      heapUsedMb: memory.heapUsedMb ?? memory.javaMb,
      heapAllocatedMb: memory.heapAllocatedMb ?? memory.javaMb,
      gcCount: memory.gcCount,
      gcPauseMs: memory.gcPauseMs,
      fps: gfx.fps,
      renderJanks: gfx.renderJanks,
      layoutMeasureMs: gfx.layoutMeasureMs,
      drawTimeMs: gfx.drawTimeMs,
      inputEventsMs: gfx.inputEventsMs,
      animationsMs: gfx.animationsMs,
      ...gfx.histogram,
      framesRendered: gfx.framesRendered,
      jankFrames: gfx.jankFrames.length > 0 ? gfx.jankFrames : undefined,
      hotThreads: hotThreads.length > 0 ? hotThreads : undefined,
      memoryParts: memoryByComponent.length > 0 ? memoryByComponent.map((part) => ({ component: part.component, mb: part.allocatedMb })) : undefined,
      frameHistogram: frameHistogram.length > 0 ? frameHistogram : undefined,
      gpuFrameMs: graphics.frameTimeMs,
      viewCount: memory.viewCount,
      activityCount: memory.activityCount,
      refreshHz: raw.refreshHz ?? null,
      networkUploadKb: uploadKb,
      networkDownloadKb: downloadKb,
      energyScore,
      batteryPercent: battery.level,
      batteryTempC: battery.tempC,
      thermalState: thermal.state,
      chargingState: battery.chargingState,
      networkType: network.networkType,
      radioTechnology: network.radioTechnology,
      networkSpeedMbps: network.networkSpeedMbps,
      batteryCurrentMa: battery.currentMa,
      batteryVoltageMv: battery.voltageMv,
      signalDbm: parseSignalDbm(raw.wifi, raw.telephony, network.networkType),
      cpuFreqMhz: parseCpuFreqMhz(raw.cpuFreq ?? ''),
      gpuPercent: graphics.gpuPercent,
      devicePowerMw: batteryPowerMw(battery.currentMa, battery.voltageMv),
      hotCorePercent: perCore && perCore.length > 0 ? Math.max(...perCore) : null,
      activeScreen: screen.screen,
    },
    components: componentReadingsForSample({
      thermal: raw.thermal,
      sensors: raw.sensors ?? '',
      gfxinfo: raw.gfxinfo,
      radio: network,
    }),
  };
}

export function splitMarkedSections(blob: string): Record<string, string> {
  const out: Record<string, string> = {};
  const parts = blob.replace(/\r/g, '').split(/\n---([A-Z0-9_]+)---\n/);
  for (let index = 1; index < parts.length; index += 2) {
    out[parts[index]] = parts[index + 1] ?? '';
  }
  return out;
}
