import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeUserJourney,
  compareSessions,
  computeAppPerformanceScore,
  computePercentiles,
  correlateIncidentTimeline,
  detectMemoryLeak,
  evaluatePointAlerts,
  evaluateSdkBudgets,
  filterSessionsByRetention,
  formatOffsetTime,
  sanitizeTelemetryText,
  summarizeStorageQueries,
} from './analytics';
import {
  executePerfettoSql,
  exportPerfettoChromeTraceJson,
  generatePerfettoTraceForScenario,
} from './perfetto';
import { SEED_DEVICES, SEED_SESSIONS } from './seedSessions';
import type { AlertThresholdConfig, MetricPoint, SdkMetricRecord, SessionData } from './types';

function makePoint(overrides: Partial<MetricPoint> = {}): MetricPoint {
  return {
    timestamp: '2026-12-17T10:00:00Z',
    offsetMs: 0,
    appCpuPercent: 20,
    deviceCpuPercent: 40,
    threads: 110,
    appMemoryMb: 320,
    deviceMemoryMb: 4800,
    dalvikMemoryMb: 180,
    nativeMemoryMb: 140,
    heapUsedMb: 160,
    heapAllocatedMb: 240,
    gcCount: 1,
    gcPauseMs: 4,
    fps: 59,
    renderJanks: 1,
    layoutMeasureMs: 4,
    drawTimeMs: 3,
    inputEventsMs: 2,
    animationsMs: 6,
    networkUploadKb: 12,
    networkDownloadKb: 64,
    energyScore: 65,
    batteryPercent: 84,
    batteryTempC: 31.2,
    thermalState: 'nominal',
    chargingState: 'discharging',
    networkType: 'Wi-Fi',
    networkSpeedMbps: 85,
    activeScreen: 'Dashboard',
    ...overrides,
  };
}

test('formatOffsetTime formats millisecond offsets into HH:MM:SS.mmm', () => {
  assert.equal(formatOffsetTime(0), '00:00:00.000');
  assert.equal(formatOffsetTime(87850), '00:01:27.850');
  assert.equal(formatOffsetTime(3661005), '01:01:01.005');
});

test('sanitizeTelemetryText redacts bearer tokens, passwords, OTPs, emails, and preserves hashuserid', () => {
  const raw = 'hashuserid=usr_hash_98f2a1 Authorization: Bearer eyJhbGciOiJIUzI1NiJ9 password=supersecret otp=482910 user=dev@bank.com';
  const { sanitized, maskedCount } = sanitizeTelemetryText(raw);
  assert.ok(sanitized.includes('hashuserid=usr_hash_98f2a1'));
  assert.ok(!sanitized.includes('eyJhbGciOiJIUzI1NiJ9'));
  assert.ok(!sanitized.includes('supersecret'));
  assert.ok(!sanitized.includes('482910'));
  assert.ok(!sanitized.includes('dev@bank.com'));
  assert.equal(maskedCount, 4);
});

test('computePercentiles calculates P50, P90, P95, P99 accurately', () => {
  const sample = [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000];
  const p = computePercentiles(sample);
  assert.equal(p.p50, 500);
  assert.equal(p.p90, 900);
  assert.equal(p.p95, 1000);
  assert.equal(p.p99, 1000);
});

test('detectMemoryLeak flags monotonic memory growth that fails to return to baseline', () => {
  const points = [
    makePoint({ offsetMs: 0, appMemoryMb: 300 }),
    makePoint({ offsetMs: 10000, appMemoryMb: 315 }),
    makePoint({ offsetMs: 20000, appMemoryMb: 345 }),
    makePoint({ offsetMs: 30000, appMemoryMb: 390 }),
    makePoint({ offsetMs: 40000, appMemoryMb: 440 }),
    makePoint({ offsetMs: 50000, appMemoryMb: 495 }),
    makePoint({ offsetMs: 60000, appMemoryMb: 550 }),
    makePoint({ offsetMs: 70000, appMemoryMb: 605 }),
  ];
  const result = detectMemoryLeak(points);
  assert.equal(result.suspected, true);
  assert.equal(result.confidence, 'high');
  assert.ok(result.netGrowthMb > 200);
  assert.ok(result.slopeMbPerMin > 100);
});

test('detectMemoryLeak does not treat a short rise that returns to baseline as a leak', () => {
  const wave = [371, 391, 411, 441, 421, 391, 371, 381];
  const points = wave.map((appMemoryMb, index) => makePoint({ offsetMs: index * 1000, appMemoryMb }));
  const result = detectMemoryLeak(points);
  assert.equal(result.suspected, false);
  assert.equal(result.slopeMbPerMin, 0);
  assert.equal(result.retainedObjectsCount, 0);
  assert.ok(result.evidence.some((line) => line.includes('withheld')));
});

