import { sanitizeEndpoint } from './httpCalls';

export interface IosProcessSample {
  name: string;
  execName: string;
  pid: number | null;
  cpuPercent: number | null;
  memoryMb: number | null;
  residentMb: number | null;
  virtualMb: number | null;
  anonMb: number | null;
  compressedMb: number | null;
  privateMb: number | null;
  sharedMb: number | null;
  purgeableMb: number | null;
  wiredMb: number | null;
  threads: number | null;
  diskReadBytes: number | null;
  diskWriteBytes: number | null;
  powerScore: number | null;
}

export interface IosSystemSample {
  deviceCpuPercent: number | null;
  deviceMemoryMb: number | null;
  /** Per-core load, 0–100, from sysmon PerCPUUsage. Null when that array was absent. */
  perCoreCpuPercent: number[] | null;
  cpuCount: number | null;
}

export interface IosBatteryReading {
  percent: number | null;
  tempC: number | null;
  chargingState: 'charging' | 'discharging' | 'full' | null;
  currentMa: number | null;
  voltageMv: number | null;
}

export interface IosUrlLoad {
  endpoint: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS' | 'UNKNOWN';
  durationMs: number;
  status: number | null;
}

function finite(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function jsonValues(text: string): unknown[] {
  const values: unknown[] = [];
  const trimmed = text.trim();
  if (!trimmed) return values;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      return Array.isArray(parsed) ? parsed : [parsed];
    } catch {
      // Fall through when the tool mixed logs with JSON.
    }
  }
  const arrayStart = trimmed.indexOf('[');
  const arrayEnd = trimmed.lastIndexOf(']');
  if (arrayStart >= 0 && arrayEnd > arrayStart) {
    try {
      const parsed = JSON.parse(trimmed.slice(arrayStart, arrayEnd + 1)) as unknown;
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // Fall through to line parsing when the tool mixed logs with JSON.
    }
  }
  for (const line of trimmed.split(/\r?\n/)) {
    const start = line.indexOf('{');
    const end = line.lastIndexOf('}');
    if (start < 0 || end <= start) continue;
    try {
      values.push(JSON.parse(line.slice(start, end + 1)));
    } catch {
      // Ignore diagnostic lines.
    }
  }
  if (values.length === 0 && trimmed.startsWith('{')) {
    try {
      values.push(JSON.parse(trimmed));
    } catch {
      // Not JSON.
    }
  }
  return values;
}

function bytesToMb(value: number | null): number | null {
  if (value == null || value < 0) return null;
  if (value === 0) return 0;
  if (value < 1024) return null;
  return Number((value / (1024 * 1024)).toFixed(2));
}

function processFromRecord(record: Record<string, unknown>): IosProcessSample | null {
  const cpu = finite(record.cpuUsage);
  const footprint = finite(record.physFootprint);
  const resident = finite(record.memResidentSize);
  if (cpu == null && footprint == null && resident == null) return null;
  const name = String(record.name ?? record.comm ?? '');
  return {
    name,
    execName: String(record.execName ?? ''),
    pid: finite(record.pid),
    cpuPercent: cpu,
    memoryMb: bytesToMb(footprint) ?? bytesToMb(resident),
    residentMb: bytesToMb(resident),
    virtualMb: bytesToMb(finite(record.memVirtualSize)),
    anonMb: bytesToMb(finite(record.memAnon)),
    compressedMb: bytesToMb(finite(record.memCompressed)),
    privateMb: bytesToMb(finite(record.memRPrvt)),
    sharedMb: bytesToMb(finite(record.memRShrd)),
    purgeableMb: bytesToMb(finite(record.memPurgeable)),
    wiredMb: bytesToMb(finite(record.wiredSize)),
    threads: finite(record.threadCount),
    diskReadBytes: finite(record.diskBytesRead),
    diskWriteBytes: finite(record.diskBytesWritten),
    powerScore: finite(record.powerScore),
  };
}

export function parseSysmonProcesses(text: string): IosProcessSample[] {
  const processes: IosProcessSample[] = [];
  for (const value of jsonValues(text)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item && typeof item === 'object') {
          const parsed = processFromRecord(item as Record<string, unknown>);
          if (parsed) processes.push(parsed);
        }
      }
      continue;
    }
    if (value && typeof value === 'object') {
      const parsed = processFromRecord(value as Record<string, unknown>);
      if (parsed) processes.push(parsed);
    }
  }
  return processes;
}

