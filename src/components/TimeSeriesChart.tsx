import type { DeviceComponentReading, MetricPoint, SessionData } from '../lib/types';

export interface ChartSeries {
  label: string;
  color: string;
  values: Array<number | null | undefined>;
}

function finiteValues(series: ChartSeries[]): number[] {
  return series.flatMap((item) =>
    item.values.filter((value): value is number => value != null && Number.isFinite(value))
  );
}

function seriesExtent(values: Array<number | null | undefined>): { min: number; span: number } | null {
  const present = values.filter((value): value is number => value != null && Number.isFinite(value));
  if (present.length === 0) return null;
  const min = Math.min(...present);
  const max = Math.max(...present);
  return { min, span: max - min || Math.abs(max) || 1 };
}

function segments(values: Array<number | null | undefined>, count: number, min: number, span: number, padL: number, padT: number, plotW: number, plotH: number): string[][] {
  const drawn: string[][] = [];
  let current: string[] = [];
  values.forEach((value, index) => {
    if (value == null || !Number.isFinite(value)) {
      if (current.length) drawn.push(current);
      current = [];
      return;
    }
    const x = padL + (count <= 1 ? plotW / 2 : (index / (count - 1)) * plotW);
    const y = padT + (1 - (value - min) / span) * plotH;
    current.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  });
  if (current.length) drawn.push(current);
  return drawn;
}

export function TimeSeriesChart({
  title,
  note,
  unit,
  series,
  independentScale = false,
}: {
  title: string;
  note?: string;
  unit: string;
  series: ChartSeries[];
  /** Scale each line to its own min and max. Use this when one chart mixes units. */
  independentScale?: boolean;
}) {
  const present = finiteValues(series);
  const width = 640;
  const height = 168;
  const padL = 42;
  const padR = 10;
  const padT = 12;
  const padB = 18;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const count = Math.max(1, ...series.map((item) => item.values.length));

  if (present.length === 0) {
    return (
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
        <p className="mt-3 text-xs text-slate-500">N/A. This session has no {unit} samples for {title.toLowerCase()}.</p>
      </section>
    );
  }

  const min = Math.min(...present);
  const max = Math.max(...present);
  const span = max - min || Math.abs(max) || 1;
  const average = present.reduce((sum, value) => sum + value, 0) / present.length;
  const format = (value: number) => (Math.abs(value) >= 100 ? value.toFixed(0) : value.toFixed(1));

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
          {note ? <p className="mt-0.5 text-[11px] text-slate-500">{note}</p> : null}
        </div>
        <p className="font-mono text-[11px] tabular-nums text-slate-500">
          {independentScale
            ? series
                .map((item) => {
                  const values = item.values.filter((value): value is number => value != null && Number.isFinite(value));
                  return values.length ? `${item.label} ${format(values[values.length - 1])}` : null;
                })
                .filter((value): value is string => value != null)
                .join(' · ')
            : `latest ${format(present[present.length - 1])} ${unit} · avg ${format(average)} · ${format(min)}–${format(max)}`}
        </p>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="mt-2 h-40 w-full rounded-lg border border-slate-100 bg-slate-50" role="img" aria-label={title}>
        <line x1={padL} y1={padT + plotH} x2={padL + plotW} y2={padT + plotH} stroke="#E2E8F0" />
        {independentScale ? null : (
          <>
            <text x={4} y={padT + 8} fontSize="10" fill="#64748B" fontFamily="ui-monospace, monospace">
              {format(max)}
            </text>
            <text x={4} y={padT + plotH} fontSize="10" fill="#64748B" fontFamily="ui-monospace, monospace">
              {format(min)}
            </text>
          </>
        )}
        {series.map((item) => {
          const extent = independentScale ? seriesExtent(item.values) : { min, span };
          if (!extent) return null;
          return segments(item.values, count, extent.min, extent.span, padL, padT, plotW, plotH)
            .filter((points) => points.length >= 1)
            .map((points, index) => (
              <polyline
                key={`${item.label}-${index}`}
                fill="none"
                stroke={item.color}
                strokeWidth="2"
                strokeLinejoin="round"
                points={points.join(' ')}
              />
            ));
        })}
      </svg>
      <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-slate-600">
        {series.map((item) => (
          <span key={item.label} className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2 w-2 rounded-sm" style={{ background: item.color }} />
            {item.label}
          </span>
        ))}
      </div>
    </section>
  );
}