test('detectMemoryLeak clears stable memory workloads', () => {
  const points = [
    makePoint({ offsetMs: 0, appMemoryMb: 310 }),
    makePoint({ offsetMs: 15000, appMemoryMb: 335 }),
    makePoint({ offsetMs: 30000, appMemoryMb: 318 }),
    makePoint({ offsetMs: 45000, appMemoryMb: 312 }),
    makePoint({ offsetMs: 60000, appMemoryMb: 314 }),
  ];
  const result = detectMemoryLeak(points);
  assert.equal(result.suspected, false);
});

test('evaluateSdkBudgets distinguishes Pass and Breach against Lookout/RASP/BioCatch thresholds', () => {
  const sdks: SdkMetricRecord[] = [
    {
      id: 'lookout',
      sdkName: 'Lookout SDK',
      category: 'Security',
      initDurationMs: 82,
      initBudgetMs: 100,
      avgCallMs: 12,
      cpuPercent: 0.7,
      cpuBudgetPercent: 1.0,
      memoryMb: 21,
      memoryBudgetMb: 25,
      mainThreadBlockMs: 0,
      mainThreadBlockBudgetMs: 0,
      callbacksCount: 14,
      errorsCount: 0,
      mode: 'Async',
    },
    {
      id: 'rasp',
      sdkName: 'RASP SDK',
      category: 'Protection',
      initDurationMs: 112,
      initBudgetMs: 80,
      avgCallMs: 18,
      cpuPercent: 2.4,
      cpuBudgetPercent: 1.5,
      memoryMb: 19,
      memoryBudgetMb: 20,
      mainThreadBlockMs: 14,
      mainThreadBlockBudgetMs: 0,
      callbacksCount: 22,
      errorsCount: 1,
      mode: 'Async',
    },
  ];
  const res = evaluateSdkBudgets(sdks);
  assert.equal(res[0].overallStatus, 'Pass');
  assert.equal(res[1].overallStatus, 'Breach');
});

test('evaluatePointAlerts triggers critical CPU and FPS alerts when thresholds are exceeded', () => {
  const thresholds: AlertThresholdConfig = {
    appCpuWarn: 60,
    appCpuCrit: 85,
    appMemoryWarnMb: 500,
    appMemoryCritMb: 800,
    memoryGrowthWarnPct: 10,
    memoryGrowthCritPct: 25,
    apiLatencyWarnMs: 2000,
    apiLatencyCritMs: 5000,
    screenLoadWarnMs: 2000,
    screenLoadCritMs: 4000,
    fpsWarn: 50,
    fpsCrit: 30,
    errorRateWarnPct: 2,
    errorRateCritPct: 5,
  };
  const alerts = evaluatePointAlerts(makePoint({ offsetMs: 11545, appCpuPercent: 289, fps: 20, renderJanks: 46 }), 350, thresholds);
  assert.ok(alerts.some((a) => a.category === 'CPU' && a.severity === 'critical'));
  assert.ok(alerts.some((a) => a.category === 'Render' && a.severity === 'critical'));
});

test('correlateIncidentTimeline links screen, CPU, API, and UI jank into one incident', () => {
  const points = [
    makePoint({ offsetMs: 1000, appCpuPercent: 22, appMemoryMb: 320 }),
    makePoint({ offsetMs: 11545, appCpuPercent: 289, appMemoryMb: 735, fps: 20, renderJanks: 46, activeScreen: 'Dashboard' }),
  ];
  const incident = correlateIncidentTimeline(
    points,
    [
      {
        id: 'api1',
        timestamp: '2026-12-17T10:00:12Z',
        offsetMs: 12000,
        endpoint: '/api/v2/accounts/summary',
        method: 'GET',
        category: 'Dashboard',
        durationMs: 3420,
        dnsMs: 18,
        tlsMs: 44,
        ttfbMs: 3180,
        status: 200,
        reqBytes: 420,
        resBytes: 98400,
        screen: 'Dashboard',
        traceId: 'tr_01',
        retryCount: 0,
        failureReason: null,
        networkType: '5G',
      },
    ],
    [],
    [{ id: 'm1', timestamp: '2026-12-17T10:00:01Z', offsetMs: 1000, label: 'Dashboard Opened', category: 'journey', note: 'NLI -> Dashboard' }]
  );
  assert.ok(incident !== null);
  assert.equal(incident.severity, 'critical');
  assert.equal(incident.timelineSteps.length, 4);
});

