import { useState } from 'react';
import { coreBusyIdle, coreFreePercent } from '../lib/coreLoad';
import { DASHBOARD_ORDER, osFactRows, type DashboardId } from '../lib/dashboards';
import type { SessionData } from '../lib/types';
import { DashboardBoard } from './TimeSeriesChart';

export function OsFacts({ session }: { session: SessionData }) {
  const rows = osFactRows(session);
  const cores = session.metrics.at(-1)?.perCoreCpuPercent ?? [];
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="text-sm font-semibold text-slate-900">Operating system</h2>
      <p className="mt-1 text-xs text-slate-500">
        Facts read from the device at connect time, plus the latest radio, thermal state, and display refresh. Empty fields were not in the device dump.
      </p>
      <dl className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {rows.map((row) => (
          <div key={row.label} className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
            <dt className="text-[11px] text-slate-500">{row.label}</dt>
            <dd className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-slate-900">{row.value}</dd>
          </div>
        ))}
      </dl>
      {cores.length > 0 ? (
        <div className="mt-4">
          <h3 className="text-xs font-semibold text-slate-800">
            Latest per-core CPU · {coreBusyIdle(cores)?.busy ?? 0} busy · {coreBusyIdle(cores)?.idle ?? 0} idle
          </h3>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {cores.map((value, index) => (
              <div key={`core-${index}`} className="text-xs">
                <div className="flex items-center justify-between font-mono text-slate-600">
                  <span>Core {index}</span>
                  <span>{value.toFixed(0)}% used · {coreFreePercent(value).toFixed(0)}% free</span>
                </div>
                <div className="mt-1 h-1.5 rounded bg-slate-200">
                  <div className="h-1.5 rounded bg-sky-600" style={{ width: `${Math.min(100, value)}%` }} />
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}

export function DashboardsView({ session, initial = 'cpu', showAll = false }: { session: SessionData; initial?: DashboardId; showAll?: boolean }) {
  const [active, setActive] = useState<DashboardId>(initial);
  if (showAll) {
    return (
      <div className="space-y-8">
        <OsFacts session={session} />
        {DASHBOARD_ORDER.map((board) => (
          <DashboardBoard key={board.id} session={session} id={board.id} />
        ))}
      </div>
    );
  }
  return (
    <div className="space-y-5">
      <div className="border-b border-slate-200 pb-4">
        <h1 className="text-xl font-bold tracking-tight text-slate-900">Dashboards</h1>
        <p className="mt-1 text-xs text-slate-500">Separate boards for CPU, memory, rendering, power, network, and the operating system.</p>
      </div>
      <div className="flex flex-wrap gap-2" role="tablist">
        {DASHBOARD_ORDER.map((board) => (
          <button
            key={board.id}
            type="button"
            role="tab"
            aria-selected={active === board.id}
            onClick={() => setActive(board.id)}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
              active === board.id ? 'bg-slate-900 text-white' : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            {board.label}
          </button>
        ))}
      </div>
      {active === 'os' ? <OsFacts session={session} /> : null}
      <DashboardBoard session={session} id={active} />
    </div>
  );
}
