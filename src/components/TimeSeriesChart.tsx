import { buildDashboard, DASHBOARD_ORDER, finiteSeriesValues, type ChartSeries, type DashboardId } from '../lib/dashboards';
import type { SessionData } from '../lib/types';

export type { ChartSeries };

function finiteValues(series: ChartSeries[]): number[] {
  return finiteSeriesValues(series);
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

export function DashboardBoard({ session, id }: { session: SessionData; id: DashboardId }) {
  const panels = buildDashboard(id, session);
  const visible = panels.filter((panel) => finiteValues(panel.series).length > 0);
  const hidden = panels.filter((panel) => finiteValues(panel.series).length === 0).map((panel) => panel.title);
  const meta = DASHBOARD_ORDER.find((item) => item.id === id);
  if (session.metrics.length === 0 && session.apis.length === 0 && (session.componentReadings ?? []).length === 0) {
    return <p className="text-xs text-slate-500">Graphs appear after the first device sample.</p>;
  }
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-sm font-semibold text-slate-900">{meta?.label ?? id}</h2>
        <p className="text-xs text-slate-500">{meta?.summary} A missing series stays off this board.</p>
      </div>
      {visible.length === 0 ? (
        <p className="text-xs text-slate-500">None of these signals were in the capture.</p>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {visible.map((panel) => (
            <TimeSeriesChart key={panel.title} title={panel.title} note={panel.note} unit={panel.unit} series={panel.series} />
          ))}
        </div>
      )}
      {hidden.length > 0 ? <p className="text-xs text-slate-500">Not in this session: {hidden.join(', ')}.</p> : null}
    </section>
  );
}
