export type CapabilityAvailability = 'available' | 'restricted' | 'unavailable' | 'estimated';

export type SamplingMode = 'low' | 'standard' | 'deep';

export type SessionStatus = 'running' | 'paused' | 'completed';

export type ThermalState = 'nominal' | 'fair' | 'serious' | 'critical';

export type NetworkType = 'Wi-Fi' | '6G' | '5G' | '4G' | '3G' | '2G' | 'Offline';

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
  /** Android SDK level, when getprop reported it. */
  apiLevel?: string;
  /** Kernel release from uname, when the device printed it. */
  kernelVersion?: string;
  /** Board or product type, such as husky or iPhone15,2. */
  hardwareModel?: string;
  cpuArchitecture: string;
  cpuCores: number;
  maxFreqGhz: number;
  totalRamMb: number;
  availableRamMb: number;
  totalStorageGb: number;
  usedStorageGb: number;
  connectionMode: 'USB / ADB' | 'Wireless ADB' | 'Apple Instruments / MetricKit' | 'SDK Telemetry';
  connected: boolean;
  batteryHealthPct?: number;
  /** Latest battery percent read from the device when a full metric sample was not available. */
  batteryLevelPct?: number;
  batteryCapacityMah?: number;
  uptimeSeconds?: number;
  capabilities: DeviceCapabilityMatrix;
}

export interface ApplicationInfo {
  packageName: string;
  appName: string;
  version: string;
  buildNumber: string;
  pid: number;
  coldStartMs: number | null;
  warmStartMs: number | null;
  hotStartMs: number | null;
  hashUserId: string;
  crashFreeSessionsPct?: number;
  crashFreeUsersPct?: number;
}

export interface MetricPoint {
  timestamp: string;
  offsetMs: number;
  appCpuPercent: number | null;
  deviceCpuPercent: number | null;
  threads: number | null;
  /** Per-core utilization, 0–100, measured from /proc/stat deltas. Absent when not collected. */
  perCoreCpuPercent?: number[] | null;
  appMemoryMb: number | null;
  deviceMemoryMb: number | null;
  /** Resident RAM. Android TOTAL RSS, or iPhone memResidentSize. */
  residentMemoryMb?: number | null;
  virtualMemoryMb?: number | null;
  /** iPhone anonymous memory, the malloc and heap pages. */
  anonMemoryMb?: number | null;
  compressedMemoryMb?: number | null;
  privateMemoryMb?: number | null;
  sharedMemoryMb?: number | null;
  purgeableMemoryMb?: number | null;
  wiredMemoryMb?: number | null;
  dalvikMemoryMb: number | null;
  nativeMemoryMb: number | null;
  heapUsedMb: number | null;
  heapAllocatedMb: number | null;
  gcCount: number | null;
  gcPauseMs: number | null;
  fps: number | null;
  renderJanks: number | null;
  layoutMeasureMs: number | null;
  drawTimeMs: number | null;
  inputEventsMs: number | null;
  animationsMs: number | null;
  /** gfxinfo frame-time histogram. Absent when the phone did not print percentiles. */
  frameP50Ms?: number | null;
  frameP90Ms?: number | null;
  frameP95Ms?: number | null;
  frameP99Ms?: number | null;
  missedVsync?: number | null;
  slowUiThread?: number | null;
  slowBitmapUploads?: number | null;
  slowDrawCommands?: number | null;
  highInputLatency?: number | null;
  deadlineMissed?: number | null;
  framesRendered?: number | null;
  /** ActivityManager "Displayed" time for this sample's screen, when logcat reported one. */
  screenLoadMs?: number | null;
  /** dumpsys meminfo Objects / Views. */
  viewCount?: number | null;
  /** dumpsys meminfo Objects / Activities. */
  activityCount?: number | null;
  /** batterystats estimated mAh for the app UID, when that section was present. */
  appBatteryMah?: number | null;
  refreshHz?: number | null;
  networkUploadKb: number | null;
  networkDownloadKb: number | null;
  energyScore: number | null;
  batteryPercent: number | null;
  batteryTempC: number | null;
  thermalState: ThermalState | null;
  chargingState: 'charging' | 'discharging' | 'full' | null;
  networkType: NetworkType | null;
  /** Raw radio name from the device, such as LTE, NR, EDGE, or Wi-Fi. */
  radioTechnology?: string | null;
  networkSpeedMbps: number | null;
  /** Signed battery current in milliamps. Negative means the battery is discharging. */
  batteryCurrentMa?: number | null;
  /** Battery voltage in millivolts. */
  batteryVoltageMv?: number | null;
  /** Wi-Fi RSSI, or cellular RSRP/RSSI, in dBm. */
  signalDbm?: number | null;
  /** Mean of the CPU frequencies the kernel reported, in MHz. */
  cpuFreqMhz?: number | null;
  /** GPU utilization percent, when gfxinfo, graphics, or the GPU sysfs node included it. */
  gpuPercent?: number | null;
  /** Device power in milliwatts. Negative means the battery is discharging. currentMa * voltageMv / 1000. */
  devicePowerMw?: number | null;
  /** Busiest core in this sample, 0–100, from /proc/stat. */
  hotCorePercent?: number | null;
  /** App file read rate for this sample, KB/s. */
  diskReadKb?: number | null;
  /** App file write rate for this sample, KB/s. */
  diskWriteKb?: number | null;
  /** Frames in this sample that missed the refresh deadline. Present when gfxinfo printed profile rows. */
  jankFrames?: JankFrame[];
  /** Views on screen when this sample was janky or the screen was slow to show. */
  visibleViews?: VisibleView[];
  /** Thread stacks captured at this sample. Absent when the dump ran on a different sample. */
  threadStacks?: ThreadStackSample[];
  /** Hottest threads from dumpsys cpuinfo for this sample. */
  hotThreads?: Array<{ name: string; cpuPercent: number }>;
  /** App Summary memory rows, in MB, for this sample. */
  memoryParts?: Array<{ component: string; mb: number }>;
  /** gfxinfo HISTOGRAM buckets that had a count. */
  frameHistogram?: Array<{ ms: number; count: number }>;
  /** 50th GPU percentile from gfxinfo, in ms. */
  gpuFrameMs?: number | null;
  activeScreen: string;
}

