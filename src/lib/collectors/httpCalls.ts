import type { ApiTraceRecord, SystemEventRecord } from '../types';

export interface ParsedHttpCall {
  dedupeKey: string;
  method: ApiTraceRecord['method'];
  endpoint: string;
  status: number | null;
  durationMs: number;
  reqBytes: number | null;
  resBytes: number | null;
  failureReason: string | null;
}

export interface ParsedOsEvent {
  dedupeKey: string;
  type: SystemEventRecord['type'];
  detail: string;
}

const METHODS = new Set(['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS']);

interface PendingRequest {
  method: ApiTraceRecord['method'];
  endpoint: string;
  reqBytes: number | null;
}

/** Keep the origin and path. Query strings can carry tokens, so they are dropped. */
export function sanitizeEndpoint(raw: string): string {
  const cleaned = raw.replace(/["'<>]/g, '').trim();
  try {
    const url = new URL(cleaned);
    url.username = '';
    url.password = '';
    url.search = '';
    url.hash = '';
    return `${url.origin}${url.pathname}`.slice(0, 180);
  } catch {
    return cleaned.split('?')[0].slice(0, 180);
  }
}

function asMethod(value: string | undefined): ApiTraceRecord['method'] {
  const upper = (value ?? '').toUpperCase();
  return METHODS.has(upper) ? (upper as ApiTraceRecord['method']) : 'UNKNOWN';
}

function takePending(pending: PendingRequest[], endpoint?: string): PendingRequest | undefined {
  for (let index = pending.length - 1; index >= 0; index -= 1) {
    if (!endpoint || pending[index].endpoint === endpoint) return pending.splice(index, 1)[0];
  }
  return undefined;
}

function pushCall(
  calls: ParsedHttpCall[],
  line: string,
  call: Omit<ParsedHttpCall, 'dedupeKey' | 'failureReason'> & { failureReason?: string | null }
): void {
  if (!Number.isFinite(call.durationMs) || call.durationMs < 0 || !call.endpoint) return;
  const failureReason =
    call.failureReason ?? (call.status != null && call.status >= 400 ? `HTTP ${call.status}` : null);
  calls.push({
    ...call,
    failureReason,
    dedupeKey: line.slice(0, 240),
  });
}

/**
 * Reads completed HTTP exchanges from logcat. OkHttp, Volley, Cronet, and
 * HttpURLConnection lines are accepted only when they include a duration.
 * Request and response bodies are never stored.
 */
export function parseHttpExchanges(logText: string): ParsedHttpCall[] {
  const pending: PendingRequest[] = [];
  const calls: ParsedHttpCall[] = [];

  for (const line of logText.split(/\n/)) {
    const start = line.match(/-->\s+(GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)\s+(https?:\/\/\S+)/i);
    if (start && !line.includes('<--')) {
      const body = line.match(/\((\d+)-byte body\)/i);
      pending.push({
        method: asMethod(start[1]),
        endpoint: sanitizeEndpoint(start[2]),
        reqBytes: body ? Number(body[1]) : null,
      });
      continue;
    }

    const okhttp = line.match(
      /<--\s+(\d{3})(?:\s+[A-Za-z]+)?(?:\s+(https?:\/\/\S+?))?\s+\((\d+)\s*ms(?:,\s*(\d+)-byte body)?\)/i
    );
    if (okhttp) {
      const endpoint = okhttp[2] ? sanitizeEndpoint(okhttp[2]) : undefined;
      const matched = takePending(pending, endpoint);
      const resolved = endpoint ?? matched?.endpoint;
      if (!resolved) continue;
      pushCall(calls, line, {
        method: matched?.method ?? 'UNKNOWN',
        endpoint: resolved,
        status: Number(okhttp[1]),
        durationMs: Number(okhttp[3]),
        reqBytes: matched?.reqBytes ?? null,
        resBytes: okhttp[4] ? Number(okhttp[4]) : null,
      });
      continue;
    }

    const volley = line.match(
      /HTTP response for request=<\s*\[\s*([A-Z]+)?\s*\]\s+(https?:\/\/\S+)[\s\S]*?lifetime=(\d+)/i
    );
    if (volley) {
      const status = line.match(/\brc=(\d{3})\b/i);
      const size = line.match(/\bsize=(\d+)\b/i);
      pushCall(calls, line, {
        method: asMethod(volley[1]),
        endpoint: sanitizeEndpoint(volley[2]),
        status: status ? Number(status[1]) : null,
        durationMs: Number(volley[3]),
        reqBytes: null,
        resBytes: size ? Number(size[1]) : null,
      });
      continue;
    }

    const cronet = line.match(
      /method=(GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)\s+url=(https?:\/\/\S+)\s+status=(\d{3})\s+durationMs=(\d+)/i
    );
    if (cronet) {
      pushCall(calls, line, {
        method: asMethod(cronet[1]),
        endpoint: sanitizeEndpoint(cronet[2]),
        status: Number(cronet[3]),
        durationMs: Number(cronet[4]),
        reqBytes: null,
        resBytes: null,
      });
      continue;
    }

    const urlConnection = line.match(
      /\b(GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)\s+(https?:\/\/\S+)\s+took\s+(\d+)\s*ms(?:\s+status=(\d{3}))?/i
    );
    if (urlConnection) {
      pushCall(calls, line, {
        method: asMethod(urlConnection[1]),
        endpoint: sanitizeEndpoint(urlConnection[2]),
        status: urlConnection[4] ? Number(urlConnection[4]) : null,
        durationMs: Number(urlConnection[3]),
        reqBytes: null,
        resBytes: null,
      });
    }
  }

  return calls;
}

/** Screen, radio, and memory transitions that logcat actually printed. */
export function parseOsStateLines(logText: string): ParsedOsEvent[] {
  const events: ParsedOsEvent[] = [];
  for (const line of logText.split(/\n/)) {
    const lower = line.toLowerCase();
    let type: SystemEventRecord['type'] | null = null;
    let detail = '';
    if (lower.includes('going to sleep') || /displaypowercontroller.*state=off/i.test(line)) {
      type = 'SCREEN_LOCK';
      detail = 'Display turned off';
    } else if (lower.includes('waking up from') || /displaypowercontroller.*state=on/i.test(line)) {
      type = 'SCREEN_UNLOCK';
      detail = 'Display turned on';
    } else if (/switching to new default network/i.test(line)) {
      type = 'NETWORK_CHANGE';
      const kind = /wifi/i.test(line) ? 'Wi-Fi' : /mobile|cell/i.test(line) ? 'cellular' : 'a new network';
      detail = `Default network changed to ${kind}`;
    } else if (/lowmemorykiller|ontrimmemory/i.test(line)) {
      type = 'LOW_MEMORY';
      detail = 'System reported memory pressure';
    }
    if (!type) continue;
    events.push({ dedupeKey: line.slice(0, 240), type, detail });
  }
  return events;
}