function metricSeries(metrics: MetricPoint[], label: string, color: string, read: (point: MetricPoint) => number | null | undefined): ChartSeries {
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
      for (let index = readings.length - 1; index >= 0; index -= 1) {
        const row = readings[index];
        if (row.group === group && row.name === name && row.offsetMs === offset) return row.value;
      }
      return null;
    }),
  }));
}

export function SessionDashboard({ session }: { session: SessionData }) {
  const metrics = session.metrics;
  const readings = session.componentReadings ?? [];
  const panels: Array<{ title: string; note?: string; unit: string; series: ChartSeries[] }> = [
    {
      title: 'CPU',
      unit: '%',
      note: 'App CPU is one core on Android and can pass 100. Device CPU is the TOTAL row, or iPhone sysmon system CPU.',
      series: [
        metricSeries(metrics, 'App', '#2563EB', (point) => point.appCpuPercent),
        metricSeries(metrics, 'Device', '#0284C7', (point) => point.deviceCpuPercent),
      ],
    },
    {
      title: 'CPU frequency',
      unit: 'MHz',
      note: 'Mean of the core frequencies sysfs reported. Empty when the phone blocks scaling_cur_freq.',
      series: [metricSeries(metrics, 'Mean frequency', '#1D4ED8', (point) => point.cpuFreqMhz)],
    },
    {
      title: 'Memory',
      unit: 'MB',
      series: [
        metricSeries(metrics, 'App PSS', '#B45309', (point) => point.appMemoryMb),
        metricSeries(metrics, 'Java heap', '#92400E', (point) => point.dalvikMemoryMb),
        metricSeries(metrics, 'Native heap', '#475569', (point) => point.nativeMemoryMb),
      ],
    },
    {
      title: 'Frame rate',
      unit: 'FPS',
      series: [metricSeries(metrics, 'FPS', '#7C3AED', (point) => point.fps)],
    },
    {
      title: 'Jank',
      unit: 'frames',
      note: 'Android counts Janky frames, or PROFILEDATA frames that missed the refresh deadline. iPhone counts frames below the display refresh.',
      series: [metricSeries(metrics, 'Janky frames', '#9333EA', (point) => point.renderJanks)],
    },
    {
      title: 'Frame time',
      unit: 'ms',
      series: [
        metricSeries(metrics, 'P50', '#6D28D9', (point) => point.frameP50Ms),
        metricSeries(metrics, 'P95', '#7C3AED', (point) => point.frameP95Ms),
        metricSeries(metrics, 'P99', '#C084FC', (point) => point.frameP99Ms),
      ],
    },
    {
      title: 'Layout and draw',
      unit: 'ms',
      series: [
        metricSeries(metrics, 'Layout', '#A855F7', (point) => point.layoutMeasureMs),
        metricSeries(metrics, 'Draw', '#5B21B6', (point) => point.drawTimeMs),
        metricSeries(metrics, 'Input', '#C084FC', (point) => point.inputEventsMs),
        metricSeries(metrics, 'Animation', '#4C1D95', (point) => point.animationsMs),
      ],
    },
    {
      title: 'GPU',
      unit: '%',
      series: [metricSeries(metrics, 'GPU', '#0F766E', (point) => point.gpuPercent)],
    },
    {
      title: 'Battery level',
      unit: '%',
      series: [metricSeries(metrics, 'Battery', '#16A34A', (point) => point.batteryPercent)],
    },
    {
      title: 'Battery temperature',
      unit: '°C',
      series: [metricSeries(metrics, 'Battery', '#EA580C', (point) => point.batteryTempC)],
    },
    {
      title: 'Battery current',
      unit: 'mA',
      note: 'Signed current from dumpsys battery or the iPhone battery domain. Negative means the battery is discharging.',
      series: [metricSeries(metrics, 'Current', '#15803D', (point) => point.batteryCurrentMa)],
    },
    {
      title: 'Battery voltage',
      unit: 'mV',
      series: [metricSeries(metrics, 'Voltage', '#166534', (point) => point.batteryVoltageMv)],
    },
    {
      title: 'Network rate',
      unit: 'KB/s',
      series: [
        metricSeries(metrics, 'Download', '#DC2626', (point) => point.networkDownloadKb),
        metricSeries(metrics, 'Upload', '#F97316', (point) => point.networkUploadKb),
      ],
    },
    {
      title: 'Signal',
      unit: 'dBm',
      note: 'Wi-Fi RSSI while Wi-Fi is the active radio. Cellular RSRP or RSSI otherwise.',
      series: [metricSeries(metrics, 'Signal', '#BE123C', (point) => point.signalDbm)],
    },
    {
      title: 'Disk',
      unit: 'KB/s',
      note: 'Byte deltas from /proc/<pid>/io on Android, or sysmon disk bytes on iPhone.',
      series: [
        metricSeries(metrics, 'Read', '#B45309', (point) => point.diskReadKb),
        metricSeries(metrics, 'Write', '#78350F', (point) => point.diskWriteKb),
      ],
    },
    {
      title: 'Energy',
      unit: 'pts',
      note: 'Android estimates this from CPU, radio bytes, and temperature. iPhone stores powerScore when sysmon includes it.',
      series: [metricSeries(metrics, 'Energy', '#16A34A', (point) => point.energyScore)],
    },
    {
      title: 'API latency',
      unit: 'ms',
      note: 'Each point is one completed call, in capture order. DNS, TLS, and TTFB appear only when the log included them.',
      series: [
        { label: 'Duration', color: '#DC2626', values: session.apis.map((call) => call.durationMs) },
        { label: 'TTFB', color: '#F97316', values: session.apis.map((call) => call.ttfbMs) },
      ],
    },
    {
      title: 'Thermal zones',
      unit: '°C',
      note: 'Named temperatures from dumpsys thermalservice. iPhone does not expose these zones.',
      series: componentSeries(readings, 'thermal', 6),
    },
    {
      title: 'Active sensors',
      unit: 'Hz',
      note: 'Sampling rate the app requested. The host does not time GPS, camera, or biometric use unless the app posts it.',
      series: componentSeries(readings, 'sensor', 6),
    },
  ];

  const visible = panels.filter((panel) => finiteValues(panel.series).length > 0);
  const hidden = panels.filter((panel) => finiteValues(panel.series).length === 0).map((panel) => panel.title);

  if (metrics.length === 0 && session.apis.length === 0 && readings.length === 0) {
    return (
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-sm font-semibold text-slate-900">Session graphs</h2>
        <p className="mt-2 text-xs text-slate-500">Graphs appear after the first device sample. Start a profile from Live Monitor, or replay the recorded Android capture.</p>
      </section>
    );
  }

  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-sm font-semibold text-slate-900">Session graphs</h2>
        <p className="text-xs text-slate-500">One chart per signal this capture actually contains. A missing series stays off the grid.</p>
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {visible.map((panel) => (
          <TimeSeriesChart key={panel.title} title={panel.title} note={panel.note} unit={panel.unit} series={panel.series} />
        ))}
      </div>
      {hidden.length > 0 ? (
        <p className="text-xs text-slate-500">Not in this session: {hidden.join(', ')}.</p>
      ) : null}
    </section>
  );
}