test('compareSessions identifies regressions and improvements between releases', () => {
  const baseSession = {
    sessionId: 'S1',
    application: { appName: 'BankApp', version: '5.1.0', coldStartMs: 1100 },
    device: { model: 'Pixel 9 Pro' },
    metrics: [makePoint({ appCpuPercent: 24, appMemoryMb: 350, fps: 58, renderJanks: 2, energyScore: 80 })],
    apis: [{ durationMs: 420 }],
    crashes: [],
  } as unknown as SessionData;

  const currSession = {
    sessionId: 'S2',
    application: { appName: 'BankApp', version: '5.2.0', coldStartMs: 1450 },
    device: { model: 'Pixel 9 Pro' },
    metrics: [makePoint({ appCpuPercent: 48, appMemoryMb: 520, fps: 42, renderJanks: 18, energyScore: 160 })],
    apis: [{ durationMs: 1200 }],
    crashes: [{ id: 'c1' }],
  } as unknown as SessionData;

  const diff = compareSessions(baseSession, currSession);
  const cpuRow = diff.metrics.find((m) => m.label === 'Avg App CPU');
  assert.equal(cpuRow?.verdict, 'regressed');
  assert.equal(diff.metrics.some((row) => row.label === 'API P95 Latency'), true);
});

test('compareSessions leaves out API latency when either session logged no calls', () => {
  const baseSession = {
    sessionId: 'S1',
    application: { appName: 'BankApp', version: '5.1.0', coldStartMs: null },
    device: { model: 'Pixel 9 Pro' },
    metrics: [makePoint({ appCpuPercent: 24, appMemoryMb: 350, fps: 58, renderJanks: 2 })],
    apis: [],
    crashes: [],
  } as unknown as SessionData;
  const currSession = {
    sessionId: 'S2',
    application: { appName: 'BankApp', version: '5.2.0', coldStartMs: 900 },
    device: { model: 'Pixel 9 Pro' },
    metrics: [makePoint({ appCpuPercent: 20, appMemoryMb: 340, fps: 59, renderJanks: 1 })],
    apis: [{ durationMs: 180 }],
    crashes: [],
  } as unknown as SessionData;
  const diff = compareSessions(baseSession, currSession);
  assert.equal(diff.metrics.some((row) => row.label === 'API P95 Latency'), false);
  assert.equal(diff.metrics.some((row) => row.label === 'Cold App Launch'), false);
});

test('summarizeStorageQueries counts slow/errored queries and computes latency stats', () => {
  const stats = summarizeStorageQueries([
    {
      id: 'q1',
      timestamp: '2026-12-17T10:00:01Z',
      offsetMs: 1000,
      engine: 'SQLite',
      operation: 'SELECT',
      target: 'accounts',
      durationMs: 12,
      rowsOrBytes: '8 rows',
      screen: 'Dashboard',
      status: 'ok',
      errorMessage: null,
    },
    {
      id: 'q2',
      timestamp: '2026-12-17T10:00:02Z',
      offsetMs: 2000,
      engine: 'Room',
      operation: 'TRANSACTION',
      target: 'ledger_cache',
      durationMs: 148,
      rowsOrBytes: '420 rows',
      screen: 'Account Details',
      status: 'slow',
      errorMessage: null,
    },
  ]);
  assert.equal(stats.totalOps, 2);
  assert.equal(stats.slowQueriesCount, 1);
  assert.equal(stats.avgDurationMs, 80);
});

test('analyzeUserJourney sums end-to-end duration and finds bottleneck step', () => {
  const summary = analyzeUserJourney([
    {
      id: 'j1',
      journeyName: 'Banking Flow',
      stepOrder: 1,
      stepName: 'Login',
      screen: 'Login',
      offsetMs: 1000,
      durationMs: 800,
      frontendMs: 200,
      backendMs: 600,
      apiEndpoint: '/login',
      traceId: 't1',
      status: 'completed',
      bottleneckNote: null,
    },
    {
      id: 'j2',
      journeyName: 'Banking Flow',
      stepOrder: 2,
      stepName: 'Fund Transfer',
      screen: 'Fund Transfer',
      offsetMs: 5000,
      durationMs: 5600,
      frontendMs: 420,
      backendMs: 5180,
      apiEndpoint: '/transfer',
      traceId: 't2',
      status: 'failed',
      bottleneckNote: 'HTTP 504',
    },
  ]);
  assert.ok(summary !== null);
  assert.equal(summary.totalDurationMs, 6400);
  assert.equal(summary.failedStepsCount, 1);
  assert.equal(summary.bottleneckStep?.stepName, 'Fund Transfer');
});

