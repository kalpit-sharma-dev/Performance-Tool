import { useMemo, useState } from 'react';
import { AlertTriangle, Database, HardDrive, Radio, ShieldCheck } from 'lucide-react';
import { formatOffsetTime, summarizeStorageQueries } from '../lib/analytics';
import type { SessionData } from '../lib/types';
import { TimeSeriesChart } from './TimeSeriesChart';

interface DatabaseHardwareViewProps {
  session: SessionData;
}

export function DatabaseHardwareView({ session }: DatabaseHardwareViewProps) {
  const [queryFilter, setQueryFilter] = useState<'ALL' | 'slow' | 'error'>('ALL');

  const summary = session.storageSummary;
  const queries = session.dbQueries ?? [];
  const hardware = session.hardwareInteractions ?? [];
  const queryStats = useMemo(() => summarizeStorageQueries(queries), [queries]);

  const filteredQueries = useMemo(() => {
    if (queryFilter === 'ALL') return queries;
    return queries.filter((q) => q.status === queryFilter);
  }, [queries, queryFilter]);

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4">
        <h1 className="text-xl font-bold tracking-tight text-slate-900">Storage, Database &amp; Hardware Interaction Diagnostics</h1>
        <p className="mt-1 text-xs text-slate-500">
          SQLite / Room query latency, file I/O volume, cache efficiency, and authorized hardware/sensor acquisition durations
        </p>
      </div>

      <TimeSeriesChart
        title="File read and write rate"
        unit="KB/s"
        note="Rates come from /proc/<pid>/io on Android and from sysmon disk bytes on iPhone. The first sample has no delta."
        series={[
          { label: 'Read', color: '#B45309', values: session.metrics.map((point) => point.diskReadKb) },
          { label: 'Write', color: '#78350F', values: session.metrics.map((point) => point.diskWriteKb) },
        ]}
      />

      {/* Storage & Database KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Database &amp; App Storage</span>
            <Database className="h-4 w-4 text-blue-600" />
          </div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-bold text-slate-900">
            {summary?.databaseSizeMb == null ? 'N/A' : `${summary.databaseSizeMb.toFixed(1)} MB`}
          </div>
          <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            {summary?.appStorageUsedMb == null
              ? 'App storage size was not reported. File bytes below come from /proc/<pid>/io when an Android profile is running.'
              : `App total ${summary.appStorageUsedMb} MB (${summary.appStorageGrowthMb == null ? 'growth N/A' : `+${summary.appStorageGrowthMb} MB growth`})`}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Slow &amp; Errored Queries</span>
            <AlertTriangle className={`h-4 w-4 ${queryStats.slowQueriesCount + queryStats.errorQueriesCount > 0 ? 'text-amber-600' : 'text-emerald-600'}`} />
          </div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-bold text-slate-900">
            {queries.length === 0 ? 'N/A' : `${queryStats.slowQueriesCount} slow · ${queryStats.errorQueriesCount} err`}
          </div>
          <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            {queries.length === 0
              ? 'SQLite statements are captured only when the app posts them. adb cannot see SQL.'
              : `Avg ${queryStats.avgDurationMs} ms · P95 ${queryStats.p95DurationMs} ms (${queryStats.totalOps} ops)`}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>File I/O Volume</span>
            <HardDrive className="h-4 w-4 text-amber-600" />
          </div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-bold text-slate-900">
            {summary ? `${summary.fileReadMb.toFixed(1)}R / ${summary.fileWriteMb.toFixed(1)}W MB` : 'N/A'}
          </div>
          <p className="mt-1 text-xs font-mono tabular-nums text-slate-500">
            {summary
              ? summary.readOpsCount === 0 && summary.writeOpsCount === 0 && (summary.fileReadMb > 0 || summary.fileWriteMb > 0)
                ? 'Read and write operation counts were not reported. The megabytes above are the bytes collected.'
                : `${summary.readOpsCount} reads · ${summary.writeOpsCount} writes${summary.excessiveDiskWritesWarning ? ' · Excessive write burst' : ''}`
              : 'File I/O was not collected for this session'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Cache Hit Ratio</span>
            <Radio className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-bold text-slate-900">
            {summary?.cacheHitRatioPct == null ? 'N/A' : `${summary.cacheHitRatioPct.toFixed(1)}%`}
          </div>
          <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            {summary?.lowStorageWarning == null ? 'Low storage event: N/A' : `Low storage event: ${summary.lowStorageWarning ? 'Triggered' : 'None'}`}
          </p>
        </div>
      </div>

      {/* Instrumented Database & File I/O Table */}
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Instrumented Database Queries &amp; Disk I/O</h2>
            <p className="text-xs text-slate-500">SQLite, Room, EncryptedSharedPrefs, and FileIO transactions correlated with active screens</p>
          </div>

          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 text-xs">
            {(['ALL', 'slow', 'error'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setQueryFilter(f)}
                className={`rounded-md px-2.5 py-1 font-medium whitespace-nowrap ${
                  queryFilter === f ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {f === 'ALL' ? `All (${queries.length})` : f === 'slow' ? 'Slow (>50ms)' : 'Errors'}
              </button>
            ))}
          </div>
        </div>

        {filteredQueries.length === 0 ? (
          <p className="py-8 text-center text-xs text-slate-500">
            {queries.length === 0
              ? 'No SQL or file timings in this session. They appear when the app posts them to /api/ingest. adb cannot see statement text.'
              : 'No database or disk I/O records match this filter.'}
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-semibold">Offset</th>
                  <th className="py-2 pr-3 font-semibold">Engine / Op</th>
                  <th className="py-2 pr-3 font-semibold">Target Table / Path</th>
                  <th className="py-2 pr-3 font-semibold">Screen</th>
                  <th className="py-2 pr-3 font-semibold text-right">Volume</th>
                  <th className="py-2 pr-3 font-semibold text-right">Duration</th>
                  <th className="py-2 font-semibold text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredQueries.map((q) => (
                  <tr key={q.id} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-500 whitespace-nowrap">{formatOffsetTime(q.offsetMs)}</td>
                    <td className="py-2.5 pr-3 font-mono text-slate-800 whitespace-nowrap">
                      {q.engine} · {q.operation}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-slate-900">
                      <div>{q.target}</div>
                      {q.errorMessage && <div className="text-[11px] text-red-600 mt-0.5">{q.errorMessage}</div>}
                    </td>
                    <td className="py-2.5 pr-3 text-slate-600 whitespace-nowrap">{q.screen}</td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">{q.rowsOrBytes}</td>
                    <td className={`py-2.5 pr-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${q.durationMs >= 50 ? 'text-amber-700' : 'text-slate-900'}`}>
                      {q.durationMs.toFixed(1)} ms
                    </td>
                    <td className="py-2.5 text-right font-semibold capitalize">
                      <span className={q.status === 'error' ? 'text-red-600' : q.status === 'slow' ? 'text-amber-600' : 'text-emerald-600'}>
                        {q.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Location, Sensor & Hardware Interaction Diagnostics */}
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Location, Sensor &amp; Hardware Interaction Timings</h2>
            <p className="text-xs text-slate-500 flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
              Captures acquisition duration and request frequency only — raw coordinates and biometric payloads are excluded
            </p>
          </div>
        </div>

        {hardware.length === 0 ? (
          <p className="py-8 text-center text-xs text-slate-500">No sensor timings in this session. GPS, camera, and biometric durations are recorded when the app posts them. The host cannot read those payloads from adb.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-semibold">Subsystem</th>
                  <th className="py-2 pr-3 font-semibold">Operation</th>
                  <th className="py-2 pr-3 font-semibold">Provider / Accuracy Mode</th>
                  <th className="py-2 pr-3 font-semibold">Screen</th>
                  <th className="py-2 pr-3 font-semibold text-right">Duration</th>
                  <th className="py-2 pr-3 font-semibold text-right">Freq (/min)</th>
                  <th className="py-2 font-semibold text-right">Auth / Bg</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {hardware.map((hw) => (
                  <tr key={hw.id} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-3 font-semibold text-slate-900 whitespace-nowrap">{hw.subsystem}</td>
                    <td className="py-2.5 pr-3 font-mono text-slate-800">{hw.operation}</td>
                    <td className="py-2.5 pr-3 font-mono text-slate-600">{hw.providerOrMode}</td>
                    <td className="py-2.5 pr-3 text-slate-600 whitespace-nowrap">{hw.screen}</td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums font-semibold text-slate-900">{hw.durationMs} ms</td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-700">{hw.frequencyPerMin == null ? 'N/A' : `${hw.frequencyPerMin}/m`}</td>
                    <td className="py-2.5 text-right font-mono text-slate-600 whitespace-nowrap">
                      {hw.authorized == null ? 'Auth N/A' : hw.authorized ? 'Authorized' : 'Denied'} · {hw.backgroundActive == null ? 'FG/BG N/A' : hw.backgroundActive ? 'BG Active' : 'FG Only'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