export function matchAppProcess(processes: IosProcessSample[], identifiers: string[]): IosProcessSample | null {
  const keys = identifiers.map((value) => value.trim().toLowerCase()).filter((value) => value && value !== 'unknown.ios.app');
  if (keys.length === 0) return null;
  const ranked = processes
    .map((process) => {
      const name = process.name.toLowerCase();
      const exec = process.execName.toLowerCase();
      let score = 0;
      for (const key of keys) {
        const leaf = key.includes('.') ? (key.split('.').pop() ?? key) : key;
        if (exec.includes(key)) score += 5;
        if (name === key || name === leaf) score += 3;
        if (exec.endsWith(`/${leaf}`) || exec.includes(`/${leaf}.app/`)) score += 2;
      }
      return { process, score };
    })
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score || (b.process.memoryMb ?? 0) - (a.process.memoryMb ?? 0));
  return ranked[0]?.process ?? null;
}

function clampCorePercent(value: number | null): number | null {
  if (value == null || value < 0) return null;
  return Number(Math.min(100, value).toFixed(1));
}

/** sysmon PerCPUUsage rows. A load of -1 is the tool's empty sentinel and is dropped. */
export function parsePerCpuUsage(value: unknown): number[] | null {
  if (!Array.isArray(value)) return null;
  const loads: number[] = [];
  for (const item of value) {
    if (typeof item === 'number') {
      const load = clampCorePercent(item);
      if (load != null) loads.push(load);
      continue;
    }
    if (item && typeof item === 'object') {
      const load = clampCorePercent(finite((item as Record<string, unknown>).CPU_TotalLoad));
      if (load != null) loads.push(load);
    }
  }
  return loads.length > 0 ? loads : null;
}

export function parseSysmonSystem(text: string): IosSystemSample {
  const record: Record<string, unknown> = {};
  for (const value of jsonValues(text)) {
    if (value && typeof value === 'object' && !Array.isArray(value)) Object.assign(record, value);
  }
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z0-9_.]+)\s*[:=]\s*(-?\d+(?:\.\d+)?)\s*$/);
    if (match) record[match[1]] = Number(match[2]);
  }
  const perCoreCpuPercent = parsePerCpuUsage(record.PerCPUUsage ?? record.perCPUUsage);
  const enabled = finite(record.EnabledCPUs) ?? finite(record.CPUCount);
  const systemUsage = record.SystemCPUUsage ?? record.systemCPUUsage;
  let cpu: number | null = null;
  if (systemUsage && typeof systemUsage === 'object' && !Array.isArray(systemUsage)) {
    const total = finite((systemUsage as Record<string, unknown>).CPU_TotalLoad);
    if (total != null && total >= 0 && enabled != null && enabled > 0) {
      cpu = Number(Math.min(100, total / enabled).toFixed(1));
    }
  }
  if (cpu == null) {
    const direct = finite(record.systemCPUUsage) ?? finite(record.CPUUsage) ?? finite(record.cpuUsage);
    cpu = direct != null && direct >= 0 && direct <= 100 ? direct : null;
  }
  if (cpu == null && perCoreCpuPercent) {
    cpu = Number((perCoreCpuPercent.reduce((sum, load) => sum + load, 0) / perCoreCpuPercent.length).toFixed(1));
  }
  const memoryBytes = [record.physMemUsed, record.memoryUsedBytes, record.usedMemoryBytes]
    .map(finite)
    .find((value) => value != null && value >= 100_000_000) ?? null;
  return {
    deviceCpuPercent: cpu,
    deviceMemoryMb: memoryBytes == null ? null : Number((memoryBytes / (1024 * 1024)).toFixed(1)),
    perCoreCpuPercent,
    cpuCount: enabled != null && enabled > 0 ? enabled : perCoreCpuPercent?.length ?? null,
  };
}

export function parseFpsText(text: string): number | null {
  let fps: number | null = null;
  for (const value of jsonValues(text)) {
    if (typeof value === 'number' && Number.isFinite(value)) fps = value;
    else if (value && typeof value === 'object' && !Array.isArray(value)) {
      const record = value as Record<string, unknown>;
      const next = finite(record.fps) ?? finite(record.FPS) ?? finite(record.frameRate);
      if (next != null) fps = next;
    }
  }
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*\d+(?:\.\d+)?\s*$/.test(line)) fps = Number(line.trim());
  }
  return fps;
}

export function parseBatteryDomain(battery: Record<string, string>): IosBatteryReading {
  const percent = finite(battery.BatteryCurrentCapacity);
  const rawTemp = finite(battery.Temperature) ?? finite(battery.BatteryTemperature);
  let tempC: number | null = null;
  if (rawTemp != null && rawTemp >= 150 && rawTemp <= 8000) tempC = Number((rawTemp / 100).toFixed(1));
  else if (rawTemp != null && rawTemp >= 5 && rawTemp <= 80) tempC = rawTemp;
  const fully = /^(true|yes|1)$/i.test(battery.FullyCharged ?? '');
  const charging = /^(true|yes|1)$/i.test(battery.BatteryIsCharging ?? '');
  const discharging = /^(false|no|0)$/i.test(battery.BatteryIsCharging ?? '');
  const currentMa = finite(battery.InstantAmperage);
  const voltage = finite(battery.Voltage);
  return {
    percent: percent != null && percent >= 0 && percent <= 100 ? percent : null,
    tempC,
    chargingState: fully ? 'full' : charging ? 'charging' : discharging ? 'discharging' : null,
    currentMa: currentMa != null && Math.abs(currentMa) < 10000 ? Math.round(currentMa) : null,
    voltageMv: voltage != null && voltage > 0 && voltage < 20000 ? Math.round(voltage) : null,
  };
}

