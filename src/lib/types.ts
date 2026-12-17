export type CapabilityAvailability = 'available' | 'restricted' | 'unavailable' | 'estimated';

export type SamplingMode = 'low' | 'standard' | 'deep';

export type SessionStatus = 'running' | 'paused' | 'completed';

export type ThermalState = 'nominal' | 'fair' | 'serious' | 'critical';

export type NetworkType = 'Wi-Fi' | '5G' | '4G' | '3G' | 'Offline';

export type LogLevel = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR' | 'FATAL';

export interface DeviceCapabilityMatrix {
  deviceCpu: CapabilityAvailability;
  appCpu: CapabilityAvailability;
  perCoreCpu: CapabilityAvailability;
  dalvikHeap: CapabilityAvailability;
  nativeHeap: CapabilityAvailability;
  batteryDrainApp: CapabilityAvailability;
  thermalState: CapabilityAvailability;
  frameJank: CapabilityAvailability;
  anrDiagnostics: CapabilityAvailability;
  networkSpeed: CapabilityAvailability;
}

export interface DeviceInfo {
  deviceId: string;
  manufacturer: string;
  model: string;
  osName: 'Android' | 'iOS';
  osVersion: string;
  buildNumber: string;
  securityPatch: string;
  cpuArchitecture: string;
  cpuCores: number;
  maxFreqGhz: number;
  totalRamMb: number;
  availableRamMb: number;
  totalStorageGb: number;
  usedStorageGb: number;
  connectionMode: 'USB / ADB' | 'Wireless ADB' | 'Apple Instruments / MetricKit' | 'SDK Telemetry';
  connected: boolean;
  capabilities: DeviceCapabilityMatrix;
}

export interface ApplicationInfo {
  packageName: string;
  appName: string;
  version: string;
  buildNumber: string;
  pid: number;
  coldStartMs: number;
  warmStartMs: number;
  hotStartMs: number;
  hashUserId: string;
}

export interface MetricPoint {
  timestamp: string;
  offsetMs: number;
  appCpuPercent: number;
  deviceCpuPercent: number | null;
  threads: number;
  appMemoryMb: number;
  deviceMemoryMb: number | null;
  dalvikMemoryMb: number | null;
  nativeMemoryMb: number | null;
  heapUsedMb: number;
  heapAllocatedMb: number;
  gcCount: number;
  gcPauseMs: number;
  fps: number;
  renderJanks: number;
  layoutMeasureMs: number;
  drawTimeMs: number;
  inputEventsMs: number;
  animationsMs: number;
  networkUploadKb: number;
  networkDownloadKb: number;
  energyScore: number;
  batteryPercent: number;
  batteryTempC: number;
  thermalState: ThermalState;
  chargingState: 'charging' | 'discharging' | 'full';
  networkType: NetworkType;
  networkSpeedMbps: number;
  activeScreen: string;
}

export interface SdkMetricRecord {
  id: string;
  sdkName: string;
  category: 'Security' | 'Protection' | 'Biometrics' | 'Content' | 'Telemetry';
  initDurationMs: number;
  initBudgetMs: number;
  avgCallMs: number;
  cpuPercent: number;
  cpuBudgetPercent: number;
  memoryMb: number;
  memoryBudgetMb: number;
  mainThreadBlockMs: number;
  mainThreadBlockBudgetMs: number;
  callbacksCount: number;
  errorsCount: number;
  mode: 'Async' | 'Sync' | 'On-demand';
}

export interface ApiTraceRecord {
  id: string;
  timestamp: string;
  offsetMs: number;
  endpoint: string;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  category: 'App Launch' | 'Remote Config' | 'Auth / Login' | 'Backend API' | 'SDK Callback' | 'Dashboard';
  durationMs: number;
  dnsMs: number;
  tlsMs: number;
  ttfbMs: number;
  status: number;
  reqBytes: number;
  resBytes: number;
  screen: string;
  traceId: string;
  retryCount: number;
  failureReason: string | null;
  networkType: NetworkType;
}

