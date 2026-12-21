import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

export interface PerfettoJankCount {
  jankType: string;
  frames: number;
}

export interface PerfettoThreadWait {
  runningMs: number | null;
  runnableMs: number | null;
  sleepingMs: number | null;
  uninterruptibleMs: number | null;
}

export interface PerfettoTraceSummary {
  file: string;
  packageName: string;
  analyzed: boolean;
  note: string;
  frameCount: number | null;
  jank: PerfettoJankCount[];
  threadWait: PerfettoThreadWait | null;
  binderCount: number | null;
  binderMs: number | null;
}

function executableOnPath(name: string): string | null {
  const extensions = process.platform === 'win32' ? ['', '.exe', '.cmd', '.bat'] : [''];
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue;
    for (const extension of extensions) {
      const candidate = path.join(dir, `${name}${extension}`);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

export function resolveTraceProcessor(): string | null {
  const candidates = [
    process.env.TRACE_PROCESSOR_PATH,
    path.join(process.cwd(), 'tools', 'trace_processor'),
    'trace_processor',
    'trace_processor_shell',
  ].filter((value): value is string => Boolean(value));
  for (const candidate of candidates) {
    if (candidate.includes('/') || candidate.includes('\\')) {
      if (existsSync(candidate)) return candidate;
      continue;
    }
    const found = executableOnPath(candidate);
    if (found) return found;
  }
  return null;
}

export function parseCsv(text: string): Array<Record<string, string>> {
  const lines = text
    .replace(/\u001b\[[0-9;]*m/g, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const headerIndex = lines.findIndex((line) => line.includes(',') || /^"?[A-Za-z_][A-Za-z0-9_]*"?$/.test(line));
  if (headerIndex < 0) return [];
  const table = lines.slice(headerIndex).filter((line) => !line.startsWith('Query executed') && !line.startsWith('|'));
  if (table.length < 2) return [];
  const headers = splitCsvLine(table[0]);
  const linesForRows = table;
  return linesForRows.slice(1).map((line) => {
    const cells = splitCsvLine(line);
    const row: Record<string, string> = {};
    headers.forEach((header, index) => {
      row[header] = cells[index] ?? '';
    });
    return row;
  });
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      quoted = !quoted;
      continue;
    }
    if (char === ',' && !quoted) {
      cells.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  cells.push(current);
  return cells;
}

function finiteOrNull(value: string | undefined): number | null {
  if (value == null || value === '' || value === '[NULL]') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function summaryFromQueryRows(
  file: string,
  packageName: string,
  frames: Array<Record<string, string>>,
  waits: Array<Record<string, string>>,
  binder: Array<Record<string, string>>
): PerfettoTraceSummary {
  const jank = frames
    .map((row) => ({ jankType: row.jank_type || 'unknown', frames: finiteOrNull(row.frames) ?? 0 }))
    .filter((row) => row.frames > 0);
  const frameCount = jank.reduce((sum, row) => sum + row.frames, 0);
  const wait = waits[0];
  const binderRow = binder[0];
  return {
    file,
    packageName,
    analyzed: true,
    note: frameCount > 0
      ? 'FrameTimeline, thread wait, and binder totals were read from this trace with Perfetto trace processor.'
      : 'The trace was read. FrameTimeline had no rows for this package. Open the file in the Perfetto UI for the timeline.',
    frameCount: frames.length ? frameCount : null,
    jank: jank.filter((row) => row.jankType !== 'None'),
    threadWait: wait
      ? {
          runningMs: finiteOrNull(wait.running_ms),
          runnableMs: finiteOrNull(wait.runnable_ms),
          sleepingMs: finiteOrNull(wait.sleeping_ms),
          uninterruptibleMs: finiteOrNull(wait.uninterruptible_ms),
        }
      : null,
    binderCount: finiteOrNull(binderRow?.binder_count),
    binderMs: finiteOrNull(binderRow?.binder_ms),
  };
}

function runProcessor(bin: string, traceFile: string, sql: string): Promise<string> {
  const modern = !bin.endsWith('trace_processor_shell');
  const args = modern ? ['--no-agent', '--format', 'csv', 'query', traceFile, sql] : ['-q', '/dev/stdin', traceFile];
  return new Promise((resolve, reject) => {
    const child = execFile(bin, args, { timeout: 30000, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(String(stderr || error.message).trim() || 'trace processor query failed'));
        return;
      }
      resolve(String(stdout ?? ''));
    });
    if (!modern) child.stdin?.end(sql);
  });
}

export function packagePredicate(packageName: string, column = 'process.name'): string {
  const safe = packageName.replace(/[^A-Za-z0-9._]/g, '');
  const short = safe.slice(0, 15);
  const names = [`${column} = '${safe}'`, `${column} GLOB '${safe}:*'`];
  if (short && short !== safe) names.push(`${column} = '${short}'`);
  return `(${names.join(' OR ')})`;
}

export async function summarizePerfettoTrace(traceFile: string, packageName: string, fileName: string): Promise<PerfettoTraceSummary> {
  const processor = resolveTraceProcessor();
  const empty = (note: string): PerfettoTraceSummary => ({
    file: fileName,
    packageName,
    analyzed: false,
    note,
    frameCount: null,
    jank: [],
    threadWait: null,
    binderCount: null,
    binderMs: null,
  });
  if (!processor) {
    return empty('The .pftrace was saved. Install Perfetto trace_processor to read FrameTimeline, thread wait, and binder totals from it. The timeline itself stays in the Perfetto UI.');
  }
  const predicate = packagePredicate(packageName);
  const binderPredicate = packagePredicate(packageName, 'client_process');
  const query = async (sql: string): Promise<{ rows: Array<Record<string, string>>; error: string | null }> => {
    try {
      return { rows: parseCsv(await runProcessor(processor, traceFile, sql)), error: null };
    } catch (error) {
      return { rows: [], error: error instanceof Error ? error.message : 'trace processor query failed' };
    }
  };
  const frames = await query(
    `SELECT jank_type, COUNT(*) AS frames FROM actual_frame_timeline_slice JOIN process USING (upid) WHERE ${predicate} GROUP BY jank_type`
  );
  const waits = await query(
    `SELECT
       SUM(CASE WHEN thread_state.state = 'Running' THEN thread_state.dur ELSE 0 END) / 1000000.0 AS running_ms,
       SUM(CASE WHEN thread_state.state GLOB 'R*' THEN thread_state.dur ELSE 0 END) / 1000000.0 AS runnable_ms,
       SUM(CASE WHEN thread_state.state = 'S' THEN thread_state.dur ELSE 0 END) / 1000000.0 AS sleeping_ms,
       SUM(CASE WHEN thread_state.state = 'D' THEN thread_state.dur ELSE 0 END) / 1000000.0 AS uninterruptible_ms
     FROM thread_state
     JOIN thread USING (utid)
     JOIN process USING (upid)
     WHERE ${predicate} AND thread_state.dur IS NOT NULL`
  );
  let binder = await query(
    `INCLUDE PERFETTO MODULE android.binder;
     SELECT COUNT(*) AS binder_count, IFNULL(SUM(client_dur), 0) / 1000000.0 AS binder_ms
     FROM android_binder_txns
     WHERE ${binderPredicate}`
  );
  if (binder.error) {
    binder = await query(
      `SELECT COUNT(*) AS binder_count, IFNULL(SUM(slice.dur), 0) / 1000000.0 AS binder_ms
       FROM slice
       JOIN thread_track ON slice.track_id = thread_track.id
       JOIN thread USING (utid)
       JOIN process USING (upid)
       WHERE ${predicate} AND slice.name = 'binder transaction'`
    );
  }
  if (frames.error && waits.error && binder.error) {
    return empty(frames.error);
  }
  const summary = summaryFromQueryRows(fileName, packageName, frames.error ? [] : frames.rows, waits.error ? [] : waits.rows, binder.error ? [] : binder.rows);
  const missed = [
    frames.error ? 'FrameTimeline' : null,
    waits.error ? 'thread wait' : null,
    binder.error ? 'binder' : null,
  ].filter((item): item is string => Boolean(item));
  if (frames.error) {
    summary.note = 'The trace file was opened. Open it in the Perfetto UI for the timeline.';
  }
  if (missed.length > 0) {
    summary.note = `${summary.note} ${missed.join(', ')} could not be read from this file.`;
  }
  if (frames.error) summary.frameCount = null;
  return summary;
}