export function parseNetworkCounters(text: string): { rxBytes: number | null; txBytes: number | null } {
  let rxBytes: number | null = null;
  let txBytes: number | null = null;
  const absorb = (record: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(record)) {
      const amount = finite(value);
      if (amount == null || amount < 0) continue;
      const name = key.toLowerCase();
      if (/rx/.test(name) && /byte/.test(name)) rxBytes = amount;
      if (/tx/.test(name) && /byte/.test(name)) txBytes = amount;
    }
  };
  for (const value of jsonValues(text)) {
    if (value && typeof value === 'object' && !Array.isArray(value)) absorb(value as Record<string, unknown>);
  }
  return { rxBytes, txBytes };
}

export function bytesPerIntervalToKb(previous: number | null, current: number | null, intervalMs: number): number | null {
  if (previous == null || current == null || intervalMs <= 0 || current < previous) return null;
  return Number((((current - previous) / 1024) * (1000 / intervalMs)).toFixed(2));
}

export function parseInstalledApps(text: string): Array<{ packageName: string; versionName: string; appName: string }> {
  const apps: Array<{ packageName: string; versionName: string; appName: string }> = [];
  const seen = new Set<string>();
  const add = (packageName: string, versionName: string, appName: string) => {
    const id = packageName.trim();
    if (!/^[A-Za-z][\w.]*$/.test(id) || seen.has(id)) return;
    seen.add(id);
    apps.push({ packageName: id, versionName: versionName.trim(), appName: appName.trim() || id });
  };
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || /^(total|cfbundleidentifier)\b/i.test(trimmed)) continue;
    const csv = trimmed.split(',').map((part) => part.trim().replace(/^"|"$/g, ''));
    if (csv.length >= 2 && /^[A-Za-z][\w.]*$/.test(csv[0])) {
      add(csv[0], csv[1] && !/^[A-Za-z]/.test(csv[1]) ? csv[1] : csv[2] ?? '', csv.length >= 3 ? csv[csv.length - 1] : csv[1]);
      continue;
    }
    const dashed = trimmed.match(/^([A-Za-z][\w.]*)\s+-\s+(.+?)(?:\s+(\d[\w.]*))?\s*$/);
    if (dashed) add(dashed[1], dashed[3] ?? '', dashed[2]);
    const bundle = trimmed.match(/"CFBundleIdentifier"\s*=\s*"([^"]+)"/);
    if (bundle) add(bundle[1], '', '');
  }
  return apps;
}

const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);

export function parseIosUrlLoads(text: string): IosUrlLoad[] {
  const loads: IosUrlLoad[] = [];
  for (const line of text.split(/\r?\n/)) {
    const url = line.match(/https?:\/\/[^\s,)\]]+/)?.[0];
    const duration = line.match(/\b(?:duration|took|elapsed)[:=]?\s*([\d.]+)\s*(ms|s)\b/i);
    if (!url || !duration) continue;
    const unit = duration[2].toLowerCase();
    const durationMs = unit === 's' ? Number(duration[1]) * 1000 : Number(duration[1]);
    if (!Number.isFinite(durationMs) || durationMs < 0) continue;
    const methodToken = line.match(/\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/)?.[1] ?? 'UNKNOWN';
    const status = finite(line.match(/\bstatus[:=]\s*(\d{3})\b/i)?.[1]);
    loads.push({
      endpoint: sanitizeEndpoint(url),
      method: METHODS.has(methodToken) ? (methodToken as IosUrlLoad['method']) : 'UNKNOWN',
      durationMs,
      status,
    });
  }
  return loads;
}

export function parseIosCrashLines(text: string, bundleId: string): Array<{ title: string; stack: string }> {
  const crashes: Array<{ title: string; stack: string }> = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.includes(bundleId)) continue;
    if (!/Terminating app|fatal error|Fatal Exception|SIGABRT|SIGSEGV|SIGKILL|ReportCrash/i.test(line)) continue;
    crashes.push({ title: line.trim().slice(0, 180), stack: line.trim().slice(0, 500) });
  }
  return crashes.slice(0, 5);
}
