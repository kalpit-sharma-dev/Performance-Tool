import type {
  AlertEvent,
  AlertThresholdConfig,
  ApiTraceRecord,
  BookmarkMark,
  CorrelatedIncident,
  JourneyStepRecord,
  LogEntry,
  MemoryLeakAssessment,
  MetricPoint,
  PerformanceScoreWeights,
  SdkMetricRecord,
  SessionComparisonResult,
  SessionData,
  StorageDbQueryRecord,
} from './types';

export function formatOffsetTime(offsetMs: number): string {
  const safe = Math.max(0, Math.round(offsetMs));
  const totalSeconds = Math.floor(safe / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const ms = safe % 1000;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

export function sanitizeTelemetryText(input: string): { sanitized: string; maskedCount: number } {
  let maskedCount = 0;
  let out = input;

  const patterns: Array<[RegExp, string]> = [
    [/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED_TOKEN]'],
    [/(password|passwd|pwd|pin|otp|secret|api_key|apikey|token|authorization)\s*[:=]\s*(?!Bearer\b)["']?[^\s,"'&;]+["']?/gi, '$1=[REDACTED]'],
    [/\b(?:\d[ -]*?){13,19}\b/g, '[REDACTED_CARD]'],
    [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[REDACTED_EMAIL]'],
  ];

  for (const [regex, replacement] of patterns) {
    out = out.replace(regex, () => {
      maskedCount += 1;
      return replacement;
    });
  }

  return { sanitized: out, maskedCount };
}

export function computePercentiles(values: number[]): { p50: number; p90: number; p95: number; p99: number } {
  if (values.length === 0) {
    return { p50: 0, p90: 0, p95: 0, p99: 0 };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const pick = (p: number) => {
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return Number(sorted[idx].toFixed(1));
  };
  return {
    p50: pick(50),
    p90: pick(90),
    p95: pick(95),
    p99: pick(99),
  };
}

export function detectMemoryLeak(points: MetricPoint[]): MemoryLeakAssessment {
  const withMemory = points.filter((point): point is MetricPoint & { appMemoryMb: number } => point.appMemoryMb != null);
  if (withMemory.length < 4) {
    const mem = withMemory[0]?.appMemoryMb ?? 0;
    return {
      suspected: false,
      confidence: 'low',
      baselineMemoryMb: mem,
      currentMemoryMb: mem,
      peakMemoryMb: mem,
      netGrowthMb: 0,
      growthPercent: 0,
      slopeMbPerMin: 0,
      retainedObjectsCount: 0,
      suspectComponent: 'None detected',
      evidence: ['Insufficient samples (< 4 points) to establish baseline vs retention trend.'],
    };
  }

  const baselineSamples = withMemory.slice(0, Math.min(5, Math.floor(withMemory.length / 3)));
  const baselineMemoryMb = Number(
    (baselineSamples.reduce((acc, p) => acc + p.appMemoryMb, 0) / baselineSamples.length).toFixed(1)
  );
  const currentMemoryMb = Number(withMemory[withMemory.length - 1].appMemoryMb.toFixed(1));
  const peakMemoryMb = Number(Math.max(...withMemory.map((p) => p.appMemoryMb)).toFixed(1));
  const netGrowthMb = Number((currentMemoryMb - baselineMemoryMb).toFixed(1));
  const growthPercent = baselineMemoryMb > 0 ? Number(((netGrowthMb / baselineMemoryMb) * 100).toFixed(1)) : 0;

  // Linear regression slope (MB per minute)
  const firstOffset = withMemory[0].offsetMs;
  const xs = withMemory.map((p) => (p.offsetMs - firstOffset) / 60000);
  const ys = withMemory.map((p) => p.appMemoryMb);
  const meanX = xs.reduce((a, b) => a + b, 0) / xs.length;
  const meanY = ys.reduce((a, b) => a + b, 0) / ys.length;

  let num = 0;
  let den = 0;
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i] - meanX) * (ys[i] - meanY);
    den += (xs[i] - meanX) ** 2;
  }
  const spanMin = xs.length > 1 ? xs[xs.length - 1] - xs[0] : 0;
  const rawSlope = den > 0 ? num / den : 0;
  // A few seconds of samples turn a normal ramp into hundreds of MB/min. Withhold that rate.
  const slopeMbPerMin = spanMin >= 20 / 60 ? Number(rawSlope.toFixed(1)) : 0;

  // Check if later samples fail to return to baseline after GC
  const tailSamples = withMemory.slice(-Math.min(5, Math.floor(withMemory.length / 3)));
  const tailMin = Math.min(...tailSamples.map((p) => p.appMemoryMb));
  const failedReturn = tailMin > baselineMemoryMb * 1.12;
  const gcSamples = points.map((point) => point.gcCount).filter((value): value is number => value != null);
  const totalGc = gcSamples.reduce((acc, value) => acc + value, 0);
  const gcLabel = gcSamples.length === 0 ? 'GC counts were not collected' : `${totalGc} GC events`;

  const suspected = growthPercent >= 15 && failedReturn;
  const confidence: 'low' | 'moderate' | 'high' =
    suspected && growthPercent >= 30 && slopeMbPerMin >= 45
      ? 'high'
      : suspected
        ? 'moderate'
        : 'low';

  const evidence: string[] = [
    `Measured baseline PSS: ${baselineMemoryMb} MB -> current: ${currentMemoryMb} MB (${growthPercent >= 0 ? '+' : ''}${growthPercent}%).`,
    spanMin >= 20 / 60
      ? `Linear retention slope: ${slopeMbPerMin >= 0 ? '+' : ''}${slopeMbPerMin} MB/min across ${withMemory.length} samples.`
      : `Per-minute slope is withheld. These samples span ${(spanMin * 60).toFixed(0)}s, which is too short for a MB/min rate.`,
  ];

  if (tailMin <= baselineMemoryMb * 1.05) {
    evidence.push(`Tail minimum (${tailMin.toFixed(1)} MB) returned to the ${baselineMemoryMb} MB baseline after ${gcLabel}.`);
  } else if (failedReturn) {
    evidence.push(`Tail minimum (${tailMin.toFixed(1)} MB) stayed more than 12% above the ${baselineMemoryMb} MB baseline after ${gcLabel}.`);
  } else {
    evidence.push(`Tail minimum (${tailMin.toFixed(1)} MB) is above the ${baselineMemoryMb} MB baseline and under the 12% retention threshold after ${gcLabel}.`);
  }

  const lastPoint = points[points.length - 1];
  const viewCount = [...points].reverse().find((point) => point.viewCount != null)?.viewCount ?? null;
  if (viewCount != null) {
    evidence.push(`meminfo reported ${viewCount} View instances on the latest sample. That is a live object count, not a heap-dump retained set.`);
  }
  const suspectComponent =
    (lastPoint.nativeMemoryMb ?? 0) > (lastPoint.dalvikMemoryMb ?? 0)
      ? 'Latest sample: native heap is larger than the Java heap'
      : 'Latest sample: Java heap is larger than the native heap';

  return {
    suspected,
    confidence,
    baselineMemoryMb,
    currentMemoryMb,
    peakMemoryMb,
    netGrowthMb,
    growthPercent,
    slopeMbPerMin,
    retainedObjectsCount: viewCount ?? 0,
    suspectComponent: suspected ? suspectComponent : 'Nominal memory lifecycle',
    evidence,
  };
}

export interface SdkBudgetStatus {
  sdk: SdkMetricRecord;
  initPass: boolean;
  cpuPass: boolean;
  memoryPass: boolean;
  mainThreadPass: boolean;
  overallStatus: 'Pass' | 'Warning' | 'Breach';
}

export function evaluateSdkBudgets(sdks: SdkMetricRecord[]): SdkBudgetStatus[] {
  return sdks.map((sdk) => {
    const initPass = sdk.initDurationMs <= sdk.initBudgetMs;
    const cpuPass = sdk.cpuPercent <= sdk.cpuBudgetPercent;
    const memoryPass = sdk.memoryMb <= sdk.memoryBudgetMb;
    const mainThreadPass = sdk.mainThreadBlockMs <= sdk.mainThreadBlockBudgetMs;
    const failures = [initPass, cpuPass, memoryPass, mainThreadPass].filter((v) => !v).length;
    const overallStatus = failures === 0 ? 'Pass' : failures === 1 ? 'Warning' : 'Breach';
    return { sdk, initPass, cpuPass, memoryPass, mainThreadPass, overallStatus };
  });
}

export function evaluatePointAlerts(
  point: MetricPoint,
  baselineMemoryMb: number,
  thresholds: AlertThresholdConfig
): AlertEvent[] {
  const alerts: AlertEvent[] = [];

  if (point.appCpuPercent != null && point.appCpuPercent >= thresholds.appCpuCrit) {
    alerts.push({
      id: `ALT_CPU_${point.offsetMs}`,
      timestamp: point.timestamp,
      offsetMs: point.offsetMs,
      severity: 'critical',
      category: 'CPU',
      title: 'Critical App CPU saturation',
      metricValue: `${point.appCpuPercent.toFixed(1)}%`,
      thresholdValue: `>${thresholds.appCpuCrit}%`,
      relatedScreen: point.activeScreen,
      relatedTraceId: null,
      suggestedAction: 'Inspect UI thread hotspots and move synchronous parsing or SDK init off the main thread.',
      acknowledged: false,
    });
  } else if (point.appCpuPercent != null && point.appCpuPercent >= thresholds.appCpuWarn) {
    alerts.push({
      id: `ALT_CPU_${point.offsetMs}`,
      timestamp: point.timestamp,
      offsetMs: point.offsetMs,
      severity: 'warning',
      category: 'CPU',
      title: 'Elevated App CPU utilization',
      metricValue: `${point.appCpuPercent.toFixed(1)}%`,
      thresholdValue: `>${thresholds.appCpuWarn}%`,
      relatedScreen: point.activeScreen,
      relatedTraceId: null,
      suggestedAction: 'Review thread pool contention and background polling intervals.',
      acknowledged: false,
    });
  }

  const memGrowthPct = point.appMemoryMb != null && baselineMemoryMb > 0 ? ((point.appMemoryMb - baselineMemoryMb) / baselineMemoryMb) * 100 : 0;
  if (point.appMemoryMb != null && (point.appMemoryMb >= thresholds.appMemoryCritMb || memGrowthPct >= thresholds.memoryGrowthCritPct)) {
    alerts.push({
      id: `ALT_MEM_${point.offsetMs}`,
      timestamp: point.timestamp,
      offsetMs: point.offsetMs,
      severity: 'critical',
      category: 'Memory',
      title: 'Critical App Memory growth above baseline',
      metricValue: `${point.appMemoryMb.toFixed(0)} MB (+${memGrowthPct.toFixed(1)}%)`,
      thresholdValue: `>${thresholds.appMemoryCritMb} MB or +${thresholds.memoryGrowthCritPct}%`,
      relatedScreen: point.activeScreen,
      relatedTraceId: null,
      suggestedAction: 'Capture heap snapshot and check for retained Activity/ViewModel references.',
      acknowledged: false,
    });
  } else if (point.appMemoryMb != null && (point.appMemoryMb >= thresholds.appMemoryWarnMb || memGrowthPct >= thresholds.memoryGrowthWarnPct)) {
    alerts.push({
      id: `ALT_MEM_${point.offsetMs}`,
      timestamp: point.timestamp,
      offsetMs: point.offsetMs,
      severity: 'warning',
      category: 'Memory',
      title: 'Memory allocation warning',
      metricValue: `${point.appMemoryMb.toFixed(0)} MB (+${memGrowthPct.toFixed(1)}%)`,
      thresholdValue: `>${thresholds.appMemoryWarnMb} MB or +${thresholds.memoryGrowthWarnPct}%`,
      relatedScreen: point.activeScreen,
      relatedTraceId: null,
      suggestedAction: 'Monitor GC pause frequency and verify image/cache eviction.',
      acknowledged: false,
    });
  }

  if (point.fps != null && point.fps <= thresholds.fpsCrit) {
    alerts.push({
      id: `ALT_FPS_${point.offsetMs}`,
      timestamp: point.timestamp,
      offsetMs: point.offsetMs,
      severity: 'critical',
      category: 'Render',
      title: 'Severe UI frame drop / jank',
      metricValue: `${point.fps.toFixed(0)} FPS${point.renderJanks == null ? '' : ` (${point.renderJanks} janks)`}`,
      thresholdValue: `<${thresholds.fpsCrit} FPS`,
      relatedScreen: point.activeScreen,
      relatedTraceId: null,
      suggestedAction: 'Check layout measure/draw time and synchronous animations on UI thread.',
      acknowledged: false,
    });
  } else if (point.fps != null && point.fps <= thresholds.fpsWarn) {
    alerts.push({
      id: `ALT_FPS_${point.offsetMs}`,
      timestamp: point.timestamp,
      offsetMs: point.offsetMs,
      severity: 'warning',
      category: 'Render',
      title: 'Sub-optimal UI frame rate',
      metricValue: `${point.fps.toFixed(0)} FPS`,
      thresholdValue: `<${thresholds.fpsWarn} FPS`,
      relatedScreen: point.activeScreen,
      relatedTraceId: null,
      suggestedAction: 'Profile overdraw and reduce nested view hierarchies.',
      acknowledged: false,
    });
  }

  if (point.thermalState === 'serious' || point.thermalState === 'critical') {
    alerts.push({
      id: `ALT_THM_${point.offsetMs}`,
      timestamp: point.timestamp,
      offsetMs: point.offsetMs,
      severity: point.thermalState === 'critical' ? 'critical' : 'warning',
      category: 'Thermal',
      title: `Device thermal throttling (${point.thermalState})`,
      metricValue: point.batteryTempC == null ? 'UNAVAIL' : `${point.batteryTempC.toFixed(1)} °C`,
      thresholdValue: 'Thermal nominal',
      relatedScreen: point.activeScreen,
      relatedTraceId: null,
      suggestedAction: 'Temperature left the nominal band. These counters do not attribute the heat to a component.',
      acknowledged: false,
    });
  }

  return alerts;
}

export function correlateIncidentTimeline(
  points: MetricPoint[],
  apis: ApiTraceRecord[],
  logs: LogEntry[],
  marks: BookmarkMark[]
): CorrelatedIncident | null {
  if (points.length === 0) return null;

  const baselineMem = points.find((point) => point.appMemoryMb != null)?.appMemoryMb ?? 0;
  const worthReporting = points.some(
    (point) =>
      (point.appCpuPercent != null && point.appCpuPercent >= 70) ||
      (point.fps != null && point.fps < 40) ||
      (point.renderJanks != null && point.renderJanks > 8) ||
      (point.appMemoryMb != null && point.appMemoryMb - baselineMem >= 80)
  );
  if (!worthReporting) return null;

  const cpuOf = (point: MetricPoint) => point.appCpuPercent ?? -1;
  let peakPoint = points[0];
  for (const p of points) {
    const jankier = p.fps != null && p.fps < 15 && (p.renderJanks ?? -1) > (peakPoint.renderJanks ?? -1);
    if (cpuOf(p) > cpuOf(peakPoint) || jankier) peakPoint = p;
  }

  const slowApi = [...apis].sort((a, b) => b.durationMs - a.durationMs)[0];
  const nearbyErr = logs.find((l) => l.level === 'ERROR' || l.level === 'FATAL' || l.level === 'WARN');
  const nearbyMark = marks[0];

  const steps: CorrelatedIncident['timelineSteps'] = [];
  if (nearbyMark) {
    steps.push({
      offsetMs: nearbyMark.offsetMs,
      timeLabel: formatOffsetTime(nearbyMark.offsetMs),
      event: `${nearbyMark.label} (${nearbyMark.note})`,
      category: 'screen',
    });
  }

  steps.push({
    offsetMs: peakPoint.offsetMs,
    timeLabel: formatOffsetTime(peakPoint.offsetMs),
    event: `App CPU ${peakPoint.appCpuPercent == null ? 'uncollected' : `${peakPoint.appCpuPercent.toFixed(1)}%`} · Memory ${peakPoint.appMemoryMb == null ? 'uncollected' : `${peakPoint.appMemoryMb.toFixed(0)} MB (+${Math.max(0, peakPoint.appMemoryMb - baselineMem).toFixed(0)} MB)`} on ${peakPoint.activeScreen}`,
    category: 'cpu',
  });

  if (slowApi) {
    steps.push({
      offsetMs: slowApi.offsetMs,
      timeLabel: formatOffsetTime(slowApi.offsetMs),
      event: `${slowApi.method} ${slowApi.endpoint} took ${slowApi.durationMs} ms${slowApi.status == null ? '' : ` (HTTP ${slowApi.status})`}`,
      category: 'api',
    });
  }

  const worstRender = [...points].sort((a, b) => (b.renderJanks ?? -1) - (a.renderJanks ?? -1))[0];
  if (worstRender && worstRender.renderJanks != null && worstRender.renderJanks > 10) {
    steps.push({
      offsetMs: worstRender.offsetMs,
      timeLabel: formatOffsetTime(worstRender.offsetMs),
      event: `UI rendering stalled: ${worstRender.fps == null ? 'FPS uncollected' : `${worstRender.fps.toFixed(0)} FPS`}, ${worstRender.renderJanks} janks (Animations ${worstRender.animationsMs == null ? 'UNAVAIL' : `${worstRender.animationsMs.toFixed(0)} ms`})`,
      category: 'render',
    });
  }

  steps.sort((a, b) => a.offsetMs - b.offsetMs);

  const measuredFacts = [
    `Measured peak App CPU of ${peakPoint.appCpuPercent == null ? 'uncollected' : `${peakPoint.appCpuPercent.toFixed(1)}%`} with ${peakPoint.threads == null ? 'thread count unavailable' : `${peakPoint.threads} active threads`}.`,
    `Measured memory delta of ${peakPoint.appMemoryMb == null ? 'uncollected' : `+${Math.max(0, peakPoint.appMemoryMb - baselineMem).toFixed(0)} MB`} from session start.`,
    slowApi
      ? `Measured ${slowApi.endpoint} latency at ${slowApi.durationMs} ms on ${slowApi.networkType}.`
      : 'No API timeouts recorded in this window.',
    worstRender?.renderJanks != null
      ? `Measured ${worstRender.renderJanks} dropped frames (${worstRender.fps == null ? 'FPS uncollected' : `${worstRender.fps.toFixed(0)} FPS`}) during ${worstRender.activeScreen}.`
      : 'Frame jank counts were not collected.',
  ];

  const cpuHot = peakPoint.appCpuPercent != null && peakPoint.appCpuPercent >= 70;
  const janky = worstRender != null && ((worstRender.renderJanks != null && worstRender.renderJanks > 8) || (worstRender.fps != null && worstRender.fps < 40));
  const memGrowthMb = peakPoint.appMemoryMb == null ? 0 : Math.max(0, peakPoint.appMemoryMb - baselineMem);
  const summaryParts = [
    cpuHot ? `CPU reached ${peakPoint.appCpuPercent?.toFixed(1)}%` : null,
    memGrowthMb >= 80 ? `memory grew ${memGrowthMb.toFixed(0)} MB` : null,
    janky ? `${worstRender.renderJanks ?? 'N/A'} janks at ${worstRender.fps == null ? 'N/A' : worstRender.fps.toFixed(0)} FPS` : null,
    slowApi ? `${slowApi.method} ${slowApi.endpoint} took ${slowApi.durationMs} ms` : null,
  ].filter((part): part is string => part != null);

  const suspectedCause = nearbyErr
    ? `A ${nearbyErr.level} log from ${nearbyErr.module} is in this window. The collector does not have a method stack for it.`
    : slowApi
      ? `${slowApi.method} ${slowApi.endpoint} is the slowest logged call in this window (${slowApi.durationMs} ms).`
      : `The samples crossed a threshold on ${peakPoint.activeScreen}. No method stack was captured, so the cause is not identified.`;

  const recommendations = [
    cpuHot ? `Inspect the main thread while ${peakPoint.activeScreen} is in front. CPU reached ${peakPoint.appCpuPercent?.toFixed(1)}%.` : null,
    janky ? `Open the frame stats for ${worstRender.activeScreen}: ${worstRender.renderJanks ?? 'N/A'} janks at ${worstRender.fps == null ? 'N/A' : worstRender.fps.toFixed(0)} FPS.` : null,
    memGrowthMb >= 80 ? `Memory is ${memGrowthMb.toFixed(0)} MB above the first sample. This session does not include a heap dump.` : null,
    slowApi ? `Review ${slowApi.method} ${slowApi.endpoint} (${slowApi.durationMs} ms).` : null,
  ].filter((part): part is string => part != null);

  return {
    id: `INC_${peakPoint.offsetMs}`,
    title: `Correlated Bottleneck on ${peakPoint.activeScreen}`,
    severity: (peakPoint.appCpuPercent != null && peakPoint.appCpuPercent > 85) || (worstRender?.fps != null && worstRender.fps < 25) ? 'critical' : 'warning',
    summary: summaryParts.length > 0 ? `${summaryParts.join('; ')} on ${peakPoint.activeScreen}.` : `Samples on ${peakPoint.activeScreen} crossed a threshold.`,
    measuredFacts,
    suspectedCause,
    recommendation: recommendations.join(' ') || 'Review the measured timeline. No further cause was captured.',
    timelineSteps: steps,
  };
}

export function compareSessions(baseline: SessionData, current: SessionData): SessionComparisonResult {
  const mean = (values: Array<number | null>): number | null => {
    const present = values.filter((value): value is number => value != null && Number.isFinite(value));
    return present.length ? Number((present.reduce((sum, value) => sum + value, 0) / present.length).toFixed(1)) : null;
  };
  const total = (values: Array<number | null>): number | null => {
    const present = values.filter((value): value is number => value != null && Number.isFinite(value));
    return present.length ? present.reduce((sum, value) => sum + value, 0) : null;
  };

  const baseCpu = mean(baseline.metrics.map((m) => m.appCpuPercent));
  const currCpu = mean(current.metrics.map((m) => m.appCpuPercent));

  const baseMem = mean(baseline.metrics.map((m) => m.appMemoryMb));
  const currMem = mean(current.metrics.map((m) => m.appMemoryMb));

  const baseFps = mean(baseline.metrics.map((m) => m.fps));
  const currFps = mean(current.metrics.map((m) => m.fps));

  const baseJank = total(baseline.metrics.map((m) => m.renderJanks));
  const currJank = total(current.metrics.map((m) => m.renderJanks));

  const baseApiP95 = computePercentiles(baseline.apis.map((a) => a.durationMs)).p95;
  const currApiP95 = computePercentiles(current.apis.map((a) => a.durationMs)).p95;

  const baseEnergy = mean(baseline.metrics.map((m) => m.devicePowerMw ?? null));
  const currEnergy = mean(current.metrics.map((m) => m.devicePowerMw ?? null));

  const buildRow = (
    label: string,
    unit: string,
    b: number,
    c: number,
    higherIsBetter: boolean
  ) => {
    const delta = Number((c - b).toFixed(1));
    const deltaPct = b !== 0 ? Number(((delta / b) * 100).toFixed(1)) : 0;
    let verdict: 'improved' | 'regressed' | 'neutral' = 'neutral';
    if (Math.abs(deltaPct) >= 3) {
      const isBetter = higherIsBetter ? delta > 0 : delta < 0;
      verdict = isBetter ? 'improved' : 'regressed';
    }
    return { label, unit, baselineValue: b, currentValue: c, delta, deltaPct, higherIsBetter, verdict };
  };

  return {
    baselineId: baseline.sessionId,
    currentId: current.sessionId,
    baselineLabel: `${baseline.application.appName} v${baseline.application.version} (${baseline.device.model})`,
    currentLabel: `${current.application.appName} v${current.application.version} (${current.device.model})`,
    metrics: [
      ...(baseCpu != null && currCpu != null ? [buildRow('Avg App CPU', '%', baseCpu, currCpu, false)] : []),
      ...(baseMem != null && currMem != null ? [buildRow('Avg App Memory (PSS)', 'MB', baseMem, currMem, false)] : []),
      ...(baseline.application.coldStartMs != null && current.application.coldStartMs != null
        ? [buildRow('Cold App Launch', 'ms', baseline.application.coldStartMs, current.application.coldStartMs, false)]
        : []),
      ...(baseFps != null && currFps != null ? [buildRow('Average Frame Rate', 'FPS', baseFps, currFps, true)] : []),
      ...(baseJank != null && currJank != null ? [buildRow('Total Render Janks', 'frames', baseJank, currJank, false)] : []),
      ...(baseline.apis.length > 0 && current.apis.length > 0
        ? [buildRow('API P95 Latency', 'ms', baseApiP95, currApiP95, false)]
        : []),
      ...(baseEnergy != null && currEnergy != null ? [buildRow('Avg Device Power', 'mW', baseEnergy, currEnergy, false)] : []),
      buildRow('Recorded Crashes / ANRs', 'count', baseline.crashes.length, current.crashes.length, false),
    ],
  };
}

export interface StorageQueryStats {
  totalOps: number;
  slowQueriesCount: number;
  errorQueriesCount: number;
  avgDurationMs: number;
  p95DurationMs: number;
}

export function summarizeStorageQueries(queries: StorageDbQueryRecord[]): StorageQueryStats {
  if (queries.length === 0) {
    return { totalOps: 0, slowQueriesCount: 0, errorQueriesCount: 0, avgDurationMs: 0, p95DurationMs: 0 };
  }
  const slowQueriesCount = queries.filter((q) => q.status === 'slow' || q.durationMs >= 50).length;
  const errorQueriesCount = queries.filter((q) => q.status === 'error').length;
  const avgDurationMs = Number((queries.reduce((sum, q) => sum + q.durationMs, 0) / queries.length).toFixed(1));
  const p95DurationMs = computePercentiles(queries.map((q) => q.durationMs)).p95;
  return {
    totalOps: queries.length,
    slowQueriesCount,
    errorQueriesCount,
    avgDurationMs,
    p95DurationMs,
  };
}

export interface UserJourneyAnalysis {
  journeyName: string;
  totalDurationMs: number;
  frontendDurationMs: number | null;
  backendDurationMs: number | null;
  failedStepsCount: number;
  degradedStepsCount: number;
  bottleneckStep: JourneyStepRecord | null;
}

export function analyzeUserJourney(steps: JourneyStepRecord[]): UserJourneyAnalysis | null {
  if (steps.length === 0) return null;
  const totalDurationMs = steps.reduce((s, step) => s + step.durationMs, 0);
  const frontendValues = steps.map((step) => step.frontendMs).filter((value): value is number => value != null);
  const frontendDurationMs = frontendValues.length ? frontendValues.reduce((s, value) => s + value, 0) : null;
  const backendValues = steps.map((step) => step.backendMs).filter((value): value is number => value != null);
  const backendDurationMs = backendValues.length ? backendValues.reduce((s, value) => s + value, 0) : null;
  const failedStepsCount = steps.filter((s) => s.status === 'failed').length;
  const degradedStepsCount = steps.filter((s) => s.status === 'degraded').length;
  const bottleneckStep = [...steps].sort((a, b) => b.durationMs - a.durationMs)[0] ?? null;
  return {
    journeyName: steps[0].journeyName,
    totalDurationMs,
    frontendDurationMs,
    backendDurationMs,
    failedStepsCount,
    degradedStepsCount,
    bottleneckStep,
  };
}

export interface PerformanceScoreResult {
  score: number | null;
  grade: 'Good' | 'Fair' | 'Poor' | 'N/A';
  breakdown: {
    cpuScore: number | null;
    memoryScore: number | null;
    renderScore: number | null;
    networkScore: number | null;
    stabilityScore: number;
  };
}

export const DEFAULT_SCORE_WEIGHTS: PerformanceScoreWeights = {
  cpuWeight: 20,
  memoryWeight: 20,
  renderWeight: 25,
  networkWeight: 20,
  stabilityWeight: 15,
};

export function computeAppPerformanceScore(
  session: SessionData,
  weights: PerformanceScoreWeights = DEFAULT_SCORE_WEIGHTS
): PerformanceScoreResult {
  const pts = session.metrics;
  if (pts.length === 0) {
    return {
      score: null,
      grade: 'N/A',
      breakdown: { cpuScore: null, memoryScore: null, renderScore: null, networkScore: null, stabilityScore: 0 },
    };
  }
  const present = (values: Array<number | null>) => values.filter((value): value is number => value != null && Number.isFinite(value));
  const cpuSamples = present(pts.map((p) => p.appCpuPercent));
  const memSamples = present(pts.map((p) => p.appMemoryMb));
  const fpsSamples = present(pts.map((p) => p.fps));
  const avgCpu = cpuSamples.length ? cpuSamples.reduce((sum, value) => sum + value, 0) / cpuSamples.length : null;
  const peakMem = memSamples.length ? Math.max(...memSamples) : null;
  const avgFps = fpsSamples.length ? fpsSamples.reduce((sum, value) => sum + value, 0) / fpsSamples.length : null;
  const hasApiSamples = session.apis.length > 0;
  const apiP95 = hasApiSamples ? computePercentiles(session.apis.map((a) => a.durationMs)).p95 : 0;

  const cpuScore = avgCpu == null ? null : Math.max(0, Math.min(100, Math.round(100 - Math.max(0, avgCpu - 20) * 1.1)));
  const memoryScore = peakMem == null ? null : Math.max(0, Math.min(100, Math.round(100 - Math.max(0, peakMem - 350) * 0.14)));
  const renderScore = avgFps == null ? null : Math.max(0, Math.min(100, Math.round((avgFps / 60) * 100)));
  const networkScore = hasApiSamples
    ? Math.max(0, Math.min(100, Math.round(100 - Math.max(0, apiP95 - 500) * 0.018)))
    : null;
  const stabilityScore = Math.max(0, 100 - session.crashes.length * 35);
  const cpuWeight = cpuScore == null ? 0 : weights.cpuWeight;
  const memoryWeight = memoryScore == null ? 0 : weights.memoryWeight;
  const renderWeight = renderScore == null ? 0 : weights.renderWeight;
  const networkWeight = networkScore == null ? 0 : weights.networkWeight;

  const totalW = Math.max(1, cpuWeight + memoryWeight + renderWeight + networkWeight + weights.stabilityWeight);

  const weighted =
    ((cpuScore ?? 0) * cpuWeight +
      (memoryScore ?? 0) * memoryWeight +
      (renderScore ?? 0) * renderWeight +
      (networkScore ?? 0) * networkWeight +
      stabilityScore * weights.stabilityWeight) /
    totalW;

  const score = Math.round(weighted);
  const grade: PerformanceScoreResult['grade'] = score >= 80 ? 'Good' : score >= 60 ? 'Fair' : 'Poor';

  return {
    score,
    grade,
    breakdown: { cpuScore, memoryScore, renderScore, networkScore, stabilityScore },
  };
}

export function filterSessionsByRetention(
  sessions: SessionData[],
  retentionDays: number,
  referenceNowIso = new Date().toISOString()
): { kept: SessionData[]; purgedIds: string[] } {
  const cutoffMs = Date.parse(referenceNowIso) - Math.max(1, retentionDays) * 86400 * 1000;
  const kept: SessionData[] = [];
  const purgedIds: string[] = [];
  for (const s of sessions) {
    const ts = Date.parse(s.startTime);
    if (Number.isFinite(ts) && ts < cutoffMs) {
      purgedIds.push(s.sessionId);
    } else {
      kept.push(s);
    }
  }
  return { kept, purgedIds };
}