export interface JankFrame {
  durationMs: number;
  deadlineMs: number;
  overByMs: number;
  stage: 'input' | 'animation' | 'layout' | 'draw' | 'gpu' | 'unknown';
  inputMs: number;
  animationMs: number;
  layoutMs: number;
  drawMs: number;
  gpuMs: number;
  /** Vsync minus IntendedVsync. Zero when the profile row had no Vsync timestamp. */
  vsyncDelayMs?: number;
  /** HandleInputStart minus the oldest input event. */
  inputLatencyMs?: number;
  /** IssueDrawCommandsStart minus SyncQueued. */
  syncMs?: number;
  /** SwapBuffers minus IssueDrawCommandsStart. */
  commandMs?: number;
  /** DequeueBufferDuration from the profile row. */
  dequeueBufferMs?: number;
  /** QueueBufferDuration from the profile row. */
  queueBufferMs?: number;
  /** GpuCompleted minus FrameCompleted. */
  gpuDoneMs?: number;
  /** What the measured stage times say a UI developer should look at. */
  cause: string;
}

/** One view from a uiautomator dump taken while a sample was janky or slow to show. */
export interface VisibleView {
  className: string;
  resourceId: string;
  text: string;
  bounds: string;
  depth: number;
  clickable: boolean;
  scrollable: boolean;
}

export interface DeviceComponentReading {
  id: string;
  offsetMs: number;
  group: 'thermal' | 'sensor' | 'gpu' | 'radio' | 'render';
  name: string;
  value: number | null;
  unit: string;
  /** Sampling or batch period in microseconds, when the OS reported one. */
  periodUs: number | null;
  active: boolean | null;
  detail: string;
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
  callbacksCount: number | null;
  errorsCount: number | null;
  mode: 'Async' | 'Sync' | 'On-demand';
}

export interface ApiTraceRecord {
  id: string;
  timestamp: string;
  offsetMs: number;
  endpoint: string;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH' | 'HEAD' | 'OPTIONS' | 'UNKNOWN';
  category: 'App Launch' | 'Remote Config' | 'Auth / Login' | 'Backend API' | 'SDK Callback' | 'Dashboard';
  durationMs: number;
  dnsMs: number | null;
  tlsMs: number | null;
  ttfbMs: number | null;
  status: number | null;
  reqBytes: number | null;
  resBytes: number | null;
  screen: string;
  traceId: string;
  retryCount: number;
  failureReason: string | null;
  networkType: NetworkType | null;
}