test('computeAppPerformanceScore produces lower score for degraded sessions and honors custom weights', () => {
  const healthy = {
    metrics: [makePoint({ appCpuPercent: 18, appMemoryMb: 310, fps: 59 })],
    apis: [{ durationMs: 320 }],
    crashes: [],
  } as unknown as SessionData;
  const degraded = {
    metrics: [makePoint({ appCpuPercent: 95, appMemoryMb: 820, fps: 22 })],
    apis: [{ durationMs: 5200 }],
    crashes: [{ id: 'c1' }],
  } as unknown as SessionData;

  const hScore = computeAppPerformanceScore(healthy);
  const dScore = computeAppPerformanceScore(degraded);
  assert.ok(hScore.score != null && hScore.score >= 85);
  assert.equal(hScore.grade, 'Good');
  assert.ok(dScore.score != null && dScore.score < 50);
  assert.equal(dScore.grade, 'Poor');

  const empty = computeAppPerformanceScore({ metrics: [], apis: [], crashes: [] } as unknown as SessionData);
  assert.equal(empty.score, null);
  assert.equal(empty.grade, 'N/A');

  const noApis = computeAppPerformanceScore({
    metrics: [makePoint({ appCpuPercent: 18, appMemoryMb: 310, fps: 59 })],
    apis: [],
    crashes: [],
  } as unknown as SessionData);
  assert.equal(noApis.breakdown.networkScore, null);
  assert.ok(noApis.score != null && noApis.score >= 85);
});

test('correlateIncidentTimeline stays quiet when samples stay inside normal bounds', () => {
  const calm = correlateIncidentTimeline(
    [
      makePoint({ offsetMs: 0, appCpuPercent: 18, fps: 60, renderJanks: 0, appMemoryMb: 320 }),
      makePoint({ offsetMs: 1000, appCpuPercent: 24, fps: 58, renderJanks: 1, appMemoryMb: 328 }),
    ],
    [],
    [],
    []
  );
  assert.equal(calm, null);
});

test('chrome trace export does not invent events when the session has no trace', () => {
  const exported = JSON.parse(
    exportPerfettoChromeTraceJson({ perfettoTrace: undefined, application: { pid: 1 } } as unknown as SessionData)
  ) as { traceEvents: unknown[]; note?: string };
  assert.equal(exported.traceEvents.length, 0);
  assert.match(exported.note ?? '', /not a device capture/);
});

test('filterSessionsByRetention removes sessions older than retentionDays', () => {
  const sOld = { sessionId: 'OLD', startTime: '2026-10-01T00:00:00Z' } as SessionData;
  const sNew = { sessionId: 'NEW', startTime: '2026-12-16T00:00:00Z' } as SessionData;
  const res = filterSessionsByRetention([sOld, sNew], 30, '2026-12-17T00:00:00Z');
  assert.deepEqual(res.purgedIds, ['OLD']);
  assert.equal(res.kept.length, 1);
});

test('Perfetto trace generator & SQL engine work across Android and iOS scenarios', () => {
  const androidTrace = generatePerfettoTraceForScenario(SEED_DEVICES[0], 'All Scenarios (Full Capture)', 'com.finbank.mobile', '5.2.0');
  const iosTrace = generatePerfettoTraceForScenario(SEED_DEVICES[2], 'UI Jank & 120Hz VSync', 'com.finbank.ios', '5.2.0');
  assert.ok(androidTrace.engine.includes('Perfetto'));
  assert.ok(iosTrace.engine.includes('os_signpost'));
  assert.ok(androidTrace.schedSlices.length > 0 && iosTrace.schedSlices.length > 0);

  const sqlRes = executePerfettoSql(
    androidTrace,
    "SELECT token, jankType, presentType FROM frame_timeline WHERE presentType != 'OnTime' ORDER BY token ASC LIMIT 10"
  );
  assert.equal(sqlRes.error, undefined);
  assert.ok(sqlRes.rows.length > 0);
  assert.ok(sqlRes.rows.every((r) => r.presentType !== 'OnTime'));

  const exported = JSON.parse(exportPerfettoChromeTraceJson(SEED_SESSIONS[0])) as { traceEvents: unknown[] };
  assert.ok(Array.isArray(exported.traceEvents) && exported.traceEvents.length > 10);
});


