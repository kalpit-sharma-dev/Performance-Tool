import { useMemo, useState } from 'react';
import { GitBranch, Route, Search } from 'lucide-react';
import { analyzeUserJourney, formatOffsetTime } from '../lib/analytics';
import type { SessionData } from '../lib/types';

interface TracesJourneysViewProps {
  session: SessionData;
}

export function TracesJourneysView({ session }: TracesJourneysViewProps) {
  const [traceSearch, setTraceSearch] = useState('');

  const journeys = session.userJourneys ?? [];
  const spans = session.distributedTraces ?? [];
  const analysis = useMemo(() => analyzeUserJourney(journeys), [journeys]);

  const filteredSpans = useMemo(() => {
    const q = traceSearch.trim().toLowerCase();
    if (!q) return spans;
    return spans.filter(
      (s) =>
        s.traceId.toLowerCase().includes(q) ||
        s.operation.toLowerCase().includes(q) ||
        s.screen.toLowerCase().includes(q) ||
        s.service.toLowerCase().includes(q)
    );
  }, [spans, traceSearch]);

  const maxStepMs = Math.max(1000, ...journeys.map((j) => j.durationMs));
  const maxSpanMs = Math.max(500, ...spans.map((s) => s.durationMs));

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4">
        <h1 className="text-xl font-bold tracking-tight text-slate-900">User Journeys &amp; Distributed Traces</h1>
        <p className="mt-1 text-xs text-slate-500">
          End-to-end business transaction timing, front-end vs back-end split, and OpenTelemetry-compatible distributed span waterfall
        </p>
      </div>

      {/* Business User Journey Summary */}
      {analysis && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-xs font-medium text-slate-500">End-to-End Transaction Time</div>
            <div className="mt-2 font-mono tabular-nums text-2xl font-bold text-slate-900">
              {(analysis.totalDurationMs / 1000).toFixed(2)}s
            </div>
            <p className="mt-1 text-xs text-slate-500 truncate">{analysis.journeyName}</p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-xs font-medium text-slate-500">Frontend vs Backend Split</div>
            <div className="mt-2 font-mono tabular-nums text-2xl font-bold text-slate-900">
              {analysis.frontendDurationMs == null ? 'N/A' : analysis.frontendDurationMs} / {analysis.backendDurationMs == null ? 'N/A' : analysis.backendDurationMs} ms
            </div>
            <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
              FE {analysis.frontendDurationMs == null ? 'N/A' : `${Math.round((analysis.frontendDurationMs / Math.max(1, analysis.totalDurationMs)) * 100)}%`} · BE {analysis.backendDurationMs == null ? 'N/A' : `${Math.round((analysis.backendDurationMs / Math.max(1, analysis.totalDurationMs)) * 100)}%`}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-xs font-medium text-slate-500">Journey Step Outcomes</div>
            <div className="mt-2 font-mono tabular-nums text-2xl font-bold text-slate-900">
              {analysis.failedStepsCount} failed · {analysis.degradedStepsCount} degraded
            </div>
            <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">Across {journeys.length} tracked steps</p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-xs font-medium text-slate-500">Primary Journey Bottleneck</div>
            <div className="mt-2 text-base font-bold text-red-600 truncate">
              {analysis.bottleneckStep?.stepName ?? 'None'}
            </div>
            <p className="mt-1 text-xs font-mono tabular-nums text-slate-500">
              {analysis.bottleneckStep ? `${analysis.bottleneckStep.durationMs} ms on ${analysis.bottleneckStep.screen}` : 'Nominal'}
            </p>
          </div>
        </div>
      )}

      {/* User Journey Breakdown */}
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
          <Route className="h-4 w-4 text-blue-600" />
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Screen-to-API Business Transaction Flow</h2>
            <p className="text-xs text-slate-500">Mapped user actions, screen load time, backend API time, and correlated trace IDs</p>
          </div>
        </div>

        {journeys.length === 0 ? (
          <p className="py-8 text-center text-xs text-slate-500">No journeys in this session. Steps appear when the app posts them to /api/ingest. A USB profile does not invent a user flow.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-semibold">Step</th>
                  <th className="py-2 pr-3 font-semibold">Screen &amp; Mapped API</th>
                  <th className="py-2 pr-3 font-semibold">FE / BE Breakdown</th>
                  <th className="py-2 pr-3 font-semibold text-right">Total</th>
                  <th className="py-2 pr-3 font-semibold">Trace ID</th>
                  <th className="py-2 font-semibold text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {journeys.map((step) => {
                  const fePct = step.frontendMs == null ? 0 : Math.round((step.frontendMs / maxStepMs) * 100);
                  const bePct = step.backendMs == null ? 0 : Math.round((step.backendMs / maxStepMs) * 100);
                  return (
                    <tr key={step.id} className="hover:bg-slate-50">
                      <td className="py-2.5 pr-3 font-medium text-slate-900 whitespace-nowrap">
                        {step.stepOrder}. {step.stepName}
                        <div className="text-[11px] font-mono text-slate-400">{formatOffsetTime(step.offsetMs)}</div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="font-medium text-slate-800">{step.screen}</div>
                        <div className="font-mono text-[11px] text-slate-500">{step.apiEndpoint ?? 'Local client step'}</div>
                        {step.bottleneckNote && <div className="text-[11px] text-red-600 mt-0.5">{step.bottleneckNote}</div>}
                      </td>
                      <td className="py-2.5 pr-3 min-w-[200px]">
                        <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                          <div className="bg-violet-600" style={{ width: `${fePct}%` }} title={`Frontend: ${step.frontendMs}ms`} />
                          <div className="bg-blue-600" style={{ width: `${bePct}%` }} title={`Backend: ${step.backendMs}ms`} />
                        </div>
                        <div className="mt-1 font-mono tabular-nums text-[11px] text-slate-500">
                          FE {step.frontendMs == null ? 'N/A' : `${step.frontendMs}ms`} · BE {step.backendMs == null ? 'N/A' : `${step.backendMs}ms`}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {step.durationMs} ms
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-slate-600 whitespace-nowrap">{step.traceId}</td>
                      <td className="py-2.5 text-right font-semibold capitalize">
                        <span className={step.status === 'failed' ? 'text-red-600' : step.status === 'degraded' ? 'text-amber-600' : 'text-emerald-600'}>
                          {step.status}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Distributed Trace Spans Waterfall */}
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <GitBranch className="h-4 w-4 text-violet-600" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">OpenTelemetry Distributed Trace Spans</h2>
              <p className="text-xs text-slate-500">Front-end UI spans correlated with mobile SDK, API gateway, and backend ledger services</p>
            </div>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            <label htmlFor="trace-search-input" className="sr-only">Filter trace spans</label>
            <input
              id="trace-search-input"
              type="text"
              value={traceSearch}
              onChange={(e) => setTraceSearch(e.target.value)}
              placeholder="Search trace ID, operation, service..."
              className="w-full rounded-lg border border-slate-300 pl-8 pr-3 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
            />
          </div>
        </div>

        {filteredSpans.length === 0 ? (
          <p className="py-8 text-center text-xs text-slate-500">No distributed trace spans match your filter.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-semibold">Trace / Span</th>
                  <th className="py-2 pr-3 font-semibold">Service</th>
                  <th className="py-2 pr-3 font-semibold">Operation</th>
                  <th className="py-2 pr-3 font-semibold">Span Timeline</th>
                  <th className="py-2 pr-3 font-semibold text-right">Duration</th>
                  <th className="py-2 font-semibold text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredSpans.map((sp) => {
                  const isChild = sp.parentSpanId !== null;
                  const barPct = Math.max(4, Math.min(100, (sp.durationMs / maxSpanMs) * 100));
                  return (
                    <tr key={sp.spanId} className="hover:bg-slate-50">
                      <td className="py-2.5 pr-3 font-mono text-slate-600 whitespace-nowrap">
                        {sp.traceId} / {sp.spanId}
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-slate-700 whitespace-nowrap">{sp.service}</td>
                      <td className={`py-2.5 pr-3 font-mono text-slate-900 ${isChild ? 'pl-6' : 'font-semibold'}`}>
                        {isChild ? `↳ ${sp.operation}` : sp.operation}
                      </td>
                      <td className="py-2.5 pr-3 min-w-[180px]">
                        <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${sp.status === 'error' ? 'bg-red-600' : sp.service === 'mobile-ui' ? 'bg-violet-600' : 'bg-blue-600'}`}
                            style={{ width: `${barPct}%` }}
                          />
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {sp.durationMs} ms
                      </td>
                      <td className="py-2.5 text-right font-semibold uppercase">
                        <span className={sp.status === 'error' ? 'text-red-600' : 'text-emerald-600'}>{sp.status}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
