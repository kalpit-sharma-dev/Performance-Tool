import type { CrashRecord, MetricPoint, ScreenPerfRecord, StorageSummary } from '../types';

export interface DeviceLogEvent {
  kind: 'anr' | 'crash' | 'startup';
  title: string;
  stack: string;
  threadName: string;
  startupMs: number | null;
  screen: string | null;
  dedupeKey: string;
}

export interface FrameHistogram {
  frameP50Ms: number | null;
  frameP90Ms: number | null;
  frameP95Ms: number | null;
  frameP99Ms: number | null;
  missedVsync: number | null;
  slowUiThread: number | null;
  slowBitmapUploads: number | null;
  slowDrawCommands: number | null;
  highInputLatency: number | null;
  deadlineMissed: number | null;
}

export interface MeminfoObjects {
  viewCount: number | null;
  activityCount: number | null;
}

export interface ProcIoSnapshot {
  readBytes: number | null;
  writeBytes: number | null;
  readOps: number | null;
  writeOps: number | null;
}

export function parseAndroidDuration(token: string): number | null {
  const cleaned = token.trim().replace(/^\+/, '');
  if (!/ms|s|m/.test(cleaned)) return null;
  const match = cleaned.match(/^(?:(\d+)m)?(?:(\d+)s)?(?:(\d+)ms)?$/);
  if (!match || match[0] === '') return null;
  const minutes = Number(match[1] ?? 0);
  const seconds = Number(match[2] ?? 0);
  const millis = Number(match[3] ?? 0);
  if (![minutes, seconds, millis].every((value) => Number.isFinite(value))) return null;
  return minutes * 60000 + seconds * 1000 + millis;
}

export function parseFrameHistogram(gfxinfo: string): FrameHistogram {
  const percentile = (rank: string): number | null => {
    const match = gfxinfo.match(new RegExp(`${rank}(?:th)? percentile:\\s*([\\d.]+)\\s*ms`, 'i'));
    return match ? Number(match[1]) : null;
  };
  const count = (label: string): number | null => {
    const match = gfxinfo.match(new RegExp(`${label}:\\s*(\\d+)`, 'i'));
    return match ? Number(match[1]) : null;
  };
  return {
    frameP50Ms: percentile('50'),
    frameP90Ms: percentile('90'),
    frameP95Ms: percentile('95'),
    frameP99Ms: percentile('99'),
    missedVsync: count('Number Missed Vsync'),
    slowUiThread: count('Number Slow UI thread'),
    slowBitmapUploads: count('Number Slow bitmap uploads'),
    slowDrawCommands: count('Number Slow issue draw commands'),
    highInputLatency: count('Number High input latency'),
    deadlineMissed: count('Number Frame deadline missed'),
  };
}

/** gfxinfo `HISTOGRAM: 5ms=10 16ms=2` buckets that actually occurred. */
export function parseFrameTimeHistogram(text: string): Array<{ ms: number; count: number }> {
  const match = text.match(/HISTOGRAM:\s*([^\n]+)/i);
  if (!match) return [];
  const buckets: Array<{ ms: number; count: number }> = [];
  for (const part of match[1].matchAll(/(\d+)ms=(\d+)/gi)) {
    const count = Number(part[2]);
    if (count > 0) buckets.push({ ms: Number(part[1]), count });
  }
  return buckets.slice(0, 40);
}

export interface FrameLogLine {
  pid: number;
  level: 'INFO' | 'WARN' | 'ERROR' | 'FATAL';
  tag: string;
  message: string;
}

