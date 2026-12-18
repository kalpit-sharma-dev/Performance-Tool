import { DEFAULT_SCORE_WEIGHTS } from './analytics';
import { generatePerfettoTraceForScenario } from './perfetto';
import type {
  DeviceInfo,
  MetricPoint,
  SessionData,
  TelemetrySettings,
} from './types';

export const DEFAULT_SETTINGS: TelemetrySettings = {
  samplingMode: 'standard',
  samplingIntervalMs: 1000,
  pushBatchSizeKb: 10,
  pushFlushIntervalSec: 60,
  retentionDays: 30,
  maskSensitiveData: true,
  disableScreenshots: false,
  encryptLocalExports: false,
  scoreWeights: DEFAULT_SCORE_WEIGHTS,
  thresholds: {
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
  },
  auditLog: [
    {
      id: 'AUD_001',
      timestamp: '2026-12-17T09:58:00Z',
      action: 'DEVICE_AUTHORIZED',
      actor: 'developer@local',
      detail: 'USB ADB authorization verified for Pixel 9 Pro (DEVICE_ANDROID_01)',
    },
    {
      id: 'AUD_002',
      timestamp: '2026-12-17T10:00:00Z',
      action: 'SESSION_STARTED',
      actor: 'developer@local',
      detail: 'Started Standard (1000ms) monitoring on com.finbank.mobile v5.2.0',
    },
  ],
};

export const SEED_DEVICES: DeviceInfo[] = [
  {
    deviceId: 'DEVICE_ANDROID_01',
    manufacturer: 'Google',
    model: 'Pixel 9 Pro',
    osName: 'Android',
    osVersion: '15',
    buildNumber: 'AP3A.241105.008',
    securityPatch: '2026-11-05',
    cpuArchitecture: 'arm64-v8a',
    cpuCores: 8,
    maxFreqGhz: 3.1,
    totalRamMb: 12288,
    availableRamMb: 6666,
    totalStorageGb: 256,
    usedStorageGb: 118,
    connectionMode: 'USB / ADB',
    connected: true,
    batteryHealthPct: 97,
    batteryCapacityMah: 4700,
    uptimeSeconds: 184200,
    capabilities: {
      deviceCpu: 'available',
      appCpu: 'available',
      perCoreCpu: 'available',
      dalvikHeap: 'available',
      nativeHeap: 'available',
      batteryDrainApp: 'estimated',
      thermalState: 'available',
      frameJank: 'available',
      anrDiagnostics: 'available',
      networkSpeed: 'available',
    },
  },
  {
    deviceId: 'DEVICE_ANDROID_02',
    manufacturer: 'Samsung',
    model: 'Galaxy S24',
    osName: 'Android',
    osVersion: '14',
    buildNumber: 'UP1A.231005.007',
    securityPatch: '2026-10-01',
    cpuArchitecture: 'arm64-v8a',
    cpuCores: 8,
    maxFreqGhz: 3.39,
    totalRamMb: 8192,
    availableRamMb: 3840,
    totalStorageGb: 128,
    usedStorageGb: 74,
    connectionMode: 'Wireless ADB',
    connected: true,
    batteryHealthPct: 94,
    batteryCapacityMah: 4000,
    uptimeSeconds: 92400,
    capabilities: {
      deviceCpu: 'available',
      appCpu: 'available',
      perCoreCpu: 'available',
      dalvikHeap: 'available',
      nativeHeap: 'available',
      batteryDrainApp: 'estimated',
      thermalState: 'available',
      frameJank: 'available',
      anrDiagnostics: 'available',
      networkSpeed: 'available',
    },
  },
  {
    deviceId: 'DEVICE_IOS_01',
    manufacturer: 'Apple',
    model: 'iPhone 16 Pro',
    osName: 'iOS',
    osVersion: '18.2',
    buildNumber: '22C152',
    securityPatch: '2026-11-18',
    cpuArchitecture: 'arm64e',
    cpuCores: 6,
    maxFreqGhz: 4.05,
    totalRamMb: 8192,
    availableRamMb: 4120,
    totalStorageGb: 256,
    usedStorageGb: 142,
    connectionMode: 'Apple Instruments / MetricKit',
    connected: false,
    batteryHealthPct: 99,
    batteryCapacityMah: 3582,
    uptimeSeconds: 261000,
    capabilities: {
      deviceCpu: 'restricted',
      appCpu: 'available',
      perCoreCpu: 'unavailable',
      dalvikHeap: 'unavailable',
      nativeHeap: 'available',
      batteryDrainApp: 'estimated',
      thermalState: 'available',
      frameJank: 'available',
      anrDiagnostics: 'restricted',
      networkSpeed: 'available',
    },
  },
];

function buildAndroidV520Points(): MetricPoint[] {
  const points: MetricPoint[] = [];
  const baseMs = Date.parse('2026-12-17T10:00:00.000Z');
  const totalSec = 95;

  for (let s = 0; s <= totalSec; s++) {
    const offsetMs = s * 1000;
    const ts = new Date(baseMs + offsetMs).toISOString();

    let activeScreen = 'App Launch (NLI)';
    if (s >= 10 && s < 22) activeScreen = 'Login';
    else if (s >= 22 && s < 58) activeScreen = 'Dashboard';
    else if (s >= 58 && s < 82) activeScreen = 'Account Details';
    else if (s >= 82) activeScreen = 'Fund Transfer';

    // Reproduce realistic spike pattern matching reference telemetry:
    // Early launch/login burst at 8-14s, steady dashboard load, second surge around 74-90s
    let appCpu = 24 + Math.sin(s * 0.4) * 6;
    let deviceCpu = 210 + Math.cos(s * 0.35) * 45;
    let threads = 128 + Math.round(Math.sin(s * 0.15) * 8);
    let appMem = 385 + s * 2.8;
    let dalvikMem = 205 + s * 1.4;
    let nativeMem = 180 + s * 1.4;
    let fps = 58 + Math.sin(s * 0.5) * 2;
    let janks = s % 7 === 0 ? 2 : 0;
    let layoutMs = 6 + (s % 5);
    let drawMs = 4 + (s % 3);
    let inputMs = 1 + (s % 2);
    let animMs = 8 + (s % 4);
    let uploadKb = 8 + (s % 4) * 3;
    let downloadKb = 42 + (s % 6) * 18;
    let energyScore = 88 + Math.sin(s * 0.3) * 16;
    let batteryPct = Number((88 - s * 0.025).toFixed(2));
    let tempC = 32.4 + (s > 60 ? (s - 60) * 0.14 : s * 0.03);
    let thermalState: MetricPoint['thermalState'] = tempC > 37 ? 'serious' : tempC > 34.5 ? 'fair' : 'nominal';

    // Launch + SDK Init + Login burst (s = 8..14)
    if (s >= 8 && s <= 14) {
      const peakFactor = s === 11 || s === 12 ? 1 : 0.72;
      appCpu = 185 + peakFactor * 104;
      deviceCpu = 410 + peakFactor * 123;
      threads = 164 + Math.round(peakFactor * 13);
      appMem = 640 + peakFactor * 95.88;
      dalvikMem = 365 + peakFactor * 48;
      nativeMem = 275 + peakFactor * 47;
      fps = s === 11 ? 20 : 28;
      janks = s === 11 ? 46 : 24;
      layoutMs = s === 11 ? 124 : 58;
      drawMs = 18;
      inputMs = 4;
      animMs = s === 11 ? 92 : 44;
      uploadKb = 64;
      downloadKb = 420;
      energyScore = s === 11 ? 819 : 540;
    }

    // Dashboard heavy hydration + memory growth plateau (s = 28..56)
    if (s >= 28 && s <= 56) {
      appCpu = 52 + Math.sin(s * 0.8) * 18;
      deviceCpu = 310 + Math.cos(s * 0.6) * 65;
      threads = 198 + Math.round((s - 28) * 0.8);
      appMem = 590 + (s - 28) * 4.2;
      dalvikMem = 330 + (s - 28) * 2.5;
      nativeMem = 260 + (s - 28) * 1.7;
      fps = 44 + Math.sin(s * 0.4) * 6;
      janks = 14 + (s % 5) * 4;
      layoutMs = 22;
      drawMs = 12;
      animMs = 36;
      downloadKb = 185 + (s % 4) * 40;
      energyScore = 210 + Math.sin(s * 0.4) * 45;
    }

    // Account Details + Fund Transfer severe render jank + slow API (s = 74..90)
    if (s >= 74 && s <= 90) {
      appCpu = s === 89 ? 68 : s === 87 ? 49 : 34 + ((s * 17) % 35);
      deviceCpu = s === 75 ? 430 : s === 87 ? 379 : s === 89 ? 327 : 340 + ((s * 13) % 85);
      threads = 224 + (s >= 88 ? 5 : 0);
      appMem = 681.39 + Math.max(0, (s - 74) * 2.2);
      dalvikMem = 398 + Math.max(0, (s - 74) * 1.4);
      nativeMem = 283.39 + Math.max(0, (s - 74) * 0.8);
      fps = s >= 85 ? 2 : 12;
      janks = s >= 89 ? 103 : s >= 87 ? 102 : 66;
      layoutMs = s >= 86 ? 4 : 18;
      drawMs = s >= 86 ? 0 : 9;
      inputMs = s === 89 ? 3 : 4;
      animMs = s >= 86 ? 144 : 76;
      energyScore = s === 87 ? 97 : s === 89 ? 90 : 76;
    }

    points.push({
      timestamp: ts,
      offsetMs,
      appCpuPercent: Number(appCpu.toFixed(2)),
      deviceCpuPercent: Number(deviceCpu.toFixed(2)),
      threads,
      appMemoryMb: Number(appMem.toFixed(2)),
      deviceMemoryMb: Number((5016 + Math.sin(s * 0.1) * 605).toFixed(2)),
      dalvikMemoryMb: Number(dalvikMem.toFixed(2)),
      nativeMemoryMb: Number(nativeMem.toFixed(2)),
      heapUsedMb: Number((dalvikMem * 0.78).toFixed(1)),
      heapAllocatedMb: Number((dalvikMem * 1.15).toFixed(1)),
      gcCount: s % 8 === 0 ? 2 : 0,
      gcPauseMs: s % 8 === 0 ? 14.5 : 0,
      fps: Number(Math.max(2, Math.min(60, fps)).toFixed(2)),
      renderJanks: janks,
      layoutMeasureMs: Number(layoutMs.toFixed(2)),
      drawTimeMs: Number(drawMs.toFixed(2)),
      inputEventsMs: Number(inputMs.toFixed(2)),
      animationsMs: Number(animMs.toFixed(2)),
      networkUploadKb: Number(uploadKb.toFixed(2)),
      networkDownloadKb: Number(downloadKb.toFixed(2)),
      energyScore: Number(energyScore.toFixed(2)),
      batteryPercent: batteryPct,
      batteryTempC: Number(tempC.toFixed(1)),
      thermalState,
      chargingState: 'discharging',
      networkType: s >= 65 && s <= 73 ? '4G' : '5G',
      networkSpeedMbps: s >= 65 && s <= 73 ? 18.4 : 112.5,
      activeScreen,
    });
  }
  return points;
}