export interface ScreenPerfRecord {
  screenName: string;
  avgLoadMs: number;
  p95LoadMs: number;
  avgFps: number;
  jankCount: number;
  navCount: number;
  layoutAvgMs: number;
  drawAvgMs: number;
}

export interface LogEntry {
  id: string;
  timestamp: string;
  offsetMs: number;
  level: LogLevel;
  module: string;
  message: string;
  threadId: string;
  traceId: string;
  sessionId: string;
  masked: boolean;
}

export interface CrashRecord {
  id: string;
  timestamp: string;
  offsetMs: number;
  type: 'Exception' | 'NativeCrash' | 'ANR';
  title: string;
  stackTrace: string;
  threadName: string;
  lastScreen: string;
  cpuAtCrash: number;
  ramAtCrashMb: number;
  networkState: NetworkType;
  appVersion: string;
  deviceModel: string;
  occurrences: number;
  breadcrumbs: string[];
}

export interface BookmarkMark {
  id: string;
  timestamp: string;
  offsetMs: number;
  label: string;
  category: 'user' | 'journey' | 'snapshot' | 'anomaly';
  note: string;
}

export interface AlertThresholdConfig {
  appCpuWarn: number;
  appCpuCrit: number;
  appMemoryWarnMb: number;
  appMemoryCritMb: number;
  memoryGrowthWarnPct: number;
  memoryGrowthCritPct: number;
  apiLatencyWarnMs: number;
  apiLatencyCritMs: number;
  screenLoadWarnMs: number;
  screenLoadCritMs: number;
  fpsWarn: number;
  fpsCrit: number;
  errorRateWarnPct: number;
  errorRateCritPct: number;
}

export interface AlertEvent {
  id: string;
  timestamp: string;
  offsetMs: number;
  severity: 'warning' | 'critical';
  category: 'CPU' | 'Memory' | 'Network' | 'Render' | 'Crash' | 'Thermal';
  title: string;
  metricValue: string;
  thresholdValue: string;
  relatedScreen: string;
  relatedTraceId: string | null;
  suggestedAction: string;
  acknowledged: boolean;
}

export interface CorrelatedIncident {
  id: string;
  title: string;
  severity: 'warning' | 'critical';
  summary: string;
  measuredFacts: string[];
  suspectedCause: string;
  recommendation: string;
  timelineSteps: Array<{
    offsetMs: number;
    timeLabel: string;
    event: string;
    category: 'screen' | 'cpu' | 'memory' | 'api' | 'render';
  }>;
}

export interface MemoryLeakAssessment {
  suspected: boolean;
  confidence: 'low' | 'moderate' | 'high';
  baselineMemoryMb: number;
  currentMemoryMb: number;
  peakMemoryMb: number;
  netGrowthMb: number;
  growthPercent: number;
  slopeMbPerMin: number;
  retainedObjectsCount: number;
  suspectComponent: string;
  evidence: string[];
}

export interface CpuHotspotNode {
  id: string;
  symbol: string;
  thread: string;
  selfCpuPercent: number;
  totalCpuPercent: number;
  sampleMs: number;
  category: 'UI Thread' | 'SDK' | 'Network' | 'JSON/Parsing' | 'Crypto';
}

export interface SessionComparisonResult {
  baselineId: string;
  currentId: string;
  baselineLabel: string;
  currentLabel: string;
  metrics: Array<{
    label: string;
    unit: string;
    baselineValue: number;
    currentValue: number;
    delta: number;
    deltaPct: number;
    higherIsBetter: boolean;
    verdict: 'improved' | 'regressed' | 'neutral';
  }>;
}

export interface AuditEntry {
  id: string;
  timestamp: string;
  action: string;
  actor: string;
  detail: string;
}