/** Choreographer, Davey, HWUI, and StrictMode lines that name why a frame was late. */
export function parseFrameLogs(text: string, pid: number | null): FrameLogLine[] {
  const lines: FrameLogLine[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    const match = raw.match(/^\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\.\d+\s+(\d+)\s+\d+\s+([VDIWEF])\s+([^:]+):\s*(.*)$/);
    if (!match) continue;
    const linePid = Number(match[1]);
    const tag = match[3].trim();
    const message = match[4].trim();
    const aboutFrames = /^(Choreographer|OpenGLRenderer|HWUI|StrictMode)$/.test(tag) || /Skipped\s+\d+\s+frames|Davey!/i.test(message);
    if (!aboutFrames || !message) continue;
    if (pid != null && pid > 0 && linePid !== pid) continue;
    const key = `${tag}:${message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const token = match[2];
    const level = token === 'F' ? 'FATAL' : token === 'E' ? 'ERROR' : token === 'W' ? 'WARN' : 'INFO';
    lines.push({ pid: linePid, level, tag, message });
  }
  return lines;
}

export function describeJankSample(point: {
  missedVsync?: number | null;
  highInputLatency?: number | null;
  slowUiThread?: number | null;
  slowBitmapUploads?: number | null;
  slowDrawCommands?: number | null;
  deadlineMissed?: number | null;
  gcPauseMs?: number | null;
}): string[] {
  const notes: string[] = [];
  const add = (count: number | null | undefined, text: string) => {
    if (count != null && count > 0) notes.push(`${text}: ${count}.`);
  };
  add(point.missedVsync, 'Missed Vsync. The UI thread was still busy when the next frame was due');
  add(point.highInputLatency, 'High input latency. Touch events waited before this frame handled them');
  add(point.slowUiThread, 'Slow UI thread. Main-thread work ran past the frame budget');
  add(point.slowBitmapUploads, 'Slow bitmap uploads. Decoding or uploading a bitmap blocked the frame');
  add(point.slowDrawCommands, 'Slow draw commands. Sending the display list to the GPU ran long');
  add(point.deadlineMissed, 'Frame deadline missed');
  if (point.gcPauseMs != null && point.gcPauseMs > 0) notes.push(`GC paused the process for ${point.gcPauseMs.toFixed(1)} ms in this sample.`);
  return notes;
}

export function parseMeminfoObjects(meminfo: string): MeminfoObjects {
  const views = meminfo.match(/^\s*Views:\s+(\d+)/m);
  const activities = meminfo.match(/^\s*Activities:\s+(\d+)/m);
  return {
    viewCount: views ? Number(views[1]) : null,
    activityCount: activities ? Number(activities[1]) : null,
  };
}

export function parseRefreshHz(display: string): number | null {
  const match = display.match(/(?:fps|refreshRate|renderFrameRate)\s*[=:]\s*([\d.]+)/i);
  if (!match) return null;
  const hz = Number(match[1]);
  return Number.isFinite(hz) && hz > 0 ? hz : null;
}

/** ART `paused 1.2ms` or `paused 412us,123us` on a GC line. Total GC time is not the pause. */
export function parseArtGc(text: string): { count: number; pauseMs: number } | null {
  let count = 0;
  let pauseMs = 0;
  const tokenMs = (token: string): number | null => {
    const match = token.trim().match(/^([\d.]+)\s*(us|ms|s)?$/i);
    if (!match) return null;
    const value = Number(match[1]);
    if (!Number.isFinite(value) || value < 0) return null;
    const unit = (match[2] ?? 'ms').toLowerCase();
    if (unit === 'us') return value / 1000;
    if (unit === 's') return value * 1000;
    return value;
  };
  for (const line of text.split(/\n/)) {
    if (!/\bGC\b/.test(line) || !/paused/i.test(line)) continue;
    const chunk = line.match(/paused\s+(.+?)(?:\s+total\b|$)/i)?.[1];
    if (!chunk) continue;
    let linePause = 0;
    let any = false;
    for (const part of chunk.split(',')) {
      const ms = tokenMs(part);
      if (ms == null) continue;
      any = true;
      linePause += ms;
    }
    if (!any) continue;
    count += 1;
    pauseMs += linePause;
  }
  if (count === 0) return null;
  return { count, pauseMs: Math.round(pauseMs * 100) / 100 };
}

export function parseProcIo(text: string): ProcIoSnapshot {
  const read = (label: string): number | null => {
    const match = text.match(new RegExp(`^${label}:\\s+(\\d+)`, 'm'));
    return match ? Number(match[1]) : null;
  };
  return {
    readBytes: read('read_bytes'),
    writeBytes: read('write_bytes'),
    readOps: read('syscr'),
    writeOps: read('syscw'),
  };
}

export function parseBatteryMah(text: string): number | null {
  const uid = text.match(/Uid\s+\S+:\s+([\d.]+)/i);
  if (uid && Number.isFinite(Number(uid[1]))) return Number(uid[1]);
  const computed = text.match(/Computed drain:\s+([\d.]+)/i);
  if (computed && Number.isFinite(Number(computed[1]))) return Number(computed[1]);
  return null;
}

function messageOf(line: string): string {
  const tagged = line.match(/\s[VDIWEF]\s+[^:]+:\s*(.*)$/);
  return (tagged?.[1] ?? line).trim();
}

export function parseDeviceEvents(logText: string, packageName: string): DeviceLogEvent[] {
  const events: DeviceLogEvent[] = [];
  const lines = logText.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const message = messageOf(lines[index]);
    const anr = message.match(new RegExp(`ANR in ${packageName.replace(/\./g, '\\.')}(?:\\s*\\(([^)]+)\\))?`, 'i'));
    if (anr) {
      const stack: string[] = [message];
      for (let cursor = index + 1; cursor < Math.min(lines.length, index + 12); cursor += 1) {
        const next = messageOf(lines[cursor]);
        if (!next || /^(ANR in |FATAL EXCEPTION|Displayed )/.test(next)) break;
        if (/Reason:|Input dispatching|executing service|Broadcast of|^\s*at /.test(next) || next.startsWith('at ')) stack.push(next);
        else if (stack.length > 1) break;
      }
      const screen = anr[1]?.split('/').pop()?.replace(/^\./, '') ?? null;
      events.push({
        kind: 'anr',
        title: `ANR in ${packageName}`,
        stack: stack.join('\n'),
        threadName: 'main',
        startupMs: null,
        screen,
        dedupeKey: `anr:${message}`,
      });
      continue;
    }

    if (/FATAL EXCEPTION/.test(message)) {
      const processLine = lines.slice(index, index + 6).map(messageOf).find((row) => row.startsWith('Process:'));
      if (processLine && !processLine.includes(packageName)) continue;
      const stack = [message];
      let threadName = message.match(/FATAL EXCEPTION:\s+(\S+)/)?.[1] ?? 'unknown';
      for (let cursor = index + 1; cursor < Math.min(lines.length, index + 16); cursor += 1) {
        const next = messageOf(lines[cursor]);
        if (!next) break;
        if (/^Process:/.test(next) || /^java\.|^android\.|^kotlin\.|^\s*at |^at /.test(next) || /^Caused by:/.test(next)) stack.push(next);
        else if (stack.length > 2) break;
      }
      const title = stack.find((row) => /Exception|Error:/.test(row) && !row.startsWith('FATAL')) ?? 'Fatal exception';
      events.push({
        kind: 'crash',
        title: title.slice(0, 180),
        stack: stack.join('\n'),
        threadName,
        startupMs: null,
        screen: null,
        dedupeKey: `crash:${title}`,
      });
      continue;
    }

    const displayed = message.match(
      new RegExp(`Displayed ${packageName.replace(/\./g, '\\.')}/(.+?):\\s+\\+([0-9hms.]+)(?:\\s+\\(total \\+([0-9hms.]+)\\))?`)
    );
    if (displayed) {
      const startupMs = parseAndroidDuration(displayed[3] ?? displayed[2]);
      const screen = displayed[1].replace(/^\./, '').split('.').pop() ?? displayed[1];
      events.push({
        kind: 'startup',
        title: `Displayed ${screen}`,
        stack: message,
        threadName: 'main',
        startupMs,
        screen,
        dedupeKey: `startup:${message}`,
      });
    }
  }
  return events;
}

export function screensFromMetrics(metrics: MetricPoint[]): ScreenPerfRecord[] {
  const groups = new Map<string, MetricPoint[]>();
  for (const point of metrics) {
    const name = point.activeScreen || 'Unknown';
    const rows = groups.get(name) ?? [];
    rows.push(point);
    groups.set(name, rows);
  }
  return [...groups.entries()].map(([screenName, points]) => {
    const avg = (values: number[]) => (values.length ? Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(2)) : null);
    const loads = points.map((point) => point.screenLoadMs).filter((value): value is number => value != null);
    const sortedLoads = [...loads].sort((a, b) => a - b);
    const p95LoadMs = sortedLoads.length ? sortedLoads[Math.min(sortedLoads.length - 1, Math.ceil(sortedLoads.length * 0.95) - 1)] : null;
    const fps = points.map((point) => point.fps).filter((value): value is number => value != null);
    const janks = points.map((point) => point.renderJanks).filter((value): value is number => value != null);
    const layouts = points.map((point) => point.layoutMeasureMs).filter((value): value is number => value != null);
    const draws = points.map((point) => point.drawTimeMs).filter((value): value is number => value != null);
    return {
      screenName,
      avgLoadMs: avg(loads),
      p95LoadMs,
      avgFps: avg(fps),
      jankCount: janks.length ? janks.reduce((sum, value) => sum + value, 0) : null,
      navCount: 1,
      layoutAvgMs: avg(layouts),
      drawAvgMs: avg(draws),
    };
  });
}

export function crashFromEvent(
  event: DeviceLogEvent,
  offsetMs: number,
  session: { sessionId: string; application: { version: string }; device: { model: string }; metrics: MetricPoint[] }
): CrashRecord {
  const latest = session.metrics.at(-1);
  return {
    id: `CR_${offsetMs}_${session.sessionId.slice(-4)}_${event.kind}`,
    timestamp: new Date().toISOString(),
    offsetMs,
    type: event.kind === 'anr' ? 'ANR' : event.title.toLowerCase().includes('native') ? 'NativeCrash' : 'Exception',
    title: event.title,
    stackTrace: event.stack,
    threadName: event.threadName,
    lastScreen: event.screen ?? latest?.activeScreen ?? 'Unknown',
    cpuAtCrash: latest?.appCpuPercent ?? null,
    ramAtCrashMb: latest?.appMemoryMb ?? null,
    networkState: latest?.networkType ?? 'Offline',
    appVersion: session.application.version,
    deviceModel: session.device.model,
    occurrences: 1,
    symbolicated: false,
    breadcrumbs: session.metrics.slice(-3).map((point) => `${point.activeScreen} @ ${point.offsetMs}ms`),
  };
}

export function ioRateKbPerSec(previous: number | null, current: number | null, intervalMs: number): number | null {
  if (previous == null || current == null || intervalMs <= 0 || current < previous) return null;
  return Number((((current - previous) / 1024) * (1000 / intervalMs)).toFixed(2));
}

export function storageFromIo(
  previous: ProcIoSnapshot | null,
  current: ProcIoSnapshot,
  existing: StorageSummary | undefined
): StorageSummary | null {
  if (current.readBytes == null && current.writeBytes == null) return existing ?? null;
  const delta = (now: number | null, before: number | null) =>
    now == null || before == null ? 0 : Math.max(0, now - before);
  const readBytes = delta(current.readBytes, previous?.readBytes ?? null);
  const writeBytes = delta(current.writeBytes, previous?.writeBytes ?? null);
  const readOps = delta(current.readOps, previous?.readOps ?? null);
  const writeOps = delta(current.writeOps, previous?.writeOps ?? null);
  return {
    databaseSizeMb: existing?.databaseSizeMb ?? null,
    appStorageUsedMb: existing?.appStorageUsedMb ?? null,
    appStorageGrowthMb: existing?.appStorageGrowthMb ?? null,
    cacheHitRatioPct: existing?.cacheHitRatioPct ?? null,
    fileReadMb: Number((((existing?.fileReadMb ?? 0) * 1024 * 1024 + readBytes) / 1024 / 1024).toFixed(3)),
    fileWriteMb: Number((((existing?.fileWriteMb ?? 0) * 1024 * 1024 + writeBytes) / 1024 / 1024).toFixed(3)),
    readOpsCount: (existing?.readOpsCount ?? 0) + readOps,
    writeOpsCount: (existing?.writeOpsCount ?? 0) + writeOps,
    lowStorageWarning: existing?.lowStorageWarning ?? false,
    excessiveDiskWritesWarning: writeBytes > 20 * 1024 * 1024,
  };
}
