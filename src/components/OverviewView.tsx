import { useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight, CheckCircle2, Cpu, BatteryCharging, HardDrive, Activity, Download, Gauge } from 'lucide-react';
import {
  computeAppPerformanceScore,
  computePercentiles,
  correlateIncidentTimeline,
  detectMemoryLeak,
  evaluateSdkBudgets,
  formatOffsetTime,
} from '../lib/analytics';
import { triggerDownload } from '../lib/exporters';
import { DASHBOARD_ORDER } from '../lib/dashboards';
import { UiFixBriefPanel } from './UiFixBriefPanel';
import type { PerformanceScoreWeights, SessionData } from '../lib/types';

interface OverviewViewProps {
  session: SessionData;
  scoreWeights?: PerformanceScoreWeights;
  onNavigate: (tab: string) => void;
  onAcknowledgeAlert: (alertId: string) => void;
  onRenameSession: (id: string, name: string) => Promise<void>;
}

export function OverviewView({ session, scoreWeights, onNavigate, onAcknowledgeAlert, onRenameSession }: OverviewViewProps) {
  const [alertSeverity, setAlertSeverity] = useState<'ALL' | 'critical' | 'warning'>('ALL');
  const [alertCategory, setAlertCategory] = useState<string>('ALL');
  const [renaming, setRenaming] = useState(false);
  const [draftName, setDraftName] = useState(session.name);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [savingRename, setSavingRename] = useState(false);

  const metrics = session.metrics;
  const latest = metrics[metrics.length - 1];
  const average = (values: Array<number | null | undefined>) => {
    const present = values.filter((value): value is number => value != null && Number.isFinite(value));
    return present.length ? (present.reduce((sum, value) => sum + value, 0) / present.length).toFixed(1) : 'N/A';
  };
  const peak = (values: Array<number | null | undefined>) => {
    const present = values.filter((value): value is number => value != null && Number.isFinite(value));
    return present.length ? Math.max(...present).toFixed(1) : 'N/A';
  };
  const avgCpu = average(metrics.map((m) => m.appCpuPercent));
  const peakCpu = peak(metrics.map((m) => m.appCpuPercent));
  const peakMem = peak(metrics.map((m) => m.appMemoryMb));
  const peakResident = peak(metrics.map((m) => m.residentMemoryMb));
  const peakAnon = peak(metrics.map((m) => m.anonMemoryMb));
  const avgFps = average(metrics.map((m) => m.fps));
  const jankSamples = metrics.map((m) => m.renderJanks).filter((value): value is number => value != null);
  const totalJanks = jankSamples.length ? jankSamples.reduce((sum, value) => sum + value, 0) : null;

  const leak = detectMemoryLeak(metrics);
  const viewCount = [...metrics].reverse().find((point) => point.viewCount != null)?.viewCount ?? null;
  const perfScore = computeAppPerformanceScore(session, scoreWeights);
  const sdkStatuses = evaluateSdkBudgets(session.sdks);
  const incident = correlateIncidentTimeline(metrics, session.apis, session.logs, session.marks);
  const apiPercentiles = computePercentiles(session.apis.map((a) => a.durationMs));
  const unackAlerts = session.alerts.filter((a) => !a.acknowledged);

  const alertCategories = useMemo(
    () => Array.from(new Set(session.alerts.map((a) => a.category))),
    [session.alerts]
  );

  const filteredAlerts = useMemo(
    () =>
      session.alerts.filter(
        (a) =>
          (alertSeverity === 'ALL' || a.severity === alertSeverity) &&
          (alertCategory === 'ALL' || a.category === alertCategory)
      ),
    [session.alerts, alertSeverity, alertCategory]
  );

  const handleExportAlerts = () => {
    const header = 'id,timestamp,offset_ms,severity,category,title,metric_value,threshold_value,screen,acknowledged';
    const rows = filteredAlerts.map(
      (a) =>
        `"${a.id}","${a.timestamp}",${a.offsetMs},"${a.severity}","${a.category}","${a.title.replace(/"/g, '""')}","${a.metricValue}","${a.thresholdValue}","${a.relatedScreen}",${a.acknowledged}`
    );
    triggerDownload(`${session.sessionId}_alerts.csv`, [header, ...rows].join('\n'), 'text/csv;charset=utf-8');
  };

  return (
    <div className="space-y-6">
      {/* Context strip */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          {renaming ? (
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                const name = draftName.replace(/\s+/g, ' ').trim();
                if (!name) {
                  setRenameError('Enter a session name.');
                  return;
                }
                setSavingRename(true);
                setRenameError(null);
                void onRenameSession(session.sessionId, name)
                  .then(() => setRenaming(false))
                  .catch((error: unknown) => {
                    setRenameError(error instanceof Error ? error.message : 'Could not rename the session.');
                  })
                  .finally(() => setSavingRename(false));
              }}
            >
              <input
                aria-label="Session name"
                value={draftName}
                maxLength={80}
                autoFocus
                onChange={(event) => setDraftName(event.target.value)}
                className="min-w-[220px] rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm font-semibold text-slate-900"
              />
              <button type="submit" disabled={savingRename} className="text-xs font-semibold text-blue-600 hover:text-blue-800 disabled:text-slate-400">
                Save name
              </button>
              <button
                type="button"
                onClick={() => {
                  setRenaming(false);
                  setRenameError(null);
                }}
                className="text-xs text-slate-600"
              >
                Cancel
              </button>
              {renameError && <p className="w-full text-xs text-red-700">{renameError}</p>}
            </form>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold tracking-tight text-slate-900 text-balance">{session.name}</h1>
              <button
                type="button"
                onClick={() => {
                  setDraftName(session.name);
                  setRenameError(null);
                  setRenaming(true);
                }}
                className="text-xs font-semibold text-blue-600 hover:text-blue-800"
              >
                Rename
              </button>
            </div>
          )}
          <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            {session.device.manufacturer} {session.device.model} ({session.device.osName} {session.device.osVersion})
            <span className="mx-2 text-slate-300">·</span>
            {session.application.packageName} v{session.application.version}
            <span className="mx-2 text-slate-300">·</span>
            hashuserid: {session.application.hashUserId}
            <span className="mx-2 text-slate-300">·</span>
            {session.collector
              ? `Collector ${session.collector.transport} · last sample ${session.collector.lastSampleDurationMs ?? '—'} ms · ${session.collector.overheadNote}`
              : 'No device collector on this session'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('live')}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0"
          >
            Open Live Profiler
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* 4-column KPI strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>App CPU Utilization</span>
            <Cpu className="h-4 w-4 text-blue-600" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-slate-900">{avgCpu === 'N/A' ? 'N/A' : `${avgCpu}%`}</span>
            <span className="text-xs font-mono tabular-nums text-slate-500">avg · peak {peakCpu === 'N/A' ? 'N/A' : `${peakCpu}%`}</span>
          </div>
          <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            Cold {session.application.coldStartMs == null ? 'N/A' : `${session.application.coldStartMs}ms`} · Warm {session.application.warmStartMs == null ? 'N/A' : `${session.application.warmStartMs}ms`} · Hot {session.application.hotStartMs == null ? 'N/A' : `${session.application.hotStartMs}ms`}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Memory Footprint &amp; Leak Check</span>
            <HardDrive className="h-4 w-4 text-amber-600" />
          </div>
          <div className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="text-2xl font-bold font-mono tabular-nums text-slate-900 whitespace-nowrap">{peakMem === 'N/A' ? 'N/A' : `${peakMem} MB`}</span>
            <span className={`text-xs font-semibold whitespace-nowrap ${leak.suspected ? 'text-red-600' : 'text-emerald-600'}`}>
              {metrics.filter((point) => point.appMemoryMb != null).length < 4 ? 'Not enough samples' : leak.suspected ? `Suspected leak (+${leak.growthPercent}%)` : 'Baseline stable'}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            {leak.slopeMbPerMin === 0 && leak.evidence.some((line) => line.includes('withheld'))
              ? 'Slope withheld on a short window'
              : `Slope ${leak.slopeMbPerMin >= 0 ? '+' : ''}${leak.slopeMbPerMin} MB/min`}
            {peakResident === 'N/A' ? '' : ` · resident ${peakResident} MB`}
            {peakAnon === 'N/A' ? '' : ` · anonymous ${peakAnon} MB`}
            {viewCount == null ? ' · view count not in meminfo' : ` · ${viewCount} views`}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>UI Render &amp; API Latency</span>
            <Activity className="h-4 w-4 text-violet-600" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-slate-900">{avgFps === 'N/A' ? 'N/A' : `${avgFps} FPS`}</span>
            <span className="text-xs font-mono tabular-nums text-slate-500">{totalJanks == null ? 'Janks N/A' : `${totalJanks} total janks`}</span>
          </div>
          <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            Frame P95 {latest?.frameP95Ms == null ? 'N/A' : `${latest.frameP95Ms}ms`} · API P95 {session.apis.length === 0 ? 'N/A' : `${apiPercentiles.p95} ms`} · {session.crashes.length} Crash/ANR
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Battery &amp; Thermal State</span>
            <BatteryCharging className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-slate-900">
              {latest?.batteryPercent == null ? 'N/A' : `${latest.batteryPercent.toFixed(0)}%`}
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              Power {latest?.devicePowerMw == null ? 'N/A' : `${latest.devicePowerMw.toFixed(0)} mW`}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            Temp {latest?.batteryTempC == null ? '—' : latest.batteryTempC.toFixed(1)} °C · Thermal {latest?.thermalState ?? 'UNAVAIL'} ({session.device.capabilities?.batteryDrainApp ?? 'unavailable'})
          </p>
        </div>
      </div>

      {/* Application Performance Score Band */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Gauge className="h-5 w-5 text-blue-600 shrink-0" />
          <div>
            <div className="text-xs font-semibold text-slate-900">Application Performance Score</div>
            <div className="text-[11px] text-slate-500">
              Weighted composite health across CPU, Memory, Render, API Latency, and Crash Stability
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-5 text-xs font-mono tabular-nums">
          <div className="flex items-baseline gap-1.5">
            <span
              className={`text-xl font-bold ${
                perfScore.grade === 'Good'
                  ? 'text-emerald-600'
                  : perfScore.grade === 'Fair'
                    ? 'text-amber-600'
                    : perfScore.grade === 'Poor'
                      ? 'text-red-600'
                      : 'text-slate-500'
              }`}
            >
              {perfScore.score == null ? 'N/A' : `${perfScore.score}/100`}
            </span>
            <span className="text-slate-500 font-sans font-semibold">{perfScore.grade}</span>
          </div>
          <span className="text-slate-600">CPU: <strong>{perfScore.breakdown.cpuScore ?? 'N/A'}</strong></span>
          <span className="text-slate-600">Mem: <strong>{perfScore.breakdown.memoryScore ?? 'N/A'}</strong></span>
          <span className="text-slate-600">Render: <strong>{perfScore.breakdown.renderScore ?? 'N/A'}</strong></span>
          <span className="text-slate-600">Net: <strong>{perfScore.breakdown.networkScore == null ? 'N/A' : perfScore.breakdown.networkScore}</strong></span>
          <span className="text-slate-600">Stability: <strong>{perfScore.breakdown.stabilityScore}</strong></span>
        </div>
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Dashboards</h2>
            <p className="text-xs text-slate-500">CPU, memory, render, power, network, and the operating system each have their own board.</p>
          </div>
          <button type="button" onClick={() => onNavigate('dashboards')} className="text-xs font-semibold text-blue-600 hover:text-blue-700">
            Open dashboards
          </button>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-3">
          {DASHBOARD_ORDER.map((board) => (
            <button
              key={board.id}
              type="button"
              onClick={() => onNavigate('dashboards')}
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-left hover:bg-white"
            >
              <div className="text-xs font-semibold text-slate-900">{board.label}</div>
              <div className="mt-0.5 text-[11px] text-slate-500">{board.summary}</div>
            </button>
          ))}
        </div>
      </section>

      <UiFixBriefPanel session={session} />

      {/* Correlated Incident + Active Alerts */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Correlated Root-Cause Analysis</h2>
              <p className="text-xs text-slate-500">Separating measured telemetry facts from suspected execution causes</p>
            </div>
            {incident && (
              <span className={`text-xs font-semibold ${incident.severity === 'critical' ? 'text-red-600' : 'text-amber-600'}`}>
                {incident.severity === 'critical' ? 'Critical Incident' : 'Warning Incident'}
              </span>
            )}
          </div>

          {incident ? (
            <div className="mt-4 space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">{incident.title}</h3>
                <p className="mt-1 text-xs text-slate-600 leading-relaxed">{incident.suspectedCause}</p>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-700">Measured Telemetry Timeline</div>
                <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                  {incident.timelineSteps.map((step, idx) => (
                    <div key={`${step.offsetMs}_${idx}`} className="flex items-start gap-3 px-3 py-2 text-xs">
                      <span className="font-mono tabular-nums text-slate-500 shrink-0">{step.timeLabel}</span>
                      <span className="font-medium text-slate-800">{step.event}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-700 border border-slate-200">
                <span className="font-semibold text-slate-900">Optimization Recommendation: </span>
                {incident.recommendation}
              </div>
            </div>
          ) : (
            <p className="mt-4 text-xs text-slate-500">No correlated bottleneck detected in this session.</p>
          )}
        </div>

        <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-5 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Alert History &amp; Resource Triggers</h2>
              <p className="text-xs text-slate-500">{unackAlerts.length} unacknowledged · {filteredAlerts.length} shown</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleExportAlerts}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Download className="h-3 w-3" />
                Export CSV
              </button>
              <button
                type="button"
                onClick={() => onNavigate('settings')}
                className="text-xs font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap"
              >
                Thresholds
              </button>
            </div>
          </div>

          {session.alerts.length > 0 && (
            <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs">
              <select
                aria-label="Filter alerts by severity"
                value={alertSeverity}
                onChange={(e) => setAlertSeverity(e.target.value as 'ALL' | 'critical' | 'warning')}
                className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-800"
              >
                <option value="ALL">All Severities</option>
                <option value="critical">Critical</option>
                <option value="warning">Warning</option>
              </select>
              <select
                aria-label="Filter alerts by category"
                value={alertCategory}
                onChange={(e) => setAlertCategory(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-800"
              >
                <option value="ALL">All Categories</option>
                {alertCategories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="mt-3 flex-1 space-y-2.5 max-h-80 overflow-y-auto pr-1">
            {filteredAlerts.length === 0 ? (
              <div className="flex items-center gap-2 py-8 text-xs text-slate-500 justify-center">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                {session.alerts.length === 0
                  ? 'All resource metrics remained within configured thresholds.'
                  : 'No alerts match the active filter.'}
              </div>
            ) : (
              filteredAlerts.map((alert) => (
                <div
                  key={alert.id}
                  className={`rounded-lg border p-3 text-xs ${
                    alert.acknowledged ? 'border-slate-200 bg-slate-50 opacity-70' : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                      <AlertTriangle
                        className={`h-3.5 w-3.5 shrink-0 ${
                          alert.severity === 'critical' ? 'text-red-600' : 'text-amber-600'
                        }`}
                      />
                      <span>{alert.title}</span>
                    </div>
                    <span className="font-mono tabular-nums text-slate-500 shrink-0">
                      {formatOffsetTime(alert.offsetMs)}
                    </span>
                  </div>
                  <div className="mt-1 font-mono tabular-nums text-slate-600">
                    {alert.category}: {alert.metricValue} (limit {alert.thresholdValue}) · Screen: {alert.relatedScreen}
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <span className="text-slate-500 truncate">{alert.suggestedAction}</span>
                    {!alert.acknowledged && (
                      <button
                        type="button"
                        onClick={() => onAcknowledgeAlert(alert.id)}
                        className="text-xs font-semibold text-blue-600 hover:text-blue-800 whitespace-nowrap shrink-0"
                      >
                        Acknowledge
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">SDK Initialization &amp; Runtime Resource Budgets</h2>
            <p className="text-xs text-slate-500">
              Rows appear when the session includes SDK timings posted by the app. USB profiling does not invent per-SDK CPU or memory.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('network')}
            className="text-xs font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap"
          >
            View API Waterfall
          </button>
        </div>

        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2.5 pr-4 font-semibold">SDK / Module</th>
                <th className="py-2.5 pr-4 font-semibold">Mode</th>
                <th className="py-2.5 pr-4 font-semibold text-right">Init / Inflation</th>
                <th className="py-2.5 pr-4 font-semibold text-right">CPU Overhead</th>
                <th className="py-2.5 pr-4 font-semibold text-right">Memory (PSS/Heap)</th>
                <th className="py-2.5 pr-4 font-semibold text-right">Main Thread Block</th>
                <th className="py-2.5 pr-4 font-semibold text-right">Callbacks / Err</th>
                <th className="py-2.5 font-semibold text-right">Budget Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sdkStatuses.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-6 text-slate-500">No SDK timings were posted for this session.</td>
                </tr>
              )}
              {sdkStatuses.map(({ sdk, initPass, cpuPass, memoryPass, mainThreadPass, overallStatus }) => (
                <tr key={sdk.id} className="hover:bg-slate-50">
                  <td className="py-2.5 pr-4 font-medium text-slate-900">
                    {sdk.sdkName} <span className="text-slate-400 font-normal">· {sdk.category}</span>
                  </td>
                  <td className="py-2.5 pr-4 text-slate-600">{sdk.mode}</td>
                  <td className={`py-2.5 pr-4 text-right font-mono tabular-nums ${initPass ? 'text-slate-700' : 'text-red-600 font-semibold'}`}>
                    {sdk.initDurationMs} ms <span className="text-slate-400">/ {sdk.initBudgetMs}</span>
                  </td>
                  <td className={`py-2.5 pr-4 text-right font-mono tabular-nums ${cpuPass ? 'text-slate-700' : 'text-red-600 font-semibold'}`}>
                    {sdk.cpuPercent.toFixed(1)}% <span className="text-slate-400">/ {sdk.cpuBudgetPercent}%</span>
                  </td>
                  <td className={`py-2.5 pr-4 text-right font-mono tabular-nums ${memoryPass ? 'text-slate-700' : 'text-red-600 font-semibold'}`}>
                    {sdk.memoryMb.toFixed(1)} MB <span className="text-slate-400">/ {sdk.memoryBudgetMb}</span>
                  </td>
                  <td className={`py-2.5 pr-4 text-right font-mono tabular-nums ${mainThreadPass ? 'text-slate-700' : 'text-red-600 font-semibold'}`}>
                    {sdk.mainThreadBlockMs} ms <span className="text-slate-400">/ {sdk.mainThreadBlockBudgetMs}</span>
                  </td>
                  <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-slate-600">
                    {sdk.callbacksCount ?? 'N/A'} / <span className={(sdk.errorsCount ?? 0) > 0 ? 'text-red-600 font-semibold' : ''}>{sdk.errorsCount ?? 'N/A'}</span>
                  </td>
                  <td className="py-2.5 text-right font-semibold">
                    <span
                      className={
                        overallStatus === 'Pass'
                          ? 'text-emerald-600'
                          : overallStatus === 'Warning'
                            ? 'text-amber-600'
                            : 'text-red-600'
                      }
                    >
                      {overallStatus}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