export interface ScreenPerfRecord {
  screenName: string;
  avgLoadMs: number | null;
  p95LoadMs: number | null;
  avgFps: number | null;
  jankCount: number | null;
  navCount: number;
  layoutAvgMs: number | null;
  drawAvgMs: number | null;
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
  cpuAtCrash: number | null;
  ramAtCrashMb: number | null;
  networkState: NetworkType | null;
  appVersion: string;
  deviceModel: string;
  occurrences: number;
  symbolicated?: boolean;
  symbolFile?: string;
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

export interface PerformanceScoreWeights {
  cpuWeight: number;
  memoryWeight: number;
  renderWeight: number;
  networkWeight: number;
  stabilityWeight: number;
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
  scoreWeights?: PerformanceScoreWeights;
  thresholds: AlertThresholdConfig;
  auditLog: AuditEntry[];
}

export interface StorageSummary {
  databaseSizeMb: number | null;
  appStorageUsedMb: number | null;
  appStorageGrowthMb: number | null;
  cacheHitRatioPct: number | null;
  fileReadMb: number;
  fileWriteMb: number;
  readOpsCount: number;
  writeOpsCount: number;
  lowStorageWarning: boolean | null;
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
  frequencyPerMin: number | null;
  providerOrMode: string;
  authorized: boolean | null;
  backgroundActive: boolean | null;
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
  frontendMs: number | null;
  backendMs: number | null;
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

export interface ThreadCpuSample {
  tid: number;
  name: string;
  state: 'RUNNABLE' | 'WAITING' | 'TIMED_WAITING' | 'BLOCKED';
  cpuPercent: number;
  cpuTimeMs: number;
}

export interface FlameFrame {
  id: string;
  name: string;
  depth: number;
  startPct: number;
  widthPct: number;
  selfMs: number;
  totalMs: number;
  category: 'UI Thread' | 'SDK' | 'Network' | 'JSON/Parsing' | 'Crypto';
}

export interface ThreadStackSample {
  tid: number;
  name: string;
  state: string;
  frames: string[];
}

export interface MemoryComponentSlice {
  component: string;
  allocatedMb: number;
  retainedMb: number;
  sharePct: number;
}

export interface LifecycleEvent {
  id: string;
  timestamp: string;
  offsetMs: number;
  event: string;
  foreground: boolean;
  detail: string;
}

export interface SystemEventRecord {
  id: string;
  timestamp: string;
  offsetMs: number;
  type: 'SCREEN_UNLOCK' | 'SCREEN_LOCK' | 'NETWORK_CHANGE' | 'CHARGING_STATE' | 'LOW_MEMORY' | 'THERMAL_CHANGE';
  detail: string;
}

export interface PerfettoSchedSlice {
  id: string;
  cpu: number;
  startUs: number;
  durUs: number;
  tid: number;
  threadName: string;
  processName: string;
  state: 'Running' | 'Runnable' | 'Sleeping' | 'Uninterruptible Sleep';
  priority: number;
}

export interface PerfettoThreadSlice {
  id: string;
  trackName: string;
  tid: number;
  depth: number;
  startUs: number;
  durUs: number;
  cpuTimeUs: number;
  name: string;
  category: 'UI/Choreographer' | 'RenderThread/Metal' | 'SDK' | 'Binder/XPC' | 'Database/IO' | 'Network' | 'GC';
  args: Record<string, string | number | boolean>;
}

export interface PerfettoFrameTimeline {
  token: number;
  displayFrameToken: number;
  startUs: number;
  expectedEndUs: number;
  actualEndUs: number;
  layerName: string;
  jankType: 'None' | 'AppDeadlineMissed' | 'SurfaceFlingerScheduling' | 'BufferStuffing' | 'CAMetalDrawableStall';
  presentType: 'OnTime' | 'Late' | 'Dropped';
}

export interface PerfettoIpcTransaction {
  id: string;
  protocol: 'Binder' | 'XPC / Mach';
  callerThread: string;
  targetService: string;
  method: string;
  startUs: number;
  durUs: number;
  sync: boolean;
  payloadBytes: number;
}

export interface PerfettoCounterTrack {
  name: string;
  unit: string;
  source: 'ftrace' | 'heapprofd' | 'SurfaceFlinger' | 'os_signpost' | 'MetricKit';
  points: Array<{ offsetUs: number; value: number }>;
}

export interface PerfettoTraceData {
  traceId: string;
  engine: 'Perfetto v47 (ftrace / atrace / heapprofd)' | 'Apple Instruments / os_signpost + MetricKit';
  scenario:
    | 'All Scenarios (Full Capture)'
    | 'Cold Launch & SDK Init'
    | 'UI Jank & 120Hz VSync'
    | 'Memory Leak & heapprofd / VM'
    | 'ANR / Watchdog Lock'
    | 'Battery & Thermal Rails';
  durationUs: number;
  probesEnabled: string[];
  schedSlices: PerfettoSchedSlice[];
  threadSlices: PerfettoThreadSlice[];
  frameTimeline: PerfettoFrameTimeline[];
  ipcTransactions: PerfettoIpcTransaction[];
  counters: PerfettoCounterTrack[];
}

export type CollectionSource = 'recorded-example' | 'adb' | 'ios' | 'sdk-ingest' | 'capture-replay';

export interface CollectorState {
  transport: 'adb' | 'ios' | 'capture-replay';
  serial: string | null;
  packageName: string;
  lastSampleDurationMs: number | null;
  overheadNote: string;
}

export interface SessionAttachment {
  id: string;
  kind: 'screenshot' | 'perfetto' | 'stackshot' | 'heap-profile' | 'cpu-profile';
  file: string;
  bytes: number;
  capturedAt: string;
}

export interface LaunchCpuSnapshot {
  at: string;
  phase: 'before' | 'during';
  appRunning: boolean;
  appCpuPercent: number | null;
  deviceCpuPercent: number | null;
  threads: number | null;
  appMemoryMb?: number | null;
  residentMemoryMb?: number | null;
  /** Threads across the whole device, including when the app is not running yet. */
  deviceThreads?: number | null;
  processCount: number | null;
  hotThreads: Array<{ name: string; cpuPercent: number }>;
}

export interface AutoTourStep {
  screen: string;
  action: string;
  durationMs: number;
  ok: boolean;
  detail: string;
}

export interface SessionData {
  schemaVersion: string;
  sessionId: string;
  /** Where the samples came from. Recorded examples are not live device reads. */
  collectionSource?: CollectionSource;
  collector?: CollectorState;
  name: string;
  startTime: string;
  endTime: string | null;
  status: SessionStatus;
  samplingMode: SamplingMode;
  samplingIntervalMs: number;
  /** Manual leaves the phone to the user. Auto taps through the app and walks the tool screens. */
  captureMode?: 'manual' | 'auto';
  /** App and device CPU, plus thread counts, before the app was opened and again while it was launching. */
  launchComparison?: { before: LaunchCpuSnapshot; during: LaunchCpuSnapshot | null };
  /** Screens and controls the automatic tour exercised, with how long each screen took to show. */
  autoTour?: AutoTourStep[];
  /** Device CPU cost of the profiler. Null when the OS did not report it. */
  monitoringOverheadCpuPct: number | null;
  /** Device RAM cost of the profiler. Null when the OS did not report it. */
  monitoringOverheadRamMb: number | null;
  authorizedConsent?: boolean;
  selectedCategories?: string[];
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
  threadSamples?: ThreadCpuSample[];
  /** Latest userspace stacks. iPhone stacks come from a stackshot. Android stacks come from debuggerd when the phone allows it. */
  threadStacks?: ThreadStackSample[];
  flameFrames?: FlameFrame[];
  memoryByComponent?: MemoryComponentSlice[];
  lifecycleEvents?: LifecycleEvent[];
  systemEvents?: SystemEventRecord[];
  storageSummary?: StorageSummary;
  dbQueries?: StorageDbQueryRecord[];
  hardwareInteractions?: HardwareInteractionRecord[];
  /** Latest thermal, sensor, GPU, radio, and render timings read from the device. */
  componentReadings?: DeviceComponentReading[];
  userJourneys?: JourneyStepRecord[];
  distributedTraces?: DistributedTraceSpan[];
  perfettoTrace?: PerfettoTraceData;
  /** Facts read from a saved .pftrace by Perfetto trace processor. The timeline stays in the Perfetto UI. */
  perfettoSummaries?: import('./perfettoSummary').PerfettoTraceSummary[];
  /** Files captured from the device, such as screenshots and .pftrace traces. */
  attachments?: SessionAttachment[];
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
  | 'energyScore'
  | 'batteryPercent'
  | 'batteryTempC'
  | 'batteryCurrentMa'
  | 'frameP95Ms'
  | 'gpuPercent'
  | 'gpuFrameMs'
  | 'cpuFreqMhz'
  | 'signalDbm'
  | 'diskReadKb'
  | 'diskWriteKb'
  | 'heapUsedMb'
  | 'heapAllocatedMb'
  | 'gcPauseMs'
  | 'frameP50Ms'
  | 'frameP90Ms'
  | 'frameP99Ms'
  | 'viewCount'
  | 'activityCount'
  | 'batteryVoltageMv'
  | 'devicePowerMw'
  | 'hotCorePercent'
  | 'busyCoreCount'
  | 'idleCoreCount'
  | 'missedVsync'
  | 'slowUiThread'
  | 'slowBitmapUploads'
  | 'residentMemoryMb'
  | 'anonMemoryMb'
  | 'compressedMemoryMb'
  | 'privateMemoryMb'
  | 'virtualMemoryMb';
