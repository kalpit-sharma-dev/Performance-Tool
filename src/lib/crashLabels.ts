import type { CrashRecord, SessionData } from './types';

const CRASH_LOG_MODULES = new Set(['logcat', 'ANR', 'Crash', 'idevicesyslog', 'Frame']);

export function crashEmptyMessage(session: Pick<SessionData, 'crashes' | 'logs'>): string {
  if (session.crashes.length > 0) return '';
  const sawCrashLogs = session.logs.some((log) => CRASH_LOG_MODULES.has(log.module));
  const unread = session.logs.some(
    (log) =>
      log.module === 'Collector' &&
      (log.message.includes('logcat could not be read') || log.message.includes('idevicesyslog could not be read'))
  );
  if (!sawCrashLogs && unread) return 'Crash logs were not collected.';
  return 'No exceptions or ANRs were recorded in this session.';
}

export function crashSymbolicationLabel(crash: Pick<CrashRecord, 'symbolicated' | 'symbolFile'>): string {
  if (crash.symbolicated) return `Symbolicated (${crash.symbolFile ?? 'mapping file'})`;
  return 'Raw stack. Mapping was not applied.';
}
