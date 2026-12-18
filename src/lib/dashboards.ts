import { coreBusyIdle } from './coreLoad';
import type { DeviceComponentReading, MetricPoint, SessionData } from './types';

export interface ChartSeries {
  label: string;
  color: string;
  values: Array<number | null | undefined>;
}

export interface DashboardPanel {
  title: string;
  note?: string;
  unit: string;
  series: ChartSeries[];
}

export type DashboardId = 'cpu' | 'memory' | 'render' | 'power' | 'network' | 'os';

export const DASHBOARD_ORDER: Array<{ id: DashboardId; label: string; summary: string }> = [
  { id: 'cpu', label: 'CPU', summary: 'App CPU, device CPU, busy and idle cores, frequency, and thread count.' },
  { id: 'memory', label: 'Memory', summary: 'App memory, heap, resident RAM, and device memory.' },
  { id: 'render', label: 'Render', summary: 'Frame rate, jank, frame time, layout, draw, and GPU.' },
  { id: 'power', label: 'Power', summary: 'Battery level, temperature, current, voltage, energy, and thermal zones.' },
  { id: 'network', label: 'Network', summary: 'Throughput, signal, API latency, and disk rate.' },
  { id: 'os', label: 'Operating system', summary: 'Device CPU, memory, frequency, thermals, sensors, and the OS fact sheet.' },
];

function series(metrics: MetricPoint[], label: string, color: string, read: (point: MetricPoint) => number | null | undefined): ChartSeries {
  return { label, color, values: metrics.map(read) };
}

function componentSeries(readings: DeviceComponentReading[], group: DeviceComponentReading['group'], limit: number): ChartSeries[] {
  const colors = ['#EA580C', '#DC2626', '#CA8A04', '#7C3AED', '#0284C7', '#16A34A'];
  const counts = new Map<string, number>();
  for (const row of readings) {
    if (row.group !== group || row.value == null) continue;
    counts.set(row.name, (counts.get(row.name) ?? 0) + 1);
  }
  const names = [...counts.entries()]
    .sort((left, right) => right[1] - left[1])
    .slice(0, limit)
    .map(([name]) => name);
  const offsets = [...new Set(readings.filter((row) => row.group === group).map((row) => row.offsetMs))].sort((left, right) => left - right);
  return names.map((name, index) => ({
    label: name,
    color: colors[index % colors.length],
    values: offsets.map((offset) => {
      for (let cursor = readings.length - 1; cursor >= 0; cursor -= 1) {
        const row = readings[cursor];
        if (row.group === group && row.name === name && row.offsetMs === offset) return row.value;
      }
      return null;
    }),
  }));
}

export function finiteSeriesValues(items: ChartSeries[]): number[] {
  return items.flatMap((item) => item.values.filter((value): value is number => value != null && Number.isFinite(value)));
}

