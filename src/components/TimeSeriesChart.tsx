import { useRef, useState } from 'react';
import { formatOffsetTime } from '../lib/analytics';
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
  offsets,
  independentScale = false,
}: {
  title: string;
  note?: string;
  unit: string;
  series: ChartSeries[];
  offsets?: number[];
  /** Scale each line to its own min and max. Use this when one chart mixes units. */
  independentScale?: boolean;
}) {
  const frameRef = useRef<HTMLDivElement | null>(null);
  const [hover, setHover] = useState<{ index: number; x: number; y: number } | null>(null);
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
  const indexFromClientX = (clientX: number, widthPx: number) => {
    const ratio = Math.max(0, Math.min(1, (clientX - padL * (widthPx / width)) / (plotW * (widthPx / width))));
    return Math.round(ratio * (count - 1));
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
          {note ? <p className="mt-0.5 text-[11px] text-slate-500">{note}</p> : null}
        </div>
        <p className="font-mono text-[11px] tabular-nums text-slate-500">
          {independentScale || series.length > 1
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
      <div ref={frameRef} className="relative mt-2">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-40 w-full cursor-crosshair rounded-lg border border-slate-100 bg-slate-50"
        role="img"
        aria-label={title}
        onMouseMove={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          const index = indexFromClientX(event.clientX - rect.left, rect.width);
          const frame = frameRef.current?.getBoundingClientRect();
          setHover({
            index,
            x: event.clientX - (frame?.left ?? rect.left),
            y: event.clientY - (frame?.top ?? rect.top),
          });
        }}
        onMouseLeave={() => setHover(null)}
      >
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
        {hover && series.some((item) => item.values[hover.index] != null) ? (
          <line
            x1={padL + (count <= 1 ? plotW / 2 : (hover.index / (count - 1)) * plotW)}
            x2={padL + (count <= 1 ? plotW / 2 : (hover.index / (count - 1)) * plotW)}
            y1={padT}
            y2={padT + plotH}
            stroke="#0F172A"
            strokeDasharray="2 2"
          />
        ) : null}
      </svg>
      {hover ? (
        <div
          className="pointer-events-none absolute z-10 min-w-36 rounded-lg border border-slate-800 bg-slate-900/95 px-2.5 py-2 text-[11px] text-white shadow-lg"
          style={{
            left: hover.x > (frameRef.current?.clientWidth ?? 0) * 0.62 ? Math.max(8, hover.x - 168) : hover.x + 12,
            top: 8,
          }}
        >
          <div className="font-mono font-semibold tabular-nums">
            {offsets && offsets.length === count ? formatOffsetTime(offsets[hover.index] ?? 0) : `Sample ${hover.index + 1}`}
          </div>
          <ul className="mt-1 space-y-0.5">
            {series.map((item) => {
              const value = item.values[hover.index];
              return (
                <li key={item.label} className="flex items-center justify-between gap-3 font-mono tabular-nums">
                  <span className="flex items-center gap-1.5">
                    <span className="h-1.5 w-1.5 rounded-full" style={{ background: item.color }} />
                    {item.label}
                  </span>
                  <span>{value == null || !Number.isFinite(value) ? '—' : `${format(value)} ${unit}`}</span>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      </div>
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
            <TimeSeriesChart
              key={panel.title}
              title={panel.title}
              note={panel.note}
              unit={panel.unit}
              series={panel.series}
              offsets={session.metrics.map((point) => point.offsetMs)}
            />
          ))}
        </div>
      )}
      {hidden.length > 0 ? <p className="text-xs text-slate-500">Not in this session: {hidden.join(', ')}.</p> : null}
    </section>
  );
}
