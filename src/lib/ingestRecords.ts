import { sanitizeTelemetryText } from './analytics';
import type {
  DistributedTraceSpan,
  HardwareInteractionRecord,
  JourneyStepRecord,
  SdkMetricRecord,
  StorageDbQueryRecord,
} from './types';

function clean(value: unknown, max = 180): string {
  return sanitizeTelemetryText(String(value ?? '')).sanitized.replace(/\s+/g, ' ').trim().slice(0, max);
}

function finite(value: unknown): number | null {
  if (value == null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | null {
  const text = String(value ?? '');
  return (allowed as readonly string[]).includes(text) ? (text as T) : null;
}

export function postedDbQuery(raw: Record<string, unknown>, offsetMs: number): StorageDbQueryRecord | string {
  const engine = oneOf(raw.engine, ['SQLite', 'Room', 'Realm', 'EncryptedSharedPrefs', 'FileIO'] as const);
  const operation = oneOf(raw.operation, ['SELECT', 'INSERT', 'UPDATE', 'TRANSACTION', 'READ', 'WRITE'] as const);
  const target = clean(raw.target);
  const durationMs = finite(raw.durationMs);
  if (!engine || !operation || !target || durationMs == null || durationMs < 0) {
    return 'A database post needs engine, operation, target, and durationMs.';
  }
  const status = oneOf(raw.status, ['ok', 'slow', 'error'] as const);
  return {
    id: `DB_${Date.now()}`,
    timestamp: new Date().toISOString(),
    offsetMs: finite(raw.offsetMs) ?? offsetMs,
    engine,
    operation,
    target,
    durationMs,
    rowsOrBytes: clean(raw.rowsOrBytes, 40),
    screen: clean(raw.screen, 80),
    status: status ?? (durationMs >= 50 ? 'slow' : 'ok'),
    errorMessage: raw.errorMessage == null ? null : clean(raw.errorMessage),
  };
}

export function postedJourney(raw: Record<string, unknown>, offsetMs: number): JourneyStepRecord | string {
  const journeyName = clean(raw.journeyName);
  const stepName = clean(raw.stepName);
  const durationMs = finite(raw.durationMs);
  if (!journeyName || !stepName || durationMs == null || durationMs < 0) {
    return 'A journey post needs journeyName, stepName, and durationMs.';
  }
  const status = oneOf(raw.status, ['completed', 'degraded', 'failed'] as const);
  if (!status) return 'Journey status must be completed, degraded, or failed.';
  return {
    id: `J_${Date.now()}`,
    journeyName,
    stepOrder: finite(raw.stepOrder) ?? 1,
    stepName,
    screen: clean(raw.screen, 80),
    offsetMs: finite(raw.offsetMs) ?? offsetMs,
    durationMs,
    frontendMs: finite(raw.frontendMs),
    backendMs: finite(raw.backendMs),
    apiEndpoint: raw.apiEndpoint == null ? null : clean(raw.apiEndpoint),
    traceId: '',
    status,
    bottleneckNote: raw.bottleneckNote == null ? null : clean(raw.bottleneckNote),
  };
}

export function postedSdk(raw: Record<string, unknown>): SdkMetricRecord | string {
  const sdkName = clean(raw.sdkName, 80);
  const initDurationMs = finite(raw.initDurationMs);
  const avgCallMs = finite(raw.avgCallMs);
  const cpuPercent = finite(raw.cpuPercent);
  const memoryMb = finite(raw.memoryMb);
  const mainThreadBlockMs = finite(raw.mainThreadBlockMs);
  const initBudgetMs = finite(raw.initBudgetMs);
  const cpuBudgetPercent = finite(raw.cpuBudgetPercent);
  const memoryBudgetMb = finite(raw.memoryBudgetMb);
  const mainThreadBlockBudgetMs = finite(raw.mainThreadBlockBudgetMs);
  if (
    !sdkName ||
    initDurationMs == null ||
    avgCallMs == null ||
    cpuPercent == null ||
    memoryMb == null ||
    mainThreadBlockMs == null ||
    initBudgetMs == null ||
    cpuBudgetPercent == null ||
    memoryBudgetMb == null ||
    mainThreadBlockBudgetMs == null
  ) {
    return 'An SDK post needs the measured timings and the budgets to compare them with.';
  }
  const category = oneOf(raw.category, ['Security', 'Protection', 'Biometrics', 'Content', 'Telemetry'] as const);
  const mode = oneOf(raw.mode, ['Async', 'Sync', 'On-demand'] as const);
  if (!category || !mode) return 'An SDK post needs category and mode as well as the measured timings and budgets.';
  return {
    id: `SDK_${Date.now()}`,
    sdkName,
    category,
    initDurationMs,
    initBudgetMs,
    avgCallMs,
    cpuPercent,
    cpuBudgetPercent,
    memoryMb,
    memoryBudgetMb,
    mainThreadBlockMs,
    mainThreadBlockBudgetMs,
    callbacksCount: finite(raw.callbacksCount),
    errorsCount: finite(raw.errorsCount),
    mode,
  };
}

export function postedHardware(raw: Record<string, unknown>, offsetMs: number): HardwareInteractionRecord | string {
  const subsystem = oneOf(raw.subsystem, ['Biometric', 'GPS', 'Camera', 'Microphone', 'Bluetooth', 'NFC', 'Accelerometer'] as const);
  const operation = clean(raw.operation);
  const durationMs = finite(raw.durationMs);
  if (!subsystem || !operation || durationMs == null || durationMs < 0) {
    return 'A hardware post needs subsystem, operation, and durationMs.';
  }
  return {
    id: `HW_${Date.now()}`,
    timestamp: new Date().toISOString(),
    offsetMs: finite(raw.offsetMs) ?? offsetMs,
    subsystem,
    operation,
    durationMs,
    frequencyPerMin: finite(raw.frequencyPerMin),
    providerOrMode: clean(raw.providerOrMode, 80),
    authorized: raw.authorized == null ? null : Boolean(raw.authorized),
    backgroundActive: raw.backgroundActive == null ? null : Boolean(raw.backgroundActive),
    screen: clean(raw.screen, 80),
  };
}

export function postedSpan(raw: Record<string, unknown>): DistributedTraceSpan | string {
  const service = oneOf(raw.service, ['mobile-ui', 'mobile-sdk', 'api-gateway', 'core-ledger'] as const);
  const operation = clean(raw.operation);
  const durationMs = finite(raw.durationMs);
  if (!service || !operation || durationMs == null || durationMs < 0) {
    return 'A span post needs service, operation, and durationMs.';
  }
  const status = oneOf(raw.status, ['ok', 'error'] as const) ?? 'ok';
  return {
    spanId: `SP_${Date.now()}`,
    parentSpanId: raw.parentSpanId == null ? null : clean(raw.parentSpanId, 80),
    traceId: clean(raw.traceId, 80),
    service,
    operation,
    startOffsetMs: finite(raw.startOffsetMs) ?? 0,
    durationMs,
    status,
    screen: clean(raw.screen, 80),
  };
}