function buildBaselineV510Points(): MetricPoint[] {
  const points: MetricPoint[] = [];
  const baseMs = Date.parse('2026-12-16T14:20:00.000Z');
  for (let s = 0; s <= 60; s++) {
    const offsetMs = s * 1000;
    const ts = new Date(baseMs + offsetMs).toISOString();
    points.push({
      timestamp: ts,
      offsetMs,
      appCpuPercent: Number((22 + Math.sin(s * 0.4) * 8).toFixed(2)),
      deviceCpuPercent: Number((145 + Math.cos(s * 0.3) * 35).toFixed(2)),
      threads: 104 + (s % 6),
      appMemoryMb: Number((340 + Math.sin(s * 0.2) * 18).toFixed(2)),
      deviceMemoryMb: 4410,
      dalvikMemoryMb: 192,
      nativeMemoryMb: 148,
      heapUsedMb: 150,
      heapAllocatedMb: 220,
      gcCount: s % 10 === 0 ? 1 : 0,
      gcPauseMs: s % 10 === 0 ? 5.2 : 0,
      fps: Number((57.5 + Math.sin(s * 0.3) * 2).toFixed(2)),
      renderJanks: s % 12 === 0 ? 2 : 0,
      layoutMeasureMs: 6.5,
      drawTimeMs: 4.1,
      inputEventsMs: 1.5,
      animationsMs: 8.0,
      networkUploadKb: 9.2,
      networkDownloadKb: 54.0,
      energyScore: Number((72 + Math.sin(s * 0.2) * 10).toFixed(2)),
      batteryPercent: Number((91 - s * 0.015).toFixed(2)),
      batteryTempC: 30.8,
      thermalState: 'nominal',
      chargingState: 'discharging',
      networkType: 'Wi-Fi',
      networkSpeedMbps: 145,
      activeScreen: s < 15 ? 'Login' : s < 40 ? 'Dashboard' : 'Account Details',
    });
  }
  return points;
}

function buildIosV520Points(): MetricPoint[] {
  const points: MetricPoint[] = [];
  const baseMs = Date.parse('2026-12-16T16:05:00.000Z');
  for (let s = 0; s <= 50; s++) {
    const offsetMs = s * 1000;
    const ts = new Date(baseMs + offsetMs).toISOString();
    points.push({
      timestamp: ts,
      offsetMs,
      appCpuPercent: Number((26 + Math.sin(s * 0.35) * 12).toFixed(2)),
      deviceCpuPercent: null, // Restricted on non-jailbroken iOS
      threads: 48 + (s % 5),
      appMemoryMb: Number((312 + s * 1.1).toFixed(2)),
      deviceMemoryMb: null,
      dalvikMemoryMb: null, // N/A on iOS
      nativeMemoryMb: Number((312 + s * 1.1).toFixed(2)),
      heapUsedMb: 218,
      heapAllocatedMb: 290,
      gcCount: 0,
      gcPauseMs: 0,
      fps: Number((59.2 - (s > 30 ? 4 : 0)).toFixed(2)),
      renderJanks: s > 30 && s % 4 === 0 ? 3 : 0,
      layoutMeasureMs: 4.8,
      drawTimeMs: 3.4,
      inputEventsMs: 1.2,
      animationsMs: 7.4,
      networkUploadKb: 11.4,
      networkDownloadKb: 68.5,
      energyScore: Number((84 + Math.cos(s * 0.25) * 14).toFixed(2)),
      batteryPercent: Number((76 - s * 0.018).toFixed(2)),
      batteryTempC: 31.6,
      thermalState: 'nominal',
      chargingState: 'discharging',
      networkType: 'Wi-Fi',
      networkSpeedMbps: 210,
      activeScreen: s < 12 ? 'Login' : s < 35 ? 'Dashboard' : 'Fund Transfer',
    });
  }
  return points;
}