export function buildDashboard(id: DashboardId, session: SessionData): DashboardPanel[] {
  const metrics = session.metrics;
  const readings = session.componentReadings ?? [];
  if (id === 'cpu') {
    return [
      {
        title: 'CPU',
        unit: '%',
        note: 'App CPU is one core at a time and can pass 100 when the app uses several cores. Device CPU is the whole phone, 0–100, from /proc/stat. On iPhone, device CPU is sysmon system CPU.',
        series: [series(metrics, 'App', '#2563EB', (point) => point.appCpuPercent), series(metrics, 'Device', '#0284C7', (point) => point.deviceCpuPercent)],
      },
      {
        title: 'CPU frequency',
        unit: 'MHz',
        note: 'Mean of the core frequencies sysfs reported. Empty when the phone blocks scaling_cur_freq, and uncollected on iPhone.',
        series: [series(metrics, 'Mean frequency', '#1D4ED8', (point) => point.cpuFreqMhz)],
      },
      {
        title: 'Threads',
        unit: 'threads',
        series: [series(metrics, 'Threads', '#3B82F6', (point) => point.threads)],
      },
      {
        title: 'Cores busy and idle',
        unit: 'cores',
        note: 'A core is busy when its measured utilization is at least 5%. Idle is every other measured core. Android reads /proc/stat. iPhone reads sysmon PerCPUUsage. Cores the tool did not report are left out.',
        series: [
          series(metrics, 'Busy', '#1D4ED8', (point) => coreBusyIdle(point.perCoreCpuPercent)?.busy ?? null),
          series(metrics, 'Idle', '#94A3B8', (point) => coreBusyIdle(point.perCoreCpuPercent)?.idle ?? null),
        ],
      },
    ];
  }
  if (id === 'memory') {
    return [
      {
        title: 'App memory',
        unit: 'MB',
        note: 'Android PSS, or iPhone physical footprint. Resident is Android RSS or iPhone resident RAM. Anonymous and compressed come from iPhone sysmon. Native heap on iPhone is anonymous memory.',
        series: [
          series(metrics, 'App memory', '#B45309', (point) => point.appMemoryMb),
          series(metrics, 'Resident', '#C2410C', (point) => point.residentMemoryMb),
          series(metrics, 'Anonymous', '#9A3412', (point) => point.anonMemoryMb),
          series(metrics, 'Compressed', '#7C2D12', (point) => point.compressedMemoryMb),
          series(metrics, 'Java heap', '#92400E', (point) => point.dalvikMemoryMb),
          series(metrics, 'Native heap', '#475569', (point) => point.nativeMemoryMb),
        ],
      },
      {
        title: 'Device memory',
        unit: 'MB',
        note: 'Memory in use on the device, from /proc/meminfo on Android or sysmon system memory on iPhone.',
        series: [series(metrics, 'Device', '#D97706', (point) => point.deviceMemoryMb)],
      },
      {
        title: 'Views and activities',
        unit: 'count',
        note: 'Counts from dumpsys meminfo. Empty on iPhone.',
        series: [series(metrics, 'Views', '#92400E', (point) => point.viewCount), series(metrics, 'Activities', '#44403C', (point) => point.activityCount)],
      },
    ];
  }
  if (id === 'render') {
    return [
      { title: 'Frame rate', unit: 'FPS', series: [series(metrics, 'FPS', '#7C3AED', (point) => point.fps)] },
      {
        title: 'Jank',
        unit: 'frames',
        note: 'Android counts Janky frames, or PROFILEDATA frames that missed the refresh deadline. iPhone counts frames below the display refresh.',
        series: [series(metrics, 'Janky frames', '#9333EA', (point) => point.renderJanks)],
      },
      {
        title: 'Frame time',
        unit: 'ms',
        series: [
          series(metrics, 'P50', '#6D28D9', (point) => point.frameP50Ms),
          series(metrics, 'P95', '#7C3AED', (point) => point.frameP95Ms),
          series(metrics, 'P99', '#C084FC', (point) => point.frameP99Ms),
        ],
      },
      {
        title: 'Layout and draw',
        unit: 'ms',
        series: [
          series(metrics, 'Layout', '#A855F7', (point) => point.layoutMeasureMs),
          series(metrics, 'Draw', '#5B21B6', (point) => point.drawTimeMs),
          series(metrics, 'Input', '#C084FC', (point) => point.inputEventsMs),
          series(metrics, 'Animation', '#4C1D95', (point) => point.animationsMs),
        ],
      },
      { title: 'GPU', unit: '%', series: [series(metrics, 'GPU', '#0F766E', (point) => point.gpuPercent)] },
    ];
  }
  if (id === 'power') {
    return [
      { title: 'Battery level', unit: '%', series: [series(metrics, 'Battery', '#16A34A', (point) => point.batteryPercent)] },
      { title: 'Battery temperature', unit: '°C', series: [series(metrics, 'Battery', '#EA580C', (point) => point.batteryTempC)] },
      {
        title: 'Battery current',
        unit: 'mA',
        note: 'Signed current. Negative means the battery is discharging.',
        series: [series(metrics, 'Current', '#15803D', (point) => point.batteryCurrentMa)],
      },
      { title: 'Battery voltage', unit: 'mV', series: [series(metrics, 'Voltage', '#166534', (point) => point.batteryVoltageMv)] },
      {
        title: 'Energy',
        unit: 'pts',
        note: 'Android estimates this from CPU, radio bytes, and temperature. iPhone stores powerScore when sysmon includes it.',
        series: [series(metrics, 'Energy', '#16A34A', (point) => point.energyScore)],
      },
      {
        title: 'Thermal zones',
        unit: '°C',
        note: 'Named temperatures from dumpsys thermalservice. iPhone does not expose these zones.',
        series: componentSeries(readings, 'thermal', 6),
      },
    ];
  }
  if (id === 'network') {
    return [
      {
        title: 'Network rate',
        unit: 'KB/s',
        series: [series(metrics, 'Download', '#DC2626', (point) => point.networkDownloadKb), series(metrics, 'Upload', '#F97316', (point) => point.networkUploadKb)],
      },
      {
        title: 'Signal',
        unit: 'dBm',
        note: 'Wi-Fi RSSI while Wi-Fi is the active radio. Cellular RSRP or RSSI otherwise. iPhone syslog names the generation, not dBm.',
        series: [series(metrics, 'Signal', '#BE123C', (point) => point.signalDbm)],
      },
      {
        title: 'Link speed',
        unit: 'Mbps',
        series: [series(metrics, 'Link speed', '#9F1239', (point) => point.networkSpeedMbps)],
      },
      {
        title: 'API latency',
        unit: 'ms',
        note: 'Each point is one completed call, in capture order.',
        series: [
          { label: 'Duration', color: '#DC2626', values: session.apis.map((call) => call.durationMs) },
          { label: 'TTFB', color: '#F97316', values: session.apis.map((call) => call.ttfbMs) },
        ],
      },
      {
        title: 'Disk',
        unit: 'KB/s',
        note: 'Byte deltas from /proc/<pid>/io on Android, or sysmon disk bytes on iPhone.',
        series: [series(metrics, 'Read', '#B45309', (point) => point.diskReadKb), series(metrics, 'Write', '#78350F', (point) => point.diskWriteKb)],
      },
    ];
  }
  return [
    {
      title: 'Device CPU',
      unit: '%',
      series: [series(metrics, 'Device', '#0284C7', (point) => point.deviceCpuPercent)],
    },
    {
      title: 'Device memory',
      unit: 'MB',
      series: [series(metrics, 'In use', '#D97706', (point) => point.deviceMemoryMb)],
    },
    {
      title: 'CPU frequency',
      unit: 'MHz',
      series: [series(metrics, 'Mean frequency', '#1D4ED8', (point) => point.cpuFreqMhz)],
    },
    {
      title: 'Thermal zones',
      unit: '°C',
      series: componentSeries(readings, 'thermal', 6),
    },
    {
      title: 'Active sensors',
      unit: 'Hz',
      note: 'Sampling rate the app requested. GPS, camera, and biometric durations stay empty unless the app posts them.',
      series: componentSeries(readings, 'sensor', 6),
    },
    {
      title: 'Disk',
      unit: 'KB/s',
      series: [series(metrics, 'Read', '#B45309', (point) => point.diskReadKb), series(metrics, 'Write', '#78350F', (point) => point.diskWriteKb)],
    },
  ];
}

