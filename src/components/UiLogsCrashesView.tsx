import { useMemo, useState } from 'react';
import { AlertOctagon, Download, Search, ShieldCheck } from 'lucide-react';
import { formatOffsetTime } from '../lib/analytics';
import { buildCsvBundle, triggerDownload } from '../lib/exporters';
import type { LogLevel, SessionData } from '../lib/types';
import { UiFixBriefPanel } from './UiFixBriefPanel';

interface UiLogsCrashesViewProps {
  session: SessionData;
}

export function UiLogsCrashesView({ session }: UiLogsCrashesViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [levelFilter, setLevelFilter] = useState<'ALL' | LogLevel>('ALL');

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return session.logs.filter((log) => {
      const levelOk = levelFilter === 'ALL' || log.level === levelFilter;
      const queryOk =
        !q ||
        log.message.toLowerCase().includes(q) ||
        log.module.toLowerCase().includes(q) ||
        log.traceId.toLowerCase().includes(q) ||
        log.threadId.toLowerCase().includes(q);
      return levelOk && queryOk;
    });
  }, [session.logs, searchQuery, levelFilter]);

  const exportLogsCsv = () => {
    const bundle = buildCsvBundle(session);
    triggerDownload(`${session.sessionId}_logs.csv`, bundle['logs.csv'], 'text/csv;charset=utf-8');
  };

  const exportLogsTxt = () => {
    const txt = session.logs
      .map((l) => `[${l.timestamp}] [${l.level}] [${l.module}] (${l.threadId}/${l.traceId}) ${l.message}`)
      .join('\n');
    triggerDownload(`${session.sessionId}_logs.txt`, txt, 'text/plain;charset=utf-8');
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4">
        <h1 className="text-xl font-bold tracking-tight text-slate-900">UI Performance, Logs &amp; Crash Diagnostics</h1>
        <p className="mt-1 text-xs text-slate-500">
          Screen render durations, dropped frames, privacy-masked logs, and ANR / exception stack traces
        </p>
      </div>

      {(session.attachments ?? []).some((item) => item.kind === 'screenshot') && (
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-semibold text-slate-900">Device screenshots</h2>
          <p className="mt-1 text-xs text-slate-500">PNG files from adb screencap during this Android session.</p>
          <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
            {(session.attachments ?? [])
              .filter((item) => item.kind === 'screenshot')
              .map((item) => (
                <figure key={item.id} className="overflow-hidden rounded-lg border border-slate-200">
                  <img
                    alt={`Screenshot ${item.file}`}
                    className="max-h-80 w-full bg-slate-50 object-contain"
                    src={`/api/sessions/${encodeURIComponent(session.sessionId)}/attachments/${encodeURIComponent(item.file)}`}
                  />
                  <figcaption className="px-3 py-2 font-mono text-[11px] text-slate-500">
                    {item.file} · {item.bytes} bytes
                  </figcaption>
                </figure>
              ))}
          </div>
        </div>
      )}

      <UiFixBriefPanel session={session} title="Screen fixes for the UI team" />

      {/* Screen Rendering Table */}
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="border-b border-slate-100 pb-3">
          <h2 className="text-sm font-semibold text-slate-900">Screen Navigation &amp; Rendering Performance</h2>
          <p className="text-xs text-slate-500">Average load, P95 load, FPS, jank count, and layout/draw breakdown by screen</p>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-4 font-semibold">Screen</th>
                <th className="py-2 pr-4 font-semibold text-right">Avg Load</th>
                <th className="py-2 pr-4 font-semibold text-right">P95 Load</th>
                <th className="py-2 pr-4 font-semibold text-right">Avg FPS</th>
                <th className="py-2 pr-4 font-semibold text-right">Janks</th>
                <th className="py-2 pr-4 font-semibold text-right">Layout / Draw</th>
                <th className="py-2 font-semibold text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {session.screens.map((scr) => {
                const status =
                  scr.avgFps == null
                    ? 'N/A'
                    : (scr.p95LoadMs != null && scr.p95LoadMs > 3000) || scr.avgFps < 30
                      ? 'Critical'
                      : (scr.p95LoadMs != null && scr.p95LoadMs > 1500) || scr.avgFps < 50
                        ? 'Warning'
                        : 'Good';
                return (
                  <tr key={scr.screenName} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-4 font-medium text-slate-900">{scr.screenName}</td>
                    <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-slate-700">{scr.avgLoadMs == null ? 'N/A' : `${scr.avgLoadMs} ms`}</td>
                    <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-slate-900 font-semibold">{scr.p95LoadMs == null ? 'N/A' : `${scr.p95LoadMs} ms`}</td>
                    <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-slate-700">{scr.avgFps == null ? 'N/A' : scr.avgFps.toFixed(1)}</td>
                    <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-slate-700">{scr.jankCount ?? 'N/A'}</td>
                    <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-slate-500">
                      {scr.layoutAvgMs == null ? 'N/A' : `${scr.layoutAvgMs}ms`} / {scr.drawAvgMs == null ? 'N/A' : `${scr.drawAvgMs}ms`}
                    </td>
                    <td className="py-2.5 text-right font-semibold">
                      <span className={status === 'Critical' ? 'text-red-600' : status === 'Warning' ? 'text-amber-600' : 'text-emerald-600'}>
                        {status}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Logs + Crashes Split */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Logs Explorer */}
        <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-5 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Application Logs Explorer</h2>
              <p className="text-xs text-slate-500 flex items-center gap-1">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                Automatic PII / Token / OTP redaction active
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={exportLogsTxt}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" />
                TXT
              </button>
              <button
                type="button"
                onClick={exportLogsCsv}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" />
                CSV
              </button>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
              <label htmlFor="log-search-input" className="sr-only">Search logs</label>
              <input
                id="log-search-input"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search message, module, thread, trace ID, hashuserid..."
                className="w-full rounded-lg border border-slate-300 pl-8 pr-3 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              {(['ALL', 'INFO', 'WARN', 'ERROR', 'FATAL'] as const).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setLevelFilter(lvl)}
                  className={`rounded-md px-2 py-1 text-xs font-medium whitespace-nowrap shrink-0 ${
                    levelFilter === lvl ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {lvl}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-3 overflow-x-auto max-h-96 overflow-y-auto border border-slate-200 rounded-lg">
            {filteredLogs.length === 0 ? (
              <p className="p-6 text-center text-xs text-slate-500">No logs match the current filter.</p>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-2 px-3 font-semibold">Offset</th>
                    <th className="py-2 px-3 font-semibold">Level</th>
                    <th className="py-2 px-3 font-semibold">Module / Thread</th>
                    <th className="py-2 px-3 font-semibold">Message</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono">
                  {filteredLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50">
                      <td className="py-2 px-3 tabular-nums text-slate-500 whitespace-nowrap">{formatOffsetTime(log.offsetMs)}</td>
                      <td
                        className={`py-2 px-3 font-semibold whitespace-nowrap ${
                          log.level === 'FATAL' || log.level === 'ERROR'
                            ? 'text-red-600'
                            : log.level === 'WARN'
                              ? 'text-amber-600'
                              : 'text-slate-700'
                        }`}
                      >
                        {log.level}
                      </td>
                      <td className="py-2 px-3 text-slate-600 whitespace-nowrap">
                        {log.module} <span className="text-slate-400">({log.threadId})</span>
                      </td>
                      <td className="py-2 px-3 text-slate-800 break-words">
                        {log.message}
                        {log.masked && <span className="ml-2 text-[11px] font-sans font-semibold text-emerald-700">[Masked]</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {/* Crashes & ANRs */}
        <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-5 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <AlertOctagon className="h-4 w-4 text-red-600" />
              <h2 className="text-sm font-semibold text-slate-900">Crashes, Exceptions &amp; ANRs</h2>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-500">{session.crashes.length} captured</span>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs font-mono tabular-nums">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
              <div className="text-slate-500">Crash-Free Sessions</div>
              <div className="mt-0.5 text-sm font-bold text-slate-900">
                {session.application.crashFreeSessionsPct == null ? 'N/A' : `${session.application.crashFreeSessionsPct.toFixed(1)}%`}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
              <div className="text-slate-500">Crash-Free Users</div>
              <div className="mt-0.5 text-sm font-bold text-slate-900">
                {session.application.crashFreeUsersPct == null ? 'N/A' : `${session.application.crashFreeUsersPct.toFixed(1)}%`}
              </div>
            </div>
          </div>

          {session.crashes.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              100% crash-free session. No exceptions or ANRs detected.
            </div>
          ) : (
            <div className="space-y-4">
              {session.crashes.map((crash) => (
                <div key={crash.id} className="rounded-lg border border-slate-200 p-3.5 space-y-2.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="font-semibold text-red-600">{crash.type}</span>
                      <span className="mx-1.5 text-slate-300">·</span>
                      <span className="font-semibold text-slate-900">{crash.title}</span>
                    </div>
                    <span className="font-mono tabular-nums text-slate-500 shrink-0">{crash.occurrences}x · v{crash.appVersion}</span>
                  </div>

                  <div className="font-mono tabular-nums text-[11px] text-slate-600">
                    Screen: {crash.lastScreen && crash.lastScreen !== 'Unknown' ? crash.lastScreen : 'N/A'} · Thread: {crash.threadName && crash.threadName !== 'unknown' ? crash.threadName : 'N/A'} · CPU: {crash.cpuAtCrash == null ? 'N/A' : `${crash.cpuAtCrash}%`} · RAM: {crash.ramAtCrashMb == null ? 'N/A' : `${crash.ramAtCrashMb} MB`} · Net: {crash.networkState ?? 'N/A'}
                  </div>

                  <div className="text-[11px] font-mono text-slate-600">
                    Symbolication:{' '}
                    <span className={crash.symbolicated ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                      {crash.symbolicated ? `Symbolicated (${crash.symbolFile ?? 'mapping.txt'})` : 'Pending dSYM / ProGuard mapping'}
                    </span>
                    {' · '}Device: {crash.deviceModel}
                  </div>

                  <pre className="overflow-x-auto rounded-md bg-slate-900 p-2.5 text-[11px] font-mono text-slate-100 leading-relaxed">
                    {crash.stackTrace}
                  </pre>

                  <div>
                    <div className="font-semibold text-slate-700 mb-1">Pre-Crash Breadcrumbs</div>
                    <ul className="space-y-0.5 font-mono text-[11px] text-slate-600">
                      {crash.breadcrumbs.map((b, i) => (
                        <li key={i}>{b}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
