import JSZip from 'jszip';
import {
  compareSessions,
  computeAppPerformanceScore,
  computePercentiles,
  correlateIncidentTimeline,
  detectMemoryLeak,
  evaluateSdkBudgets,
  formatOffsetTime,
} from './analytics';
import { DASHBOARD_ORDER, buildDashboard, chartSvg, finiteSeriesValues, osFactRows } from './dashboards';
import { buildUiFixBrief } from './uiFixBrief';
import { exportPerfettoChromeTraceJson } from './perfetto';
import type { SessionData } from './types';

function escapeCsv(val: unknown): string {
  const s = val === null || val === undefined ? '' : String(val);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function toCsv(headers: string[], rows: Array<Array<unknown>>): string {
  const lines = [headers.map(escapeCsv).join(',')];
  for (const row of rows) {
    lines.push(row.map(escapeCsv).join(','));
  }
  return lines.join('\n');
}

/** True when the CSV has a row after the header with at least one filled cell. */
export function csvHasRows(csv: string): boolean {
  const lines = csv.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.length > 0);
  return lines.slice(1).some((line) => splitCsvLine(line).some((cell) => cell !== ''));
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quoted) {
      if (char === '"' && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        current += char;
      }
      continue;
    }
    if (char === '"') quoted = true;
    else if (char === ',') {
      cells.push(current.trim());
      current = '';
    } else current += char;
  }
  cells.push(current.trim());
  return cells;
}