export function osFactRows(session: SessionData): Array<{ label: string; value: string }> {
  const device = session.device;
  const latest = session.metrics.at(-1);
  const text = (value: string | number | null | undefined, suffix = '') => {
    if (value == null || value === '' || value === 0) return 'N/A';
    return `${value}${suffix}`;
  };
  const uptime = device.uptimeSeconds
    ? `${Math.floor(device.uptimeSeconds / 3600)}h ${Math.floor((device.uptimeSeconds % 3600) / 60)}m`
    : 'N/A';
  return [
    { label: 'Operating system', value: `${device.osName} ${device.osVersion}`.trim() },
    { label: 'API level', value: text(device.apiLevel) },
    { label: 'Kernel', value: text(device.kernelVersion) },
    { label: 'Build', value: text(device.buildNumber) },
    { label: 'Security patch', value: text(device.securityPatch) },
    { label: 'Hardware', value: text(device.hardwareModel) },
    { label: 'Manufacturer', value: text(device.manufacturer) },
    { label: 'Model', value: text(device.model) },
    { label: 'CPU', value: device.cpuCores ? `${device.cpuArchitecture} · ${device.cpuCores} cores` : text(device.cpuArchitecture) },
    { label: 'Max frequency', value: device.maxFreqGhz ? `${device.maxFreqGhz} GHz` : 'N/A' },
    { label: 'RAM', value: device.totalRamMb ? `${device.availableRamMb || 'N/A'} MB free / ${device.totalRamMb} MB` : 'N/A' },
    { label: 'Storage', value: device.totalStorageGb ? `${device.usedStorageGb} GB used / ${device.totalStorageGb} GB` : 'N/A' },
    { label: 'Uptime', value: uptime },
    { label: 'Connection', value: text(device.connectionMode) },
    { label: 'Battery health', value: device.batteryHealthPct ? `${device.batteryHealthPct}%` : 'N/A' },
    { label: 'Battery capacity', value: device.batteryCapacityMah ? `${device.batteryCapacityMah} mAh` : 'N/A' },
    { label: 'Radio', value: latest?.radioTechnology || latest?.networkType || 'N/A' },
    { label: 'Signal', value: latest?.signalDbm == null ? 'N/A' : `${latest.signalDbm} dBm` },
    { label: 'Charging', value: latest?.chargingState ?? 'N/A' },
    { label: 'Thermal state', value: latest?.thermalState ?? 'N/A' },
    { label: 'Display refresh', value: latest?.refreshHz ? `${latest.refreshHz} Hz` : 'N/A' },
  ];
}