export const SEED_SESSIONS: SessionData[] = [
  {
    schemaVersion: '1.0',
    sessionId: 'SESSION_20261217_001',
    collectionSource: 'recorded-example',
    name: 'Banking Release v5.2.0 — NLI to Fund Transfer',
    startTime: '2026-12-17T10:00:00.000Z',
    endTime: '2026-12-17T10:01:35.000Z',
    status: 'completed',
    samplingMode: 'standard',
    samplingIntervalMs: 1000,
    monitoringOverheadCpuPct: 1.4,
    monitoringOverheadRamMb: 14.2,
    authorizedConsent: true,
    selectedCategories: ['CPU', 'Memory', 'Render', 'Network', 'Energy', 'SDK', 'Database', 'Hardware', 'Traces'],
    device: SEED_DEVICES[0],
    application: {
      packageName: 'com.finbank.mobile',
      appName: 'FinBank Mobile',
      version: '5.2.0',
      buildNumber: '50204',
      pid: 18492,
      coldStartMs: 1840,
      warmStartMs: 620,
      hotStartMs: 240,
      hashUserId: 'usr_hash_9f83c2a1d7',
      crashFreeSessionsPct: 98.4,
      crashFreeUsersPct: 99.1,
    },
    metrics: buildAndroidV520Points(),
    sdks: [
      {
        id: 'sdk_lookout',
        sdkName: 'Lookout SDK',
        category: 'Security',
        initDurationMs: 88,
        initBudgetMs: 100,
        avgCallMs: 14,
        cpuPercent: 0.8,
        cpuBudgetPercent: 1.0,
        memoryMb: 22.4,
        memoryBudgetMb: 25,
        mainThreadBlockMs: 0,
        mainThreadBlockBudgetMs: 0,
        callbacksCount: 19,
        errorsCount: 0,
        mode: 'Async',
      },
      {
        id: 'sdk_rasp',
        sdkName: 'RASP SDK',
        category: 'Protection',
        initDurationMs: 118,
        initBudgetMs: 80,
        avgCallMs: 26,
        cpuPercent: 2.3,
        cpuBudgetPercent: 1.5,
        memoryMb: 21.0,
        memoryBudgetMb: 24,
        mainThreadBlockMs: 14,
        mainThreadBlockBudgetMs: 0,
        callbacksCount: 28,
        errorsCount: 1,
        mode: 'Async',
      },
      {
        id: 'sdk_biocatch',
        sdkName: 'BioCatch SDK',
        category: 'Biometrics',
        initDurationMs: 54,
        initBudgetMs: 60,
        avgCallMs: 9,
        cpuPercent: 1.6,
        cpuBudgetPercent: 2.0,
        memoryMb: 16.8,
        memoryBudgetMb: 18,
        mainThreadBlockMs: 0,
        mainThreadBlockBudgetMs: 0,
        callbacksCount: 44,
        errorsCount: 0,
        mode: 'Async',
      },
      {
        id: 'sdk_aem',
        sdkName: 'AEM Content',
        category: 'Content',
        initDurationMs: 19,
        initBudgetMs: 12,
        avgCallMs: 19,
        cpuPercent: 1.1,
        cpuBudgetPercent: 1.5,
        memoryMb: 14.5,
        memoryBudgetMb: 16,
        mainThreadBlockMs: 19,
        mainThreadBlockBudgetMs: 12,
        callbacksCount: 12,
        errorsCount: 0,
        mode: 'On-demand',
      },
    ],
    apis: [
      {
        id: 'API_01',
        timestamp: '2026-12-17T10:00:02.120Z',
        offsetMs: 2120,
        endpoint: '/api/v2/remote-config/bootstrap',
        method: 'GET',
        category: 'Remote Config',
        durationMs: 312,
        dnsMs: 18,
        tlsMs: 42,
        ttfbMs: 210,
        status: 200,
        reqBytes: 380,
        resBytes: 14200,
        screen: 'App Launch (NLI)',
        traceId: 'tr_nli_001',
        retryCount: 0,
        failureReason: null,
        networkType: '5G',
      },
      {
        id: 'API_02',
        timestamp: '2026-12-17T10:00:09.400Z',
        offsetMs: 9400,
        endpoint: '/api/v2/auth/login-session',
        method: 'POST',
        category: 'Auth / Login',
        durationMs: 745,
        dnsMs: 12,
        tlsMs: 28,
        ttfbMs: 620,
        status: 200,
        reqBytes: 640,
        resBytes: 4820,
        screen: 'Login',
        traceId: 'tr_auth_002',
        retryCount: 0,
        failureReason: null,
        networkType: '5G',
      },
      {
        id: 'API_03',
        timestamp: '2026-12-17T10:00:24.800Z',
        offsetMs: 24800,
        endpoint: '/api/v2/dashboard/accounts-summary',
        method: 'GET',
        category: 'Dashboard',
        durationMs: 2840,
        dnsMs: 14,
        tlsMs: 34,
        ttfbMs: 2490,
        status: 200,
        reqBytes: 410,
        resBytes: 184200,
        screen: 'Dashboard',
        traceId: 'tr_dash_003',
        retryCount: 0,
        failureReason: null,
        networkType: '5G',
      },
      {
        id: 'API_04',
        timestamp: '2026-12-17T10:00:36.200Z',
        offsetMs: 36200,
        endpoint: '/content/dam/finbank/offers-aem.json',
        method: 'GET',
        category: 'Dashboard',
        durationMs: 1420,
        dnsMs: 10,
        tlsMs: 22,
        ttfbMs: 1180,
        status: 200,
        reqBytes: 290,
        resBytes: 96400,
        screen: 'Dashboard',
        traceId: 'tr_aem_004',
        retryCount: 0,
        failureReason: null,
        networkType: '5G',
      },
      {
        id: 'API_05',
        timestamp: '2026-12-17T10:01:08.500Z',
        offsetMs: 68500,
        endpoint: '/api/v2/accounts/transactions-ledger',
        method: 'GET',
        category: 'Backend API',
        durationMs: 3920,
        dnsMs: 42,
        tlsMs: 88,
        ttfbMs: 3410,
        status: 200,
        reqBytes: 512,
        resBytes: 312000,
        screen: 'Account Details',
        traceId: 'tr_acct_005',
        retryCount: 1,
        failureReason: 'Transient 4G packet stall -> retried',
        networkType: '4G',
      },
      {
        id: 'API_06',
        timestamp: '2026-12-17T10:01:26.100Z',
        offsetMs: 86100,
        endpoint: '/api/v2/transfers/execute-imps',
        method: 'POST',
        category: 'Backend API',
        durationMs: 5180,
        dnsMs: 16,
        tlsMs: 35,
        ttfbMs: 4980,
        status: 504,
        reqBytes: 1120,
        resBytes: 420,
        screen: 'Fund Transfer',
        traceId: 'tr_tx_006',
        retryCount: 2,
        failureReason: 'Gateway timeout after 5000ms',
        networkType: '5G',
      },
    ],
    screens: [
      { screenName: 'App Launch (NLI)', avgLoadMs: 1840, p95LoadMs: 2290, avgFps: 42.0, jankCount: 28, navCount: 1, layoutAvgMs: 44, drawAvgMs: 14 },
      { screenName: 'Login', avgLoadMs: 480, p95LoadMs: 750, avgFps: 56.4, jankCount: 4, navCount: 1, layoutAvgMs: 9, drawAvgMs: 5 },
      { screenName: 'Dashboard', avgLoadMs: 1480, p95LoadMs: 2420, avgFps: 44.2, jankCount: 64, navCount: 3, layoutAvgMs: 24, drawAvgMs: 12 },
      { screenName: 'Account Details', avgLoadMs: 2860, p95LoadMs: 4510, avgFps: 31.8, jankCount: 92, navCount: 2, layoutAvgMs: 19, drawAvgMs: 10 },
      { screenName: 'Fund Transfer', avgLoadMs: 1920, p95LoadMs: 3100, avgFps: 14.5, jankCount: 184, navCount: 1, layoutAvgMs: 8, drawAvgMs: 4 },
    ],
    logs: [
      {
        id: 'LOG_001',
        timestamp: '2026-12-17T10:00:01.200Z',
        offsetMs: 1200,
        level: 'INFO',
        module: 'AppLaunch',
        message: 'Cold launch NLI started for hashuserid=usr_hash_9f83c2a1d7',
        threadId: 'main-1',
        traceId: 'tr_nli_001',
        sessionId: 'SESSION_20261217_001',
        masked: false,
      },
      {
        id: 'LOG_002',
        timestamp: '2026-12-17T10:00:08.900Z',
        offsetMs: 8900,
        level: 'WARN',
        module: 'RaspSDK',
        message: 'RASP integrity verification exceeded 80ms budget (118ms, 14ms main-thread block)',
        threadId: 'main-1',
        traceId: 'tr_auth_002',
        sessionId: 'SESSION_20261217_001',
        masked: false,
      },
      {
        id: 'LOG_003',
        timestamp: '2026-12-17T10:00:11.545Z',
        offsetMs: 11545,
        level: 'WARN',
        module: 'Choreographer',
        message: 'Skipped 46 frames! App CPU 289.0%, LayoutMeasure 124ms during Dashboard hydration',
        threadId: 'main-1',
        traceId: 'tr_auth_002',
        sessionId: 'SESSION_20261217_001',
        masked: false,
      },
      {
        id: 'LOG_004',
        timestamp: '2026-12-17T10:00:27.640Z',
        offsetMs: 27640,
        level: 'INFO',
        module: 'TelemetryFlush',
        message: 'Batch flushed (9.8 KB, 60s window) with Authorization: Bearer [REDACTED_TOKEN]',
        threadId: 'telemetry-io-4',
        traceId: 'tr_dash_003',
        sessionId: 'SESSION_20261217_001',
        masked: true,
      },
      {
        id: 'LOG_005',
        timestamp: '2026-12-17T10:01:26.150Z',
        offsetMs: 86150,
        level: 'ERROR',
        module: 'NetworkClient',
        message: 'POST /api/v2/transfers/execute-imps failed HTTP 504 (5180ms) · otp=[REDACTED]',
        threadId: 'okhttp-19',
        traceId: 'tr_tx_006',
        sessionId: 'SESSION_20261217_001',
        masked: true,
      },
      {
        id: 'LOG_006',
        timestamp: '2026-12-17T10:01:29.722Z',
        offsetMs: 89722,
        level: 'FATAL',
        module: 'MainLooperWatchdog',
        message: 'UI thread stalled > 2.4s during Fund Transfer animation (2.00 FPS, 103 Janks)',
        threadId: 'main-1',
        traceId: 'tr_tx_006',
        sessionId: 'SESSION_20261217_001',
        masked: false,
      },
    ],
    crashes: [
      {
        id: 'CR_001',
        timestamp: '2026-12-17T10:01:29.722Z',
        offsetMs: 89722,
        type: 'ANR',
        title: 'Input dispatching timed out (FundTransferFragment animation lock)',
        stackTrace: `main-1 (Runnable / Blocked 2420ms)
  at com.finbank.ui.transfer.FundTransferFragment.renderConfirmationLottie(FundTransferFragment.kt:214)
  at com.finbank.aem.AemCardInflater.inflateSync(AemCardInflater.kt:88)
  at android.view.Choreographer.doCallbacks(Choreographer.java:946)
  at android.os.Handler.handleCallback(Handler.java:959)`,
        threadName: 'main-1',
        lastScreen: 'Fund Transfer',
        cpuAtCrash: 68.0,
        ramAtCrashMb: 714.4,
        networkState: '5G',
        appVersion: '5.2.0',
        deviceModel: 'Pixel 9 Pro',
        occurrences: 4,
        symbolicated: true,
        symbolFile: 'finbank-v5.2.0-mapping.txt (R8/ProGuard)',
        breadcrumbs: [
          '00:00:01.200 App Launch (NLI)',
          '00:00:09.400 Login POST /api/v2/auth/login-session (200)',
          '00:00:24.800 Dashboard hydrated (+250 MB PSS)',
          '00:01:08.500 Account Details ledger fetch (3920 ms)',
          '00:01:26.100 Fund Transfer HTTP 504 timeout',
        ],
      },
    ],
    marks: [
      {
        id: 'MK_01',
        timestamp: '2026-12-17T10:00:09.000Z',
        offsetMs: 9000,
        label: 'NLI Login Submitted',
        category: 'journey',
        note: 'User tapped Sign In after BioCatch passive capture',
      },
      {
        id: 'MK_02',
        timestamp: '2026-12-17T10:00:24.000Z',
        offsetMs: 24000,
        label: 'Dashboard Entered',
        category: 'journey',
        note: 'AEM banner inflation + accounts summary fetch',
      },
      {
        id: 'MK_03',
        timestamp: '2026-12-17T10:01:26.000Z',
        offsetMs: 86000,
        label: 'Fund Transfer Freeze',
        category: 'anomaly',
        note: 'FPS dropped to 2 FPS following 504 retry',
      },
    ],
    alerts: [
      {
        id: 'ALT_SEED_01',
        timestamp: '2026-12-17T10:00:11.545Z',
        offsetMs: 11545,
        severity: 'critical',
        category: 'CPU',
        title: 'Critical App CPU burst during NLI -> Dashboard transition',
        metricValue: '289.0%',
        thresholdValue: '>85%',
        relatedScreen: 'Login',
        relatedTraceId: 'tr_auth_002',
        suggestedAction: 'Move RASP SDK verification and JSON decoding off main thread.',
        acknowledged: false,
      },
      {
        id: 'ALT_SEED_02',
        timestamp: '2026-12-17T10:00:54.000Z',
        offsetMs: 54000,
        severity: 'critical',
        category: 'Memory',
        title: 'Memory growth exceeds +25% baseline without GC reclamation',
        metricValue: '699.2 MB (+81%)',
        thresholdValue: '>500 MB / +25%',
        relatedScreen: 'Dashboard',
        relatedTraceId: 'tr_dash_003',
        suggestedAction: 'Inspect retained Dashboard ViewModel and AEM image bitmaps.',
        acknowledged: false,
      },
      {
        id: 'ALT_SEED_03',
        timestamp: '2026-12-17T10:01:29.722Z',
        offsetMs: 89722,
        severity: 'critical',
        category: 'Render',
        title: 'Severe UI Freeze on Fund Transfer',
        metricValue: '2.0 FPS (103 Janks)',
        thresholdValue: '<30 FPS',
        relatedScreen: 'Fund Transfer',
        relatedTraceId: 'tr_tx_006',
        suggestedAction: 'Throttle Lottie animation frame rate and cancel retry loops on UI pause.',
        acknowledged: false,
      },
    ],
    cpuHotspots: [
      { id: 'H1', symbol: 'com.finbank.aem.AemCardInflater.inflateSync()', thread: 'main-1', selfCpuPercent: 28.4, totalCpuPercent: 44.2, sampleMs: 4180, category: 'UI Thread' },
      { id: 'H2', symbol: 'com.google.gson.Gson.fromJson(AccountsSummary)', thread: 'main-1', selfCpuPercent: 19.6, totalCpuPercent: 31.8, sampleMs: 2890, category: 'JSON/Parsing' },
      { id: 'H3', symbol: 'com.security.rasp.IntegrityScanner.verifyNativeHooks()', thread: 'rasp-worker', selfCpuPercent: 14.2, totalCpuPercent: 18.5, sampleMs: 1940, category: 'SDK' },
      { id: 'H4', symbol: 'javax.crypto.Cipher.doFinal(AES_GCM)', thread: 'pool-3-thread-2', selfCpuPercent: 9.8, totalCpuPercent: 11.4, sampleMs: 1120, category: 'Crypto' },
      { id: 'H5', symbol: 'okhttp3.internal.http2.Http2Stream.readBytes()', thread: 'okhttp-19', selfCpuPercent: 6.1, totalCpuPercent: 8.9, sampleMs: 790, category: 'Network' },
    ],
    threadSamples: [
      { tid: 18492, name: 'main-1', state: 'RUNNABLE', cpuPercent: 68.4, cpuTimeMs: 14200 },
      { tid: 18510, name: 'rasp-worker', state: 'RUNNABLE', cpuPercent: 18.5, cpuTimeMs: 3920 },
      { tid: 18541, name: 'pool-3-thread-2', state: 'RUNNABLE', cpuPercent: 11.4, cpuTimeMs: 2150 },
      { tid: 18524, name: 'okhttp-19', state: 'TIMED_WAITING', cpuPercent: 8.9, cpuTimeMs: 1840 },
      { tid: 18560, name: 'BioCatch-Sensor', state: 'TIMED_WAITING', cpuPercent: 2.1, cpuTimeMs: 680 },
      { tid: 18590, name: 'Room-SQLite-IO', state: 'BLOCKED', cpuPercent: 3.4, cpuTimeMs: 910 },
    ],
    flameFrames: [
      { id: 'FF_01', name: 'main-1::Looper.loop()', depth: 0, startPct: 0, widthPct: 62, selfMs: 310, totalMs: 9840, category: 'UI Thread' },
      { id: 'FF_02', name: 'rasp-worker::run()', depth: 0, startPct: 62, widthPct: 22, selfMs: 420, totalMs: 3490, category: 'SDK' },
      { id: 'FF_03', name: 'okhttp-19::RealCall.execute()', depth: 0, startPct: 84, widthPct: 16, selfMs: 190, totalMs: 2540, category: 'Network' },
      { id: 'FF_04', name: 'Choreographer.doCallbacks()', depth: 1, startPct: 0, widthPct: 44, selfMs: 620, totalMs: 6980, category: 'UI Thread' },
      { id: 'FF_05', name: 'DashboardViewModel.hydrate()', depth: 1, startPct: 44, widthPct: 18, selfMs: 390, totalMs: 2860, category: 'JSON/Parsing' },
      { id: 'FF_06', name: 'IntegrityScanner.verifyNativeHooks()', depth: 1, startPct: 62, widthPct: 22, selfMs: 1940, totalMs: 3070, category: 'SDK' },
      { id: 'FF_07', name: 'Http2Stream.readBytes()', depth: 1, startPct: 84, widthPct: 16, selfMs: 790, totalMs: 2350, category: 'Network' },
      { id: 'FF_08', name: 'AemCardInflater.inflateSync()', depth: 2, startPct: 0, widthPct: 28, selfMs: 4180, totalMs: 4420, category: 'UI Thread' },
      { id: 'FF_09', name: 'FundTransferFragment.renderConfirmationLottie()', depth: 2, startPct: 28, widthPct: 16, selfMs: 1640, totalMs: 1940, category: 'UI Thread' },
      { id: 'FF_10', name: 'Gson.fromJson(AccountsSummary)', depth: 2, startPct: 44, widthPct: 18, selfMs: 2890, totalMs: 2890, category: 'JSON/Parsing' },
      { id: 'FF_11', name: 'Cipher.doFinal(AES_GCM)', depth: 2, startPct: 62, widthPct: 11, selfMs: 1120, totalMs: 1120, category: 'Crypto' },
    ],
    memoryByComponent: [
      { component: 'UI Bitmaps & AEM View Cache', allocatedMb: 248.4, retainedMb: 196.2, sharePct: 33.7 },
      { component: 'Dashboard ViewModel & Ledger Objects', allocatedMb: 214.0, retainedMb: 168.5, sharePct: 29.1 },
      { component: 'OkHttp Buffers & TLS / Native Heap', allocatedMb: 112.8, retainedMb: 84.0, sharePct: 15.3 },
      { component: 'SQLite / Room Page Cache', allocatedMb: 86.0, retainedMb: 48.6, sharePct: 11.7 },
      { component: 'Security SDKs (Lookout + RASP + BioCatch)', allocatedMb: 74.7, retainedMb: 60.2, sharePct: 10.2 },
    ],
    lifecycleEvents: [
      { id: 'LC_01', timestamp: '2026-12-17T10:00:00.200Z', offsetMs: 200, event: 'Application.onCreate (Cold Start)', foreground: true, detail: 'Process spawned PID 18492 (1840ms)' },
      { id: 'LC_02', timestamp: '2026-12-17T10:00:24.000Z', offsetMs: 24000, event: 'Activity.onResume (Dashboard)', foreground: true, detail: 'AEM offers & summary hydration active' },
      { id: 'LC_03', timestamp: '2026-12-17T10:00:54.200Z', offsetMs: 54200, event: 'onTrimMemory(RUNNING_LOW)', foreground: true, detail: 'PSS reached 699 MB (+81% above baseline)' },
      { id: 'LC_04', timestamp: '2026-12-17T10:01:02.000Z', offsetMs: 62000, event: 'onPause -> Background Sync', foreground: false, detail: '10KB/60s telemetry batch flush triggered' },
      { id: 'LC_05', timestamp: '2026-12-17T10:01:06.000Z', offsetMs: 66000, event: 'Activity.onResume (Account Details)', foreground: true, detail: 'Returned to foreground' },
    ],
    systemEvents: [
      { id: 'SYS_01', timestamp: '2026-12-17T10:00:00.500Z', offsetMs: 500, type: 'SCREEN_UNLOCK', detail: 'Display 120Hz VSync · Brightness 72%' },
      { id: 'SYS_02', timestamp: '2026-12-17T10:00:54.200Z', offsetMs: 54200, type: 'LOW_MEMORY', detail: 'onTrimMemory(RUNNING_LOW) dispatched by ActivityManager' },
      { id: 'SYS_03', timestamp: '2026-12-17T10:01:05.000Z', offsetMs: 65000, type: 'NETWORK_CHANGE', detail: 'Cellular handover 5G -> 4G (18.4 Mbps)' },
      { id: 'SYS_04', timestamp: '2026-12-17T10:01:14.000Z', offsetMs: 74000, type: 'NETWORK_CHANGE', detail: 'Restored 5G NR carrier aggregation (112.5 Mbps)' },
      { id: 'SYS_05', timestamp: '2026-12-17T10:01:28.000Z', offsetMs: 88000, type: 'THERMAL_CHANGE', detail: 'Battery thermistor crossed 37.0°C (serious)' },
    ],
    storageSummary: {
      databaseSizeMb: 48.6,
      appStorageUsedMb: 284.2,
      appStorageGrowthMb: 18.4,
      cacheHitRatioPct: 78.4,
      fileReadMb: 12.8,
      fileWriteMb: 29.4,
      readOpsCount: 342,
      writeOpsCount: 218,
      lowStorageWarning: false,
      excessiveDiskWritesWarning: true,
    },
    dbQueries: [
      { id: 'DB_01', timestamp: '2026-12-17T10:00:02.400Z', offsetMs: 2400, engine: 'EncryptedSharedPrefs', operation: 'READ', target: 'session_bootstrap_flags', durationMs: 18.4, rowsOrBytes: '4.2 KB', screen: 'App Launch (NLI)', status: 'ok', errorMessage: null },
      { id: 'DB_02', timestamp: '2026-12-17T10:00:25.900Z', offsetMs: 25900, engine: 'Room', operation: 'TRANSACTION', target: 'accounts_snapshot_v2', durationMs: 142.8, rowsOrBytes: '128 rows', screen: 'Dashboard', status: 'slow', errorMessage: null },
      { id: 'DB_03', timestamp: '2026-12-17T10:00:37.100Z', offsetMs: 37100, engine: 'FileIO', operation: 'WRITE', target: 'aem_banner_cache/offers.bin', durationMs: 88.2, rowsOrBytes: '1.8 MB', screen: 'Dashboard', status: 'slow', errorMessage: null },
      { id: 'DB_04', timestamp: '2026-12-17T10:01:10.300Z', offsetMs: 70300, engine: 'SQLite', operation: 'SELECT', target: 'transactions_ledger (unindexed sort)', durationMs: 214.5, rowsOrBytes: '1420 rows', screen: 'Account Details', status: 'slow', errorMessage: null },
      { id: 'DB_05', timestamp: '2026-12-17T10:01:26.900Z', offsetMs: 86900, engine: 'SQLite', operation: 'INSERT', target: 'pending_imps_audit', durationMs: 64.0, rowsOrBytes: '1 row', screen: 'Fund Transfer', status: 'error', errorMessage: 'SQLITE_BUSY: database is locked by background sync thread' },
    ],
    hardwareInteractions: [
      { id: 'HW_01', timestamp: '2026-12-17T10:00:08.100Z', offsetMs: 8100, subsystem: 'Biometric', operation: 'BiometricPrompt.authenticate(Class 3)', durationMs: 412, frequencyPerMin: 1, providerOrMode: 'Android Keystore / Fingerprint', authorized: true, backgroundActive: false, screen: 'Login' },
      { id: 'HW_02', timestamp: '2026-12-17T10:00:10.200Z', offsetMs: 10200, subsystem: 'Accelerometer', operation: 'BioCatch behavioral motion sample', durationMs: 16, frequencyPerMin: 120, providerOrMode: 'SensorManager.SENSOR_DELAY_UI', authorized: true, backgroundActive: false, screen: 'Login' },
      { id: 'HW_03', timestamp: '2026-12-17T10:00:26.400Z', offsetMs: 26400, subsystem: 'GPS', operation: 'FusedLocationProvider risk check', durationMs: 685, frequencyPerMin: 2, providerOrMode: 'BALANCED_POWER_ACCURACY', authorized: true, backgroundActive: false, screen: 'Dashboard' },
      { id: 'HW_04', timestamp: '2026-12-17T10:01:20.000Z', offsetMs: 80000, subsystem: 'NFC', operation: 'IsoDep contactless card probe', durationMs: 95, frequencyPerMin: 1, providerOrMode: 'NfcAdapter.ReaderCallback', authorized: true, backgroundActive: false, screen: 'Fund Transfer' },
    ],
    userJourneys: [
      { id: 'J_01', journeyName: 'Retail Banking Core Transaction (NLI -> Fund Transfer)', stepOrder: 1, stepName: 'App Launch & SDK Init', screen: 'App Launch (NLI)', offsetMs: 0, durationMs: 1840, frontendMs: 1528, backendMs: 312, apiEndpoint: '/api/v2/remote-config/bootstrap', traceId: 'tr_nli_001', status: 'degraded', bottleneckNote: 'RASP SDK exceeded 80ms budget (118ms)' },
      { id: 'J_02', journeyName: 'Retail Banking Core Transaction (NLI -> Fund Transfer)', stepOrder: 2, stepName: 'Biometric & Auth Session', screen: 'Login', offsetMs: 8100, durationMs: 1225, frontendMs: 480, backendMs: 745, apiEndpoint: '/api/v2/auth/login-session', traceId: 'tr_auth_002', status: 'completed', bottleneckNote: null },
      { id: 'J_03', journeyName: 'Retail Banking Core Transaction (NLI -> Fund Transfer)', stepOrder: 3, stepName: 'Dashboard Hydration & AEM', screen: 'Dashboard', offsetMs: 24000, durationMs: 4260, frontendMs: 1420, backendMs: 2840, apiEndpoint: '/api/v2/dashboard/accounts-summary', traceId: 'tr_dash_003', status: 'degraded', bottleneckNote: 'Main-thread AEM inflate + +250 MB memory allocation' },
      { id: 'J_04', journeyName: 'Retail Banking Core Transaction (NLI -> Fund Transfer)', stepOrder: 4, stepName: 'Account Ledger Drill-Down', screen: 'Account Details', offsetMs: 68500, durationMs: 4780, frontendMs: 860, backendMs: 3920, apiEndpoint: '/api/v2/accounts/transactions-ledger', traceId: 'tr_acct_005', status: 'degraded', bottleneckNote: 'Unindexed SQLite sort (214ms) + 4G retry' },
      { id: 'J_05', journeyName: 'Retail Banking Core Transaction (NLI -> Fund Transfer)', stepOrder: 5, stepName: 'IMPS Fund Transfer Submit', screen: 'Fund Transfer', offsetMs: 86100, durationMs: 7600, frontendMs: 2420, backendMs: 5180, apiEndpoint: '/api/v2/transfers/execute-imps', traceId: 'tr_tx_006', status: 'failed', bottleneckNote: 'HTTP 504 Gateway Timeout + 2.4s UI ANR lock' },
    ],
    distributedTraces: [
      { spanId: 'sp_01', parentSpanId: null, traceId: 'tr_dash_003', service: 'mobile-ui', operation: 'DashboardFragment.onCreateView', startOffsetMs: 24000, durationMs: 4260, status: 'ok', screen: 'Dashboard' },
      { spanId: 'sp_02', parentSpanId: 'sp_01', traceId: 'tr_dash_003', service: 'mobile-sdk', operation: 'AemCardInflater.inflateSync', startOffsetMs: 24120, durationMs: 680, status: 'ok', screen: 'Dashboard' },
      { spanId: 'sp_03', parentSpanId: 'sp_01', traceId: 'tr_dash_003', service: 'api-gateway', operation: 'GET /api/v2/dashboard/accounts-summary', startOffsetMs: 24800, durationMs: 2840, status: 'ok', screen: 'Dashboard' },
      { spanId: 'sp_04', parentSpanId: 'sp_03', traceId: 'tr_dash_003', service: 'core-ledger', operation: 'AggregateBalancesRPC', startOffsetMs: 24980, durationMs: 2310, status: 'ok', screen: 'Dashboard' },
      { spanId: 'sp_05', parentSpanId: null, traceId: 'tr_tx_006', service: 'mobile-ui', operation: 'FundTransferFragment.submitTransfer', startOffsetMs: 86100, durationMs: 7600, status: 'error', screen: 'Fund Transfer' },
      { spanId: 'sp_06', parentSpanId: 'sp_05', traceId: 'tr_tx_006', service: 'api-gateway', operation: 'POST /api/v2/transfers/execute-imps', startOffsetMs: 86150, durationMs: 5180, status: 'error', screen: 'Fund Transfer' },
      { spanId: 'sp_07', parentSpanId: 'sp_06', traceId: 'tr_tx_006', service: 'core-ledger', operation: 'ImpsClearingHouseCommit (Timeout)', startOffsetMs: 86240, durationMs: 5000, status: 'error', screen: 'Fund Transfer' },
      { spanId: 'sp_08', parentSpanId: 'sp_05', traceId: 'tr_tx_006', service: 'mobile-ui', operation: 'renderConfirmationLottie (Main Thread Block)', startOffsetMs: 89722, durationMs: 2420, status: 'error', screen: 'Fund Transfer' },
    ],
    perfettoTrace: generatePerfettoTraceForScenario(SEED_DEVICES[0], 'All Scenarios (Full Capture)', 'com.finbank.mobile', '5.2.0'),
    notes: 'Captured on Pixel 9 Pro (Android 15) during NLI launch, Login, Dashboard, Account Details, and Fund Transfer.',
  },
  {
    schemaVersion: '1.0',
    sessionId: 'SESSION_20261216_002',
    collectionSource: 'recorded-example',
    name: 'Baseline Release v5.1.0 — Regression Benchmark',
    startTime: '2026-12-16T14:20:00.000Z',
    endTime: '2026-12-16T14:21:00.000Z',
    status: 'completed',
    samplingMode: 'standard',
    samplingIntervalMs: 1000,
    monitoringOverheadCpuPct: 1.2,
    monitoringOverheadRamMb: 12.8,
    authorizedConsent: true,
    selectedCategories: ['CPU', 'Memory', 'Render', 'Network', 'Energy', 'SDK', 'Database', 'Hardware', 'Traces'],
    device: SEED_DEVICES[0],
    application: {
      packageName: 'com.finbank.mobile',
      appName: 'FinBank Mobile',
      version: '5.1.0',
      buildNumber: '50112',
      pid: 14210,
      coldStartMs: 1190,
      warmStartMs: 490,
      hotStartMs: 190,
      hashUserId: 'usr_hash_9f83c2a1d7',
      crashFreeSessionsPct: 99.9,
      crashFreeUsersPct: 99.9,
    },
    metrics: buildBaselineV510Points(),
    sdks: [
      { id: 'sdk_lookout', sdkName: 'Lookout SDK', category: 'Security', initDurationMs: 76, initBudgetMs: 100, avgCallMs: 11, cpuPercent: 0.6, cpuBudgetPercent: 1.0, memoryMb: 20.1, memoryBudgetMb: 25, mainThreadBlockMs: 0, mainThreadBlockBudgetMs: 0, callbacksCount: 14, errorsCount: 0, mode: 'Async' },
      { id: 'sdk_rasp', sdkName: 'RASP SDK', category: 'Protection', initDurationMs: 68, initBudgetMs: 80, avgCallMs: 15, cpuPercent: 1.1, cpuBudgetPercent: 1.5, memoryMb: 18.2, memoryBudgetMb: 24, mainThreadBlockMs: 0, mainThreadBlockBudgetMs: 0, callbacksCount: 18, errorsCount: 0, mode: 'Async' },
      { id: 'sdk_biocatch', sdkName: 'BioCatch SDK', category: 'Biometrics', initDurationMs: 49, initBudgetMs: 60, avgCallMs: 8, cpuPercent: 1.4, cpuBudgetPercent: 2.0, memoryMb: 15.2, memoryBudgetMb: 18, mainThreadBlockMs: 0, mainThreadBlockBudgetMs: 0, callbacksCount: 38, errorsCount: 0, mode: 'Async' },
      { id: 'sdk_aem', sdkName: 'AEM Content', category: 'Content', initDurationMs: 10, initBudgetMs: 12, avgCallMs: 10, cpuPercent: 0.7, cpuBudgetPercent: 1.5, memoryMb: 11.4, memoryBudgetMb: 16, mainThreadBlockMs: 10, mainThreadBlockBudgetMs: 12, callbacksCount: 8, errorsCount: 0, mode: 'On-demand' },
    ],
    apis: [
      { id: 'B_API_01', timestamp: '2026-12-16T14:20:03.000Z', offsetMs: 3000, endpoint: '/api/v2/auth/login-session', method: 'POST', category: 'Auth / Login', durationMs: 410, dnsMs: 10, tlsMs: 22, ttfbMs: 340, status: 200, reqBytes: 580, resBytes: 4200, screen: 'Login', traceId: 'tr_base_01', retryCount: 0, failureReason: null, networkType: 'Wi-Fi' },
      { id: 'B_API_02', timestamp: '2026-12-16T14:20:18.000Z', offsetMs: 18000, endpoint: '/api/v2/dashboard/accounts-summary', method: 'GET', category: 'Dashboard', durationMs: 780, dnsMs: 8, tlsMs: 19, ttfbMs: 680, status: 200, reqBytes: 390, resBytes: 94200, screen: 'Dashboard', traceId: 'tr_base_02', retryCount: 0, failureReason: null, networkType: 'Wi-Fi' },
    ],
    screens: [
      { screenName: 'Login', avgLoadMs: 410, p95LoadMs: 590, avgFps: 59.1, jankCount: 1, navCount: 1, layoutAvgMs: 7, drawAvgMs: 4 },
      { screenName: 'Dashboard', avgLoadMs: 820, p95LoadMs: 1120, avgFps: 57.8, jankCount: 3, navCount: 2, layoutAvgMs: 9, drawAvgMs: 5 },
      { screenName: 'Account Details', avgLoadMs: 940, p95LoadMs: 1380, avgFps: 56.9, jankCount: 4, navCount: 1, layoutAvgMs: 10, drawAvgMs: 5 },
    ],
    logs: [
      { id: 'B_LOG_01', timestamp: '2026-12-16T14:20:01.000Z', offsetMs: 1000, level: 'INFO', module: 'AppLaunch', message: 'Release v5.1.0 benchmark initialized cleanly', threadId: 'main-1', traceId: 'tr_base_01', sessionId: 'SESSION_20261216_002', masked: false },
    ],
    crashes: [],
    marks: [
      { id: 'B_MK_01', timestamp: '2026-12-16T14:20:15.000Z', offsetMs: 15000, label: 'Dashboard Entered', category: 'journey', note: 'Nominal baseline transition' },
    ],
    alerts: [],
    cpuHotspots: [
      { id: 'BH1', symbol: 'com.finbank.ui.dashboard.DashboardAdapter.onBindViewHolder()', thread: 'main-1', selfCpuPercent: 8.2, totalCpuPercent: 14.1, sampleMs: 920, category: 'UI Thread' },
    ],
    threadSamples: [
      { tid: 14210, name: 'main-1', state: 'RUNNABLE', cpuPercent: 14.1, cpuTimeMs: 920 },
      { tid: 14232, name: 'okhttp-4', state: 'WAITING', cpuPercent: 3.8, cpuTimeMs: 310 },
    ],
    flameFrames: [
      { id: 'BFF_01', name: 'main-1::DashboardAdapter.onBindViewHolder()', depth: 0, startPct: 0, widthPct: 70, selfMs: 540, totalMs: 920, category: 'UI Thread' },
      { id: 'BFF_02', name: 'okhttp-4::RealCall.execute()', depth: 0, startPct: 70, widthPct: 30, selfMs: 310, totalMs: 310, category: 'Network' },
    ],
    memoryByComponent: [
      { component: 'UI Bitmaps & Views', allocatedMb: 128.0, retainedMb: 96.4, sharePct: 37.6 },
      { component: 'Dashboard ViewModel', allocatedMb: 108.0, retainedMb: 84.2, sharePct: 31.8 },
      { component: 'Security SDKs + Room', allocatedMb: 104.0, retainedMb: 78.1, sharePct: 30.6 },
    ],
    lifecycleEvents: [
      { id: 'BLC_01', timestamp: '2026-12-16T14:20:00.200Z', offsetMs: 200, event: 'Application.onCreate', foreground: true, detail: 'Cold start 1190ms' },
    ],
    systemEvents: [
      { id: 'BSYS_01', timestamp: '2026-12-16T14:20:00.000Z', offsetMs: 0, type: 'CHARGING_STATE', detail: 'Discharging · Wi-Fi 145 Mbps' },
    ],
    storageSummary: {
      databaseSizeMb: 36.2,
      appStorageUsedMb: 212.0,
      appStorageGrowthMb: 2.1,
      cacheHitRatioPct: 91.8,
      fileReadMb: 4.2,
      fileWriteMb: 5.1,
      readOpsCount: 148,
      writeOpsCount: 42,
      lowStorageWarning: false,
      excessiveDiskWritesWarning: false,
    },
    dbQueries: [
      { id: 'BDB_01', timestamp: '2026-12-16T14:20:18.200Z', offsetMs: 18200, engine: 'Room', operation: 'SELECT', target: 'accounts_snapshot_v1', durationMs: 11.2, rowsOrBytes: '64 rows', screen: 'Dashboard', status: 'ok', errorMessage: null },
    ],
    hardwareInteractions: [
      { id: 'BHW_01', timestamp: '2026-12-16T14:20:02.000Z', offsetMs: 2000, subsystem: 'Biometric', operation: 'BiometricPrompt.authenticate', durationMs: 360, frequencyPerMin: 1, providerOrMode: 'Android Keystore', authorized: true, backgroundActive: false, screen: 'Login' },
    ],
    userJourneys: [
      { id: 'BJ_01', journeyName: 'Baseline v5.1.0 Auth & Dashboard', stepOrder: 1, stepName: 'Auth Session', screen: 'Login', offsetMs: 3000, durationMs: 820, frontendMs: 410, backendMs: 410, apiEndpoint: '/api/v2/auth/login-session', traceId: 'tr_base_01', status: 'completed', bottleneckNote: null },
      { id: 'BJ_02', journeyName: 'Baseline v5.1.0 Auth & Dashboard', stepOrder: 2, stepName: 'Dashboard Load', screen: 'Dashboard', offsetMs: 18000, durationMs: 1600, frontendMs: 820, backendMs: 780, apiEndpoint: '/api/v2/dashboard/accounts-summary', traceId: 'tr_base_02', status: 'completed', bottleneckNote: null },
    ],
    distributedTraces: [
      { spanId: 'bsp_01', parentSpanId: null, traceId: 'tr_base_02', service: 'mobile-ui', operation: 'DashboardFragment.onCreateView', startOffsetMs: 18000, durationMs: 1600, status: 'ok', screen: 'Dashboard' },
      { spanId: 'bsp_02', parentSpanId: 'bsp_01', traceId: 'tr_base_02', service: 'api-gateway', operation: 'GET /api/v2/dashboard/accounts-summary', startOffsetMs: 18200, durationMs: 780, status: 'ok', screen: 'Dashboard' },
    ],
    perfettoTrace: generatePerfettoTraceForScenario(SEED_DEVICES[0], 'Cold Launch & SDK Init', 'com.finbank.mobile', '5.1.0'),
    notes: 'Clean baseline run on v5.1.0 prior to AEM rich card rollout.',
  },
  {
    schemaVersion: '1.0',
    sessionId: 'SESSION_20261216_003',
    collectionSource: 'recorded-example',
    name: 'iOS 18 MetricKit & Signpost Verification (v5.2.0)',
    startTime: '2026-12-16T16:05:00.000Z',
    endTime: '2026-12-16T16:05:50.000Z',
    status: 'completed',
    samplingMode: 'low',
    samplingIntervalMs: 1000,
    monitoringOverheadCpuPct: 0.9,
    monitoringOverheadRamMb: 9.4,
    authorizedConsent: true,
    selectedCategories: ['CPU', 'Memory', 'Render', 'Network', 'Energy', 'SDK', 'Database', 'Hardware', 'Traces'],
    device: SEED_DEVICES[2],
    application: {
      packageName: 'com.finbank.ios',
      appName: 'FinBank Mobile',
      version: '5.2.0',
      buildNumber: '50204',
      pid: 4102,
      coldStartMs: 1320,
      warmStartMs: 410,
      hotStartMs: 155,
      hashUserId: 'usr_hash_4c11a88e02',
      crashFreeSessionsPct: 99.6,
      crashFreeUsersPct: 99.8,
    },
    metrics: buildIosV520Points(),
    sdks: [
      { id: 'sdk_lookout', sdkName: 'Lookout SDK', category: 'Security', initDurationMs: 71, initBudgetMs: 100, avgCallMs: 10, cpuPercent: 0.6, cpuBudgetPercent: 1.0, memoryMb: 18.4, memoryBudgetMb: 25, mainThreadBlockMs: 0, mainThreadBlockBudgetMs: 0, callbacksCount: 11, errorsCount: 0, mode: 'Async' },
      { id: 'sdk_biocatch', sdkName: 'BioCatch SDK', category: 'Biometrics', initDurationMs: 48, initBudgetMs: 60, avgCallMs: 7, cpuPercent: 1.3, cpuBudgetPercent: 2.0, memoryMb: 14.9, memoryBudgetMb: 18, mainThreadBlockMs: 0, mainThreadBlockBudgetMs: 0, callbacksCount: 31, errorsCount: 0, mode: 'Async' },
    ],
    apis: [
      { id: 'I_API_01', timestamp: '2026-12-16T16:05:10.000Z', offsetMs: 10000, endpoint: '/api/v2/dashboard/accounts-summary', method: 'GET', category: 'Dashboard', durationMs: 1120, dnsMs: 11, tlsMs: 24, ttfbMs: 920, status: 200, reqBytes: 380, resBytes: 112000, screen: 'Dashboard', traceId: 'tr_ios_01', retryCount: 0, failureReason: null, networkType: 'Wi-Fi' },
    ],
    screens: [
      { screenName: 'Login', avgLoadMs: 390, p95LoadMs: 520, avgFps: 59.6, jankCount: 0, navCount: 1, layoutAvgMs: 4, drawAvgMs: 3 },
      { screenName: 'Dashboard', avgLoadMs: 1140, p95LoadMs: 1620, avgFps: 56.2, jankCount: 6, navCount: 2, layoutAvgMs: 7, drawAvgMs: 4 },
    ],
    logs: [
      { id: 'I_LOG_01', timestamp: '2026-12-16T16:05:02.000Z', offsetMs: 2000, level: 'INFO', module: 'MetricKit', message: 'System-wide device CPU & Dalvik heap marked restricted/unavailable per iOS sandbox policy.', threadId: 'com.apple.main-thread', traceId: 'tr_ios_01', sessionId: 'SESSION_20261216_003', masked: false },
    ],
    crashes: [],
    marks: [],
    alerts: [],
    cpuHotspots: [
      { id: 'IH1', symbol: 'FinBank.DashboardViewModel.decodeAccounts()', thread: 'com.apple.main-thread', selfCpuPercent: 11.4, totalCpuPercent: 19.2, sampleMs: 740, category: 'JSON/Parsing' },
    ],
    threadSamples: [
      { tid: 4102, name: 'com.apple.main-thread', state: 'RUNNABLE', cpuPercent: 19.2, cpuTimeMs: 740 },
      { tid: 4120, name: 'com.apple.NSURLSession-work', state: 'TIMED_WAITING', cpuPercent: 4.5, cpuTimeMs: 290 },
    ],
    flameFrames: [
      { id: 'IFF_01', name: 'com.apple.main-thread::DashboardViewModel.decodeAccounts()', depth: 0, startPct: 0, widthPct: 75, selfMs: 740, totalMs: 740, category: 'JSON/Parsing' },
      { id: 'IFF_02', name: 'NSURLSession::dataTask()', depth: 0, startPct: 75, widthPct: 25, selfMs: 290, totalMs: 290, category: 'Network' },
    ],
    memoryByComponent: [
      { component: 'SwiftUI & UIKit Render Buffers (Native)', allocatedMb: 186.0, retainedMb: 142.0, sharePct: 54.0 },
      { component: 'Foundation / Codable Buffers', allocatedMb: 96.0, retainedMb: 74.0, sharePct: 28.0 },
      { component: 'CoreData / MetricKit Overhead', allocatedMb: 62.0, retainedMb: 44.0, sharePct: 18.0 },
    ],
    lifecycleEvents: [
      { id: 'ILC_01', timestamp: '2026-12-16T16:05:00.200Z', offsetMs: 200, event: 'UIApplication.didFinishLaunching', foreground: true, detail: 'MetricKit & os_signpost attached' },
    ],
    systemEvents: [
      { id: 'ISYS_01', timestamp: '2026-12-16T16:05:00.000Z', offsetMs: 0, type: 'SCREEN_UNLOCK', detail: 'ProMotion 120Hz · Wi-Fi 210 Mbps' },
    ],
    storageSummary: {
      databaseSizeMb: 29.4,
      appStorageUsedMb: 196.8,
      appStorageGrowthMb: 3.4,
      cacheHitRatioPct: 89.2,
      fileReadMb: 6.1,
      fileWriteMb: 4.8,
      readOpsCount: 112,
      writeOpsCount: 34,
      lowStorageWarning: false,
      excessiveDiskWritesWarning: false,
    },
    dbQueries: [
      { id: 'IDB_01', timestamp: '2026-12-16T16:05:11.000Z', offsetMs: 11000, engine: 'SQLite', operation: 'SELECT', target: 'CoreData.AccountEntity', durationMs: 9.4, rowsOrBytes: '42 rows', screen: 'Dashboard', status: 'ok', errorMessage: null },
    ],
    hardwareInteractions: [
      { id: 'IHW_01', timestamp: '2026-12-16T16:05:03.000Z', offsetMs: 3000, subsystem: 'Biometric', operation: 'LAContext.evaluatePolicy(FaceID)', durationMs: 310, frequencyPerMin: 1, providerOrMode: 'LocalAuthentication / Secure Enclave', authorized: true, backgroundActive: false, screen: 'Login' },
      { id: 'IHW_02', timestamp: '2026-12-16T16:05:20.000Z', offsetMs: 20000, subsystem: 'Camera', operation: 'AVCaptureSession KYC check', durationMs: 420, frequencyPerMin: 1, providerOrMode: 'AVFoundation 1080p', authorized: true, backgroundActive: false, screen: 'Fund Transfer' },
    ],
    userJourneys: [
      { id: 'IJ_01', journeyName: 'iOS 18 FaceID -> Dashboard', stepOrder: 1, stepName: 'FaceID Auth', screen: 'Login', offsetMs: 3000, durationMs: 390, frontendMs: 390, backendMs: 0, apiEndpoint: null, traceId: 'tr_ios_01', status: 'completed', bottleneckNote: null },
      { id: 'IJ_02', journeyName: 'iOS 18 FaceID -> Dashboard', stepOrder: 2, stepName: 'Dashboard Fetch', screen: 'Dashboard', offsetMs: 10000, durationMs: 1140, frontendMs: 20, backendMs: 1120, apiEndpoint: '/api/v2/dashboard/accounts-summary', traceId: 'tr_ios_01', status: 'completed', bottleneckNote: null },
    ],
    distributedTraces: [
      { spanId: 'isp_01', parentSpanId: null, traceId: 'tr_ios_01', service: 'mobile-ui', operation: 'DashboardView.body', startOffsetMs: 10000, durationMs: 1140, status: 'ok', screen: 'Dashboard' },
      { spanId: 'isp_02', parentSpanId: 'isp_01', traceId: 'tr_ios_01', service: 'api-gateway', operation: 'GET /api/v2/dashboard/accounts-summary', startOffsetMs: 10020, durationMs: 1120, status: 'ok', screen: 'Dashboard' },
    ],
    perfettoTrace: generatePerfettoTraceForScenario(SEED_DEVICES[2], 'All Scenarios (Full Capture)', 'com.finbank.ios', '5.2.0'),
    notes: 'iOS sandbox capabilities accurately flagged as restricted/unavailable where OS prohibits cross-process inspection.',
  },
];