export function buildCsvBundle(session: SessionData): Record<string, string> {
  const cpuCsv = toCsv(
    ['timestamp', 'offset_ms', 'app_cpu_percent', 'device_cpu_percent', 'cpu_freq_mhz', 'threads', 'active_screen'],
    session.metrics.map((m) => [m.timestamp, m.offsetMs, m.appCpuPercent, m.deviceCpuPercent ?? 'UNAVAILABLE', m.cpuFreqMhz ?? '', m.threads, m.activeScreen])
  );

  const memoryCsv = toCsv(
    ['timestamp', 'offset_ms', 'app_memory_mb', 'resident_mb', 'anonymous_mb', 'compressed_mb', 'private_mb', 'virtual_mb', 'device_memory_mb', 'dalvik_mb', 'native_mb', 'heap_used_mb', 'heap_allocated_mb', 'gc_count', 'gc_pause_ms'],
    session.metrics.map((m) => [
      m.timestamp,
      m.offsetMs,
      m.appMemoryMb,
      m.residentMemoryMb ?? '',
      m.anonMemoryMb ?? '',
      m.compressedMemoryMb ?? '',
      m.privateMemoryMb ?? '',
      m.virtualMemoryMb ?? '',
      m.deviceMemoryMb ?? 'UNAVAILABLE',
      m.dalvikMemoryMb ?? 'UNAVAILABLE',
      m.nativeMemoryMb ?? 'UNAVAILABLE',
      m.heapUsedMb,
      m.heapAllocatedMb,
      m.gcCount,
      m.gcPauseMs,
    ])
  );

  const batteryCsv = toCsv(
    ['timestamp', 'offset_ms', 'energy_score_pts', 'battery_percent', 'battery_temp_c', 'battery_current_ma', 'battery_voltage_mv', 'thermal_state', 'charging_state'],
    session.metrics.map((m) => [m.timestamp, m.offsetMs, m.energyScore, m.batteryPercent, m.batteryTempC, m.batteryCurrentMa ?? '', m.batteryVoltageMv ?? '', m.thermalState, m.chargingState])
  );

  const networkCsv = toCsv(
    ['timestamp', 'offset_ms', 'network_type', 'radio_technology', 'speed_mbps', 'signal_dbm', 'upload_kb', 'download_kb', 'disk_read_kb_s', 'disk_write_kb_s'],
    session.metrics.map((m) => [m.timestamp, m.offsetMs, m.networkType, m.radioTechnology ?? '', m.networkSpeedMbps, m.signalDbm ?? '', m.networkUploadKb, m.networkDownloadKb, m.diskReadKb ?? '', m.diskWriteKb ?? ''])
  );

  const apiCsv = toCsv(
    ['id', 'timestamp', 'endpoint', 'method', 'category', 'duration_ms', 'dns_ms', 'tls_ms', 'ttfb_ms', 'status', 'req_bytes', 'res_bytes', 'screen', 'trace_id', 'retry_count', 'failure_reason'],
    session.apis.map((a) => [
      a.id,
      a.timestamp,
      a.endpoint,
      a.method,
      a.category,
      a.durationMs,
      a.dnsMs ?? '',
      a.tlsMs ?? '',
      a.ttfbMs ?? '',
      a.status ?? '',
      a.reqBytes ?? '',
      a.resBytes ?? '',
      a.screen,
      a.traceId,
      a.retryCount,
      a.failureReason ?? '',
    ])
  );

  const uiCsv = toCsv(
    ['timestamp', 'offset_ms', 'fps', 'render_janks', 'frame_p50_ms', 'frame_p95_ms', 'gpu_percent', 'layout_measure_ms', 'draw_time_ms', 'input_events_ms', 'animations_ms', 'active_screen'],
    session.metrics.map((m) => [m.timestamp, m.offsetMs, m.fps, m.renderJanks, m.frameP50Ms ?? '', m.frameP95Ms ?? '', m.gpuPercent ?? '', m.layoutMeasureMs, m.drawTimeMs, m.inputEventsMs, m.animationsMs, m.activeScreen])
  );

  const logsCsv = toCsv(
    ['id', 'timestamp', 'level', 'module', 'message', 'thread_id', 'trace_id', 'session_id', 'masked'],
    session.logs.map((l) => [l.id, l.timestamp, l.level, l.module, l.message, l.threadId, l.traceId, l.sessionId, l.masked])
  );

  const errorsCsv = toCsv(
    ['id', 'timestamp', 'type', 'title', 'thread_name', 'last_screen', 'cpu_at_crash', 'ram_at_crash_mb', 'occurrences'],
    session.crashes.map((c) => [c.id, c.timestamp, c.type, c.title, c.threadName, c.lastScreen, c.cpuAtCrash, c.ramAtCrashMb, c.occurrences])
  );

  const storageCsv = toCsv(
    ['id', 'timestamp', 'engine', 'operation', 'target', 'duration_ms', 'size_or_rows', 'screen', 'status', 'error'],
    (session.dbQueries ?? []).map((q) => [q.id, q.timestamp, q.engine, q.operation, q.target, q.durationMs, q.rowsOrBytes, q.screen, q.status, q.errorMessage ?? ''])
  );

  const hardwareCsv = toCsv(
    ['id', 'timestamp', 'subsystem', 'operation', 'duration_ms', 'freq_per_min', 'provider_mode', 'authorized', 'background_active', 'screen'],
    (session.hardwareInteractions ?? []).map((h) => [h.id, h.timestamp, h.subsystem, h.operation, h.durationMs, h.frequencyPerMin, h.providerOrMode, h.authorized, h.backgroundActive, h.screen])
  );

  const journeysCsv = toCsv(
    ['id', 'journey', 'step_order', 'step_name', 'screen', 'duration_ms', 'frontend_ms', 'backend_ms', 'api_endpoint', 'trace_id', 'status', 'bottleneck'],
    (session.userJourneys ?? []).map((j) => [j.id, j.journeyName, j.stepOrder, j.stepName, j.screen, j.durationMs, j.frontendMs, j.backendMs, j.apiEndpoint ?? '', j.traceId, j.status, j.bottleneckNote ?? ''])
  );

  return {
    'cpu_metrics.csv': cpuCsv,
    'memory_metrics.csv': memoryCsv,
    'battery_metrics.csv': batteryCsv,
    'network_metrics.csv': networkCsv,
    'api_metrics.csv': apiCsv,
    'ui_metrics.csv': uiCsv,
    'storage_metrics.csv': storageCsv,
    'hardware_interactions.csv': hardwareCsv,
    'traces_journeys.csv': journeysCsv,
    'logs.csv': logsCsv,
    'ui_fixes.csv': toCsv(
      ['screen', 'offset_ms', 'severity', 'what', 'where', 'how', 'evidence', 'missing'],
      buildUiFixBrief(session).map((item) => [item.screen, item.offsetMs, item.severity, item.what, item.where, item.how.join(' '), item.evidence.join(' '), item.missing.join(' ')])
    ),
    'errors.csv': errorsCsv,
    'components.csv': toCsv(
      ['offset_ms', 'group', 'name', 'value', 'unit', 'period_us', 'active', 'detail'],
      (session.componentReadings ?? []).map((row) => [row.offsetMs, row.group, row.name, row.value, row.unit, row.periodUs, row.active, row.detail])
    ),
  };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildStandaloneHtmlReport(session: SessionData, compareWith?: SessionData | null): string {
  const leak = detectMemoryLeak(session.metrics);
  const incident = correlateIncidentTimeline(session.metrics, session.apis, session.logs, session.marks);
  const apiStats = computePercentiles(session.apis.map((a) => a.durationMs));
  const sdkStatuses = evaluateSdkBudgets(session.sdks);
  const perfScore = computeAppPerformanceScore(session);
  const comparison = compareWith ? compareSessions(compareWith, session) : null;

  const meanText = (values: Array<number | null>) => {
    const present = values.filter((value): value is number => value != null && Number.isFinite(value));
    return present.length ? (present.reduce((sum, value) => sum + value, 0) / present.length).toFixed(1) : 'N/A';
  };
  const peakText = (values: Array<number | null>) => {
    const present = values.filter((value): value is number => value != null && Number.isFinite(value));
    return present.length ? Math.max(...present).toFixed(1) : 'N/A';
  };
  const avgCpu = meanText(session.metrics.map((m) => m.appCpuPercent));
  const peakMem = peakText(session.metrics.map((m) => m.appMemoryMb));
  const avgFps = meanText(session.metrics.map((m) => m.fps));

  const cell = (value: number | null | undefined, digits = 1, suffix = '') =>
    value == null || !Number.isFinite(value) ? 'N/A' : `${value.toFixed(digits)}${suffix}`;
  const osRows = osFactRows(session)
    .map((row) => `<tr><td>${escapeHtml(row.label)}</td><td class="mono">${escapeHtml(row.value)}</td></tr>`)
    .join('');
  const dashboardHtml = DASHBOARD_ORDER.map((board) => {
    const panels = buildDashboard(board.id, session);
    const visible = panels.filter((panel) => finiteSeriesValues(panel.series).length > 0);
    const hidden = panels.filter((panel) => finiteSeriesValues(panel.series).length === 0).map((panel) => panel.title);
    const charts = visible
      .map(
        (panel) => `<div><div style="font-size:13px;font-weight:600;">${escapeHtml(panel.title)}</div>${panel.note ? `<div class="meta" style="margin:2px 0 6px;">${escapeHtml(panel.note)}</div>` : ''}${chartSvg(panel.series)}</div>`
      )
      .join('');
    return `<div class="card"><h2>${escapeHtml(board.label)} dashboard</h2><p class="meta" style="margin-top:-6px;">${escapeHtml(board.summary)}</p><div class="charts">${charts || '<p class="meta">None of these signals were in the capture.</p>'}</div>${hidden.length ? `<p class="meta">Not in this session: ${escapeHtml(hidden.join(', '))}.</p>` : ''}</div>`;
  }).join('');
  const latestComponents = new Map<string, NonNullable<SessionData['componentReadings']>[number]>();
  for (const row of session.componentReadings ?? []) latestComponents.set(`${row.group}:${row.name}`, row);
  const componentRows = [...latestComponents.values()]
    .map(
      (row) =>
        `<tr><td>${escapeHtml(row.group)}</td><td>${escapeHtml(row.name)}</td><td class="mono">${row.value == null ? 'N/A' : row.value}</td><td>${escapeHtml(row.unit)}</td><td class="mono">${row.periodUs ?? 'N/A'}</td><td>${escapeHtml(row.detail)}</td></tr>`
    )
    .join('');
  const threadRows = (session.threadSamples ?? [])
    .map((thread) => `<tr><td>${escapeHtml(thread.name)}</td><td class="mono">${thread.tid}</td><td>${thread.state}</td><td class="mono">${thread.cpuPercent.toFixed(1)}%</td></tr>`)
    .join('');
  const alertRows = session.alerts
    .map(
      (alert) =>
        `<tr><td class="mono">${formatOffsetTime(alert.offsetMs)}</td><td class="${alert.severity === 'critical' ? 'tag-crit' : 'tag-warn'}">${alert.severity}</td><td>${escapeHtml(alert.category)}</td><td>${escapeHtml(alert.title)}</td><td class="mono">${escapeHtml(alert.metricValue)}</td></tr>`
    )
    .join('');
  const crashRows = session.crashes
    .map(
      (crash) =>
        `<tr><td>${escapeHtml(crash.type)}</td><td>${escapeHtml(crash.title)}</td><td>${escapeHtml(crash.lastScreen)}</td><td class="mono">${crash.cpuAtCrash ?? 'N/A'}</td><td class="mono">${crash.ramAtCrashMb ?? 'N/A'}</td></tr>`
    )
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>MPIDP Standalone Report — ${escapeHtml(session.sessionId)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; margin: 0; padding: 24px; background: #f8fafc; color: #0f172a; }
  .wrap { max-width: 1120px; margin: 0 auto; }
  .card { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 20px; margin-bottom: 18px; }
  h1 { font-size: 22px; margin: 0 0 6px; }
  h2 { font-size: 16px; margin: 0 0 12px; border-bottom: 1px solid #e2e8f0; padding-bottom: 8px; }
  .meta { font-size: 13px; color: #475569; }
  .grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 12px; margin-bottom: 18px; }
  .charts { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
  .kpi { background: #fff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px; }
  .kpi-label { font-size: 12px; color: #64748b; }
  .kpi-val { font-size: 20px; font-weight: 700; font-family: ui-monospace, monospace; margin-top: 4px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #e2e8f0; }
  th { background: #f8fafc; font-weight: 600; color: #475569; }
  .mono { font-family: ui-monospace, monospace; }
  .controls { display: flex; gap: 10px; margin-bottom: 12px; flex-wrap: wrap; align-items: center; }
  input, select { padding: 7px 10px; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 13px; }
  .tag-crit { color: #b91c1c; font-weight: 600; }
  .tag-warn { color: #b45309; font-weight: 600; }
  .tag-ok { color: #15803d; font-weight: 600; }
  @media (max-width: 900px) { .grid, .charts { grid-template-columns: 1fr; } }
  @media print { body { background: #fff; padding: 0; } .no-print { display: none; } }
</style>
</head>
<body>
<div class="wrap">
  <div class="card">
    <h1>Mobile Performance Intelligence &amp; Diagnostics Report</h1>
    <div class="meta">
      Session: <strong class="mono">${escapeHtml(session.sessionId)}</strong> ·
      App: <strong>${escapeHtml(session.application.appName)} v${escapeHtml(session.application.version)}</strong> (${escapeHtml(session.application.packageName)}) ·
      Device: <strong>${escapeHtml(session.device.manufacturer)} ${escapeHtml(session.device.model)}</strong> (${escapeHtml(session.device.osName)} ${escapeHtml(session.device.osVersion)}) ·
      User Hash: <span class="mono">${escapeHtml(session.application.hashUserId)}</span>
    </div>
    <div class="meta" style="margin-top:6px;">
      Window: ${escapeHtml(session.startTime)} to ${escapeHtml(session.endTime ?? 'Active')} ·
      Sampling: ${session.samplingMode} (${session.samplingIntervalMs}ms) ·
      Collector time: ${session.collector?.lastSampleDurationMs == null ? 'not measured' : `${session.collector.lastSampleDurationMs} ms on the last sample`} · Device profiler CPU/RAM: ${session.monitoringOverheadCpuPct == null ? 'not measured' : `${session.monitoringOverheadCpuPct}%`} / ${session.monitoringOverheadRamMb == null ? 'not measured' : `${session.monitoringOverheadRamMb} MB`} ·
      Battery Health: ${session.device.batteryHealthPct ?? 'N/A'}% (${session.device.batteryCapacityMah ?? '—'} mAh)
    </div>
  </div>

  <div class="grid">
    <div class="kpi"><div class="kpi-label">App Performance Score</div><div class="kpi-val">${perfScore.score == null ? 'N/A' : `${perfScore.score}/100`} (${perfScore.grade})</div></div>
    <div class="kpi"><div class="kpi-label">Avg App CPU</div><div class="kpi-val">${avgCpu === 'N/A' ? 'N/A' : `${avgCpu}%`}</div></div>
    <div class="kpi"><div class="kpi-label">Peak app memory</div><div class="kpi-val">${peakMem === 'N/A' ? 'N/A' : `${peakMem} MB`}</div></div>
    <div class="kpi"><div class="kpi-label">Avg Render Frame Rate</div><div class="kpi-val">${avgFps === 'N/A' ? 'N/A' : `${avgFps} FPS`}</div></div>
    <div class="kpi"><div class="kpi-label">API P95 Latency</div><div class="kpi-val">${session.apis.length === 0 ? 'N/A' : `${apiStats.p95} ms`}</div></div>
  </div>

  <div class="card">
    <h2>Operating system</h2>
    <table>
      <tbody>${osRows}</tbody>
    </table>
  </div>

  ${dashboardHtml}

  <div class="card">
    <h2>Sample checkpoints</h2>
    <div class="controls no-print">
      <label class="meta">Start % <input id="winStart" type="number" min="0" max="95" value="0" oninput="filterTimeWindow()" style="width:68px;" /></label>
      <label class="meta">End % <input id="winEnd" type="number" min="5" max="100" value="100" oninput="filterTimeWindow()" style="width:68px;" /></label>
      <span id="winSummary" class="meta mono"></span>
    </div>
    <table id="samplesTable">
      <thead><tr><th>Offset</th><th>Screen</th><th>App CPU</th><th>Device CPU</th><th>Freq</th><th>Memory</th><th>FPS</th><th>Jank</th><th>Battery</th><th>Current</th><th>Temp</th><th>Radio</th><th>Signal</th><th>Down</th><th>Disk R</th></tr></thead>
      <tbody>
        ${session.metrics
          .filter((_, idx) => idx % 5 === 0 || idx === session.metrics.length - 1)
          .map((m) => {
            const pct = session.metrics.length > 1 ? Math.round((m.offsetMs / Math.max(1, session.metrics[session.metrics.length - 1].offsetMs)) * 100) : 0;
            return `<tr data-pct="${pct}"><td class="mono">${formatOffsetTime(m.offsetMs)}</td><td>${escapeHtml(m.activeScreen)}</td><td class="mono">${cell(m.appCpuPercent, 1, '%')}</td><td class="mono">${cell(m.deviceCpuPercent, 1, '%')}</td><td class="mono">${cell(m.cpuFreqMhz, 0)}</td><td class="mono">${cell(m.appMemoryMb, 1, ' MB')}</td><td class="mono">${cell(m.fps, 1)}</td><td class="mono">${cell(m.renderJanks, 0)}</td><td class="mono">${cell(m.batteryPercent, 0, '%')}</td><td class="mono">${cell(m.batteryCurrentMa, 0)}</td><td class="mono">${cell(m.batteryTempC, 1)}</td><td>${escapeHtml(m.radioTechnology || m.networkType || 'N/A')}</td><td class="mono">${cell(m.signalDbm, 0)}</td><td class="mono">${cell(m.networkDownloadKb, 1)}</td><td class="mono">${cell(m.diskReadKb, 1)}</td></tr>`;
          })
          .join('')}
      </tbody>
    </table>
  </div>

  <div class="card">
    <h2>Device components</h2>
    <table>
      <thead><tr><th>Group</th><th>Name</th><th>Value</th><th>Unit</th><th>Period µs</th><th>Detail</th></tr></thead>
      <tbody>${componentRows || '<tr><td colspan="6">No thermal, sensor, GPU, or radio rows were stored.</td></tr>'}</tbody>
    </table>
  </div>

  <div class="card">
    <h2>Threads</h2>
    <table>
      <thead><tr><th>Name</th><th>TID</th><th>State</th><th>CPU</th></tr></thead>
      <tbody>${threadRows || '<tr><td colspan="4">No thread rows were collected.</td></tr>'}</tbody>
    </table>
  </div>

  <div class="card">
    <h2>Alerts</h2>
    <table>
      <thead><tr><th>Offset</th><th>Severity</th><th>Category</th><th>Title</th><th>Value</th></tr></thead>
      <tbody>${alertRows || '<tr><td colspan="5">No alerts.</td></tr>'}</tbody>
    </table>
  </div>

  <div class="card">
    <h2>Crashes and ANRs</h2>
    <table>
      <thead><tr><th>Type</th><th>Title</th><th>Screen</th><th>CPU</th><th>Memory MB</th></tr></thead>
      <tbody>${crashRows || '<tr><td colspan="5">No crashes or ANRs were captured.</td></tr>'}</tbody>
    </table>
  </div>

  <div class="card">
    <h2>UI fixes by screen</h2>
    ${buildUiFixBrief(session).map((item) => `<p style="font-size:13px;margin:0 0 8px;"><strong>${escapeHtml(item.screen)}</strong> · ${escapeHtml(item.what)}<br/>Where: ${escapeHtml(item.where)}<br/>How: ${escapeHtml(item.how.join(' '))}</p>`).join('') || '<p class="meta">No UI fix items were stored.</p>'}
  </div>

  <div class="card">
    <h2>Root-Cause Diagnostics &amp; Memory Leak Assessment</h2>
    <p style="font-size:13px;margin:0 0 8px;"><strong>Memory Leak Engine:</strong> ${leak.suspected ? `<span class="tag-crit">Suspected (${leak.confidence})</span>` : '<span class="tag-ok">Nominal</span>'} — Baseline ${leak.baselineMemoryMb} MB → Current ${leak.currentMemoryMb} MB (Slope ${leak.slopeMbPerMin} MB/min).</p>
    ${incident ? `<p style="font-size:13px;margin:0 0 8px;"><strong>Correlated Incident:</strong> ${escapeHtml(incident.title)} — ${escapeHtml(incident.suspectedCause)}</p>
    <p style="font-size:13px;margin:0;"><strong>Recommendation:</strong> ${escapeHtml(incident.recommendation)}</p>` : ''}
  </div>

  <div class="card">
    <h2>SDK Telemetry Budget Compliance</h2>
    <table>
      <thead><tr><th>SDK</th><th>Init (ms)</th><th>CPU (%)</th><th>Memory (MB)</th><th>Main Block (ms)</th><th>Status</th></tr></thead>
      <tbody>
        ${sdkStatuses.map((s) => `<tr>
          <td>${escapeHtml(s.sdk.sdkName)}</td>
          <td class="mono">${s.sdk.initDurationMs} / ${s.sdk.initBudgetMs}</td>
          <td class="mono">${s.sdk.cpuPercent} / ${s.sdk.cpuBudgetPercent}</td>
          <td class="mono">${s.sdk.memoryMb} / ${s.sdk.memoryBudgetMb}</td>
          <td class="mono">${s.sdk.mainThreadBlockMs} / ${s.sdk.mainThreadBlockBudgetMs}</td>
          <td class="${s.overallStatus === 'Pass' ? 'tag-ok' : 'tag-crit'}">${s.overallStatus}</td>
        </tr>`).join('')}
      </tbody>
    </table>
  </div>

  ${comparison ? `
  <div class="card">
    <h2>Session Comparison (${escapeHtml(comparison.baselineLabel)} vs ${escapeHtml(comparison.currentLabel)})</h2>
    <table>
      <thead><tr><th>Metric</th><th>Baseline</th><th>Current</th><th>Delta</th><th>Verdict</th></tr></thead>
      <tbody>
        ${comparison.metrics.map((m) => `<tr>
          <td>${escapeHtml(m.label)}</td>
          <td class="mono">${m.baselineValue} ${m.unit}</td>
          <td class="mono">${m.currentValue} ${m.unit}</td>
          <td class="mono">${m.delta > 0 ? '+' : ''}${m.delta} (${m.deltaPct > 0 ? '+' : ''}${m.deltaPct}%)</td>
          <td class="${m.verdict === 'improved' ? 'tag-ok' : m.verdict === 'regressed' ? 'tag-crit' : ''}">${m.verdict}</td>
        </tr>`).join('')}
      </tbody>
    </table>
  </div>` : ''}

  <div class="card">
    <h2>API Performance Table</h2>
    <table>
      <thead><tr><th>Endpoint</th><th>Method</th><th>Screen</th><th>Duration</th><th>TTFB</th><th>Status</th></tr></thead>
      <tbody>
        ${session.apis.map((a) => `<tr>
          <td class="mono">${escapeHtml(a.endpoint)}</td>
          <td>${a.method}</td>
          <td>${escapeHtml(a.screen)}</td>
          <td class="mono">${a.durationMs} ms</td>
          <td class="mono">${a.ttfbMs == null ? 'N/A' : `${a.ttfbMs} ms`}</td>
          <td class="mono">${a.status ?? 'N/A'}</td>
        </tr>`).join('')}
      </tbody>
    </table>
  </div>

  <div class="card">
    <h2>Interactive Logs Explorer (Offline Filter)</h2>
    <div class="controls no-print">
      <input id="logSearch" type="text" placeholder="Search logs, trace ID, module..." oninput="filterLogs()" />
      <select id="logLevel" onchange="filterLogs()">
        <option value="ALL">All Levels</option>
        <option value="INFO">INFO</option>
        <option value="WARN">WARN</option>
        <option value="ERROR">ERROR</option>
        <option value="FATAL">FATAL</option>
      </select>
    </div>
    <table id="logsTable">
      <thead><tr><th>Offset</th><th>Level</th><th>Module</th><th>Message</th><th>Trace ID</th></tr></thead>
      <tbody>
        ${session.logs.map((l) => `<tr data-level="${l.level}">
          <td class="mono">${formatOffsetTime(l.offsetMs)}</td>
          <td class="${l.level === 'ERROR' || l.level === 'FATAL' ? 'tag-crit' : l.level === 'WARN' ? 'tag-warn' : ''}">${l.level}</td>
          <td>${escapeHtml(l.module)}</td>
          <td>${escapeHtml(l.message)}</td>
          <td class="mono">${escapeHtml(l.traceId)}</td>
        </tr>`).join('')}
      </tbody>
    </table>
  </div>
</div>
<script>
function filterTimeWindow() {
  var s = Number(document.getElementById('winStart').value || 0);
  var e = Number(document.getElementById('winEnd').value || 100);
  var rows = document.querySelectorAll('#samplesTable tbody tr');
  var shown = 0;
  rows.forEach(function(r) {
    var pct = Number(r.getAttribute('data-pct') || 0);
    var ok = pct >= s && pct <= e;
    r.style.display = ok ? '' : 'none';
    if (ok) shown++;
  });
  var sumEl = document.getElementById('winSummary');
  if (sumEl) sumEl.textContent = 'Showing ' + shown + ' sampled checkpoints (' + s + '%–' + e + '%)';
}
filterTimeWindow();
function filterLogs() {
  var q = document.getElementById('logSearch').value.toLowerCase();
  var lvl = document.getElementById('logLevel').value;
  var rows = document.querySelectorAll('#logsTable tbody tr');
  rows.forEach(function(r) {
    var text = r.textContent.toLowerCase();
    var rowLvl = r.getAttribute('data-level');
    var matchQ = !q || text.indexOf(q) !== -1;
    var matchL = lvl === 'ALL' || rowLvl === lvl;
    r.style.display = (matchQ && matchL) ? '' : 'none';
  });
}
</script>
</body>
</html>`;
}

export async function buildZipDiagnosticBundle(session: SessionData, compareWith?: SessionData | null): Promise<Blob> {
  const zip = new JSZip();
  const root = zip.folder(session.sessionId);
  if (!root) throw new Error('Failed to initialize ZIP directory');

  root.file('session.json', JSON.stringify(session, null, 2));
  root.file('device_info.json', JSON.stringify(session.device, null, 2));
  root.file('app_info.json', JSON.stringify(session.application, null, 2));
  root.file(
    'cpu_metrics.json',
    JSON.stringify(
      {
        samples: session.metrics.map((m) => ({ timestamp: m.timestamp, offsetMs: m.offsetMs, appCpuPercent: m.appCpuPercent, deviceCpuPercent: m.deviceCpuPercent, threads: m.threads })),
        hotspots: session.cpuHotspots,
        threadSamples: session.threadSamples ?? [],
        flameFrames: session.flameFrames ?? [],
      },
      null,
      2
    )
  );
  root.file(
    'memory_metrics.json',
    JSON.stringify(
      {
        samples: session.metrics.map((m) => ({ timestamp: m.timestamp, offsetMs: m.offsetMs, appMemoryMb: m.appMemoryMb, residentMemoryMb: m.residentMemoryMb ?? null, anonMemoryMb: m.anonMemoryMb ?? null, compressedMemoryMb: m.compressedMemoryMb ?? null, privateMemoryMb: m.privateMemoryMb ?? null, virtualMemoryMb: m.virtualMemoryMb ?? null, dalvikMemoryMb: m.dalvikMemoryMb, nativeMemoryMb: m.nativeMemoryMb, heapUsedMb: m.heapUsedMb, gcCount: m.gcCount })),
        memoryByComponent: session.memoryByComponent ?? [],
        threadStacks: session.threadStacks ?? [],
      },
      null,
      2
    )
  );
  root.file(
    'battery_metrics.json',
    JSON.stringify(
      session.metrics.map((m) => ({ timestamp: m.timestamp, offsetMs: m.offsetMs, batteryPercent: m.batteryPercent, batteryTempC: m.batteryTempC, thermalState: m.thermalState, chargingState: m.chargingState, energyScore: m.energyScore })),
      null,
      2
    )
  );
  root.file(
    'network_metrics.json',
    JSON.stringify(
      {
        throughput: session.metrics.map((m) => ({ timestamp: m.timestamp, offsetMs: m.offsetMs, networkType: m.networkType, networkSpeedMbps: m.networkSpeedMbps, networkUploadKb: m.networkUploadKb, networkDownloadKb: m.networkDownloadKb })),
        apis: session.apis,
      },
      null,
      2
    )
  );
  root.file(
    'ui_metrics.json',
    JSON.stringify(
      {
        frames: session.metrics.map((m) => ({ timestamp: m.timestamp, offsetMs: m.offsetMs, fps: m.fps, renderJanks: m.renderJanks, layoutMeasureMs: m.layoutMeasureMs, drawTimeMs: m.drawTimeMs, animationsMs: m.animationsMs, activeScreen: m.activeScreen })),
        screens: session.screens,
      },
      null,
      2
    )
  );
  root.file('storage_metrics.json', JSON.stringify({ summary: session.storageSummary ?? null, dbQueries: session.dbQueries ?? [] }, null, 2));
  root.file('logs.json', JSON.stringify(session.logs, null, 2));
  root.file('alerts.json', JSON.stringify(session.alerts, null, 2));
  root.file(
    'errors.json',
    JSON.stringify(
      session.logs.filter((log) => log.level === 'ERROR' || log.level === 'FATAL'),
      null,
      2
    )
  );
  root.file('crashes.json', JSON.stringify(session.crashes, null, 2));
  root.file('traces.json', JSON.stringify({ userJourneys: session.userJourneys ?? [], distributedTraces: session.distributedTraces ?? [], perfettoTrace: session.perfettoTrace ?? null }, null, 2));
  root.file('perfetto_trace.json', exportPerfettoChromeTraceJson(session));
  root.file(
    'events.json',
    JSON.stringify(
      { marks: session.marks, lifecycleEvents: session.lifecycleEvents ?? [], systemEvents: session.systemEvents ?? [], hardwareInteractions: session.hardwareInteractions ?? [] },
      null,
      2
    )
  );
  root.file('diagnostics.json', JSON.stringify({
    performanceScore: computeAppPerformanceScore(session),
    memoryLeak: detectMemoryLeak(session.metrics),
    incident: correlateIncidentTimeline(session.metrics, session.apis, session.logs, session.marks),
    sdkBudgets: evaluateSdkBudgets(session.sdks),
    apiPercentiles: computePercentiles(session.apis.map((a) => a.durationMs)),
  }, null, 2));

  const csvs = buildCsvBundle(session);
  const csvFolder = root.folder('csv');
  if (csvFolder) {
    for (const [name, content] of Object.entries(csvs)) {
      if (csvHasRows(content)) csvFolder.file(name, content);
    }
  }

  root.file('standalone_report.html', buildStandaloneHtmlReport(session, compareWith));
  root.file(
    'logs.txt',
    session.logs.map((l) => `[${l.timestamp}] [${l.level}] [${l.module}] (${l.threadId}/${l.traceId}) ${l.message}`).join('\n')
  );

  return zip.generateAsync({ type: 'blob' });
}

/** Base64 without spreading the whole buffer into one call, which overflows on a large session. */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 8192;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

export async function encryptSessionJson(plainJson: string, passphrase: string): Promise<string> {
  const enc = new TextEncoder();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  const aesKey = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  );
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, enc.encode(plainJson));
  const toB64 = bytesToBase64;
  return JSON.stringify(
    {
      format: 'mpidp-aes-gcm-v1',
      kdf: 'PBKDF2-SHA256',
      iterations: 100000,
      saltB64: toB64(salt),
      ivB64: toB64(iv),
      ciphertextB64: toB64(new Uint8Array(cipherBuf)),
    },
    null,
    2
  );
}

export function triggerDownload(filename: string, content: Blob | string, mimeType = 'text/plain;charset=utf-8'): void {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