function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function chartSvg(items: ChartSeries[], width = 520, height = 140): string {
  const present = finiteSeriesValues(items);
  if (present.length === 0) return '';
  const padL = 42;
  const padR = 8;
  const padT = 12;
  const padB = 16;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const min = Math.min(...present);
  const max = Math.max(...present);
  const span = max - min || Math.abs(max) || 1;
  const count = Math.max(1, ...items.map((item) => item.values.length));
  const format = (value: number) => (Math.abs(value) >= 100 ? value.toFixed(0) : value.toFixed(1));
  const lines = items
    .map((item) => {
      const points: string[] = [];
      const segments: string[] = [];
      item.values.forEach((value, index) => {
        if (value == null || !Number.isFinite(value)) {
          if (points.length) segments.push(points.join(' '));
          points.length = 0;
          return;
        }
        const x = padL + (count <= 1 ? plotW / 2 : (index / (count - 1)) * plotW);
        const y = padT + (1 - (value - min) / span) * plotH;
        points.push(`${x.toFixed(1)},${y.toFixed(1)}`);
      });
      if (points.length) segments.push(points.join(' '));
      return segments
        .filter((segment) => segment.includes(','))
        .map((segment) => `<polyline fill="none" stroke="${item.color}" stroke-width="2" points="${segment}" />`)
        .join('');
    })
    .join('');
  const legend = items
    .map((item, index) => `<text x="${padL + index * 90}" y="${height - 2}" font-size="10" fill="${item.color}">${escapeXml(item.label)}</text>`)
    .join('');
  return `<svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}" role="img"><rect width="${width}" height="${height}" fill="#f8fafc" /><text x="4" y="16" font-size="10" fill="#64748b">${format(max)}</text><text x="4" y="${padT + plotH}" font-size="10" fill="#64748b">${format(min)}</text>${lines}${legend}</svg>`;
}