export interface TelemetrySettings {
  samplingMode: SamplingMode;
  samplingIntervalMs: number;
  pushBatchSizeKb: number;
  pushFlushIntervalSec: number;
  retentionDays: number;
  maskSensitiveData: boolean;
  disableScreenshots: boolean;
  encryptLocalExports: boolean;
  thresholds: AlertThresholdConfig;
  auditLog: AuditEntry[];
}

export interface StorageSummary {
  databaseSizeMb: number;
  appStorageUsedMb: number;
  appStorageGrowthMb: number;
  cacheHitRatioPct: number;
  fileReadMb: number;
  fileWriteMb: number;
  readOpsCount: number;
  writeOpsCount: number;
  lowStorageWarning: boolean;
  excessiveDiskWritesWarning: boolean;
}

export interface StorageDbQueryRecord {
  id: string;
  timestamp: string;
  offsetMs: number;
  engine: 'SQLite' | 'Room' | 'Realm' | 'EncryptedSharedPrefs' | 'FileIO';
  operation: 'SELECT' | 'INSERT' | 'UPDATE' | 'TRANSACTION' | 'READ' | 'WRITE';
  target: string;
  durationMs: number;
  rowsOrBytes: string;
  screen: string;
  status: 'ok' | 'slow' | 'error';
  errorMessage: string | null;
}

export interface HardwareInteractionRecord {
  id: string;
  timestamp: string;
  offsetMs: number;
  subsystem: 'Biometric' | 'GPS' | 'Camera' | 'Microphone' | 'Bluetooth' | 'NFC' | 'Accelerometer';
  operation: string;
  durationMs: number;
  frequencyPerMin: number;
  providerOrMode: string;
  authorized: boolean;
  backgroundActive: boolean;
  screen: string;
}

export interface JourneyStepRecord {
  id: string;
  journeyName: string;
  stepOrder: number;
  stepName: string;
  screen: string;
  offsetMs: number;
  durationMs: number;
  frontendMs: number;
  backendMs: number;
  apiEndpoint: string | null;
  traceId: string;
  status: 'completed' | 'degraded' | 'failed';
  bottleneckNote: string | null;
}

export interface DistributedTraceSpan {
  spanId: string;
  parentSpanId: string | null;
  traceId: string;
  service: 'mobile-ui' | 'mobile-sdk' | 'api-gateway' | 'core-ledger';
  operation: string;
  startOffsetMs: number;
  durationMs: number;
  status: 'ok' | 'error';
  screen: string;
}

export interface SessionData {
  schemaVersion: string;
  sessionId: string;
  name: string;
  startTime: string;
  endTime: string | null;
  status: SessionStatus;
  samplingMode: SamplingMode;
  samplingIntervalMs: number;
  monitoringOverheadCpuPct: number;
  monitoringOverheadRamMb: number;
  device: DeviceInfo;
  application: ApplicationInfo;
  metrics: MetricPoint[];
  sdks: SdkMetricRecord[];
  apis: ApiTraceRecord[];
  screens: ScreenPerfRecord[];
  logs: LogEntry[];
  crashes: CrashRecord[];
  marks: BookmarkMark[];
  alerts: AlertEvent[];
  cpuHotspots: CpuHotspotNode[];
  storageSummary?: StorageSummary;
  dbQueries?: StorageDbQueryRecord[];
  hardwareInteractions?: HardwareInteractionRecord[];
  userJourneys?: JourneyStepRecord[];
  distributedTraces?: DistributedTraceSpan[];
  notes: string;
}

export type MetricSeriesKey =
  | 'marks'
  | 'appCpuPercent'
  | 'deviceCpuPercent'
  | 'threads'
  | 'appMemoryMb'
  | 'deviceMemoryMb'
  | 'dalvikMemoryMb'
  | 'nativeMemoryMb'
  | 'fps'
  | 'renderJanks'
  | 'layoutMeasureMs'
  | 'drawTimeMs'
  | 'inputEventsMs'
  | 'animationsMs'
  | 'networkUploadKb'
  | 'networkDownloadKb'
  | 'energyScore';
