import type { CpuHotspotNode, FlameFrame, ThreadCpuSample, ThreadStackSample } from '../types';

const IOS_STATE: Record<string, ThreadCpuSample['state']> = {
  runnable: 'RUNNABLE',
  waiting: 'WAITING',
  suspended: 'WAITING',
  idle: 'WAITING',
  uninterruptible: 'BLOCKED',
  terminating: 'TIMED_WAITING',
  terminated: 'TIMED_WAITING',
};

function categoryFor(symbol: string): CpuHotspotNode['category'] {
  if (/network|socket|ssl|cfnetwork|okhttp/i.test(symbol)) return 'Network';
  if (/json|xml|pars/i.test(symbol)) return 'JSON/Parsing';
  if (/crypt|ssl|aes/i.test(symbol)) return 'Crypto';
  if (/sdk|react|flutter/i.test(symbol)) return 'SDK';
  return 'UI Thread';
}

/** Symbolicated pymobiledevice3 stackshot text, one process and one thread block at a time. */
export function parseStackshotText(text: string, processName?: string): ThreadStackSample[] {
  const threads: ThreadStackSample[] = [];
  let current: ThreadStackSample | null = null;
  let inProcess = processName == null;
  const wanted = processName?.toLowerCase() ?? '';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\u001b\[[0-9;]*m/g, '');
    const process = line.match(/^(\S.*?)\s+\[(\d+)\]/);
    if (process && !line.startsWith(' ')) {
      const name = process[1].trim().toLowerCase();
      inProcess = !wanted || name === wanted || name.includes(wanted) || wanted.includes(name);
      current = null;
      continue;
    }
    if (!inProcess) continue;
    const thread = line.match(/^\s+Thread\s+(\d+)\b(.*)$/);
    if (thread) {
      const rest = thread[2].trim();
      const name = rest.split(/\s+/).find((part) => part && !/^(waiting|suspended|runnable|idle|uninterruptible|terminating|terminated|pri|cpu|wait|continuation|user-)/i.test(part)) ?? `Thread ${thread[1]}`;
      const state = rest.match(/\b(waiting|suspended|runnable|idle|uninterruptible|terminating|terminated)\b/i)?.[1] ?? 'unknown';
      current = { tid: Number(thread[1]), name, state, frames: [] };
      threads.push(current);
      continue;
    }
    const frame = line.match(/^\s+\d+\s+(.+)$/);
    if (frame && current) current.frames.push(frame[1].replace(/\s+/g, ' ').trim());
  }
  return threads.filter((thread) => thread.frames.length > 0 || thread.name);
}

/** Raw stackshot JSON. Frames stay as addresses unless the JSON already named them. */
export function parseStackshotJson(text: string, processName?: string, pid?: number | null): ThreadStackSample[] {
  const start = text.indexOf('{');
  if (start < 0) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start));
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== 'object') return [];
  const root = parsed as Record<string, unknown>;
  const tasks = (root.task_snapshots ?? (root.kcdata_stackshot as Record<string, unknown> | undefined)?.task_snapshots) as Record<string, Record<string, unknown>> | undefined;
  if (!tasks || typeof tasks !== 'object') return [];
  const wanted = processName?.toLowerCase() ?? '';
  const threads: ThreadStackSample[] = [];
  for (const [taskPid, task] of Object.entries(tasks)) {
    const info = (task.task_snapshot ?? {}) as Record<string, unknown>;
    const name = String(info.ts_p_comm ?? '');
    const matchesPid = pid != null && Number(taskPid) === pid;
    const matchesName = wanted && name.toLowerCase().includes(wanted);
    if ((pid != null || wanted) && !matchesPid && !matchesName) continue;
    const snapshots = (task.thread_snapshots ?? {}) as Record<string, Record<string, unknown>>;
    for (const [threadId, snapshot] of Object.entries(snapshots)) {
      const threadInfo = (snapshot.thread_snapshot ?? {}) as Record<string, unknown>;
      const frames: string[] = [];
      for (const key of ['kernel_stack_frames', 'user_stack_frames'] as const) {
        const rows = snapshot[key];
        if (!Array.isArray(rows)) continue;
        for (const row of rows) {
          if (!row || typeof row !== 'object') continue;
          const frame = row as Record<string, unknown>;
          const symbol = typeof frame.symbol === 'string' ? frame.symbol : '';
          const image = typeof frame.image === 'string' ? frame.image : '';
          const address = Number(frame.lr ?? frame.address);
          if (symbol) frames.push(image ? `${image} ${symbol}` : symbol);
          else if (Number.isFinite(address) && address !== 0) frames.push(`0x${address.toString(16)}`);
        }
      }
      const stateBits = Number(threadInfo.ths_state ?? 0);
      const state = stateBits & 0x04 ? 'runnable' : stateBits & 0x08 ? 'uninterruptible' : stateBits & 0x01 ? 'waiting' : 'unknown';
      threads.push({
        tid: Number(threadId),
        name: String(snapshot.pth_name || snapshot.dispatch_queue_label || `Thread ${threadId}`),
        state,
        frames,
      });
    }
  }
  return threads;
}

export function parseStackshot(text: string, processName?: string, pid?: number | null): ThreadStackSample[] {
  const fromText = parseStackshotText(text, processName);
  if (fromText.length > 0) return fromText;
  return parseStackshotJson(text, processName, pid);
}

/** debuggerd -b output. A denied dump returns no threads. */
export function parseDebuggerd(text: string): ThreadStackSample[] {
  if (!text.trim() || /failed|denied|not permitted|No such process/i.test(text) && !/sysTid=/.test(text)) return [];
  const threads: ThreadStackSample[] = [];
  let current: ThreadStackSample | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trimEnd();
    const header = line.match(/^"([^"]+)"/);
    if (header) {
      current = { tid: 0, name: header[1], state: 'unknown', frames: [] };
      threads.push(current);
      continue;
    }
    const sysTid = line.match(/\bsysTid=(\d+)/);
    if (sysTid && current) current.tid = Number(sysTid[1]);
    const state = line.match(/\bstate=([A-Z])/);
    if (state && current) current.state = state[1] === 'R' ? 'runnable' : state[1] === 'S' ? 'waiting' : state[1] === 'D' ? 'uninterruptible' : state[1];
    const frame = line.match(/(?:native:\s*)?#\d+\s+pc\s+[0-9a-f]+\s+(\S+)(?:\s+\(([^)]+)\))?/i);
    if (frame && current) {
      const image = frame[1].split('/').pop() ?? frame[1];
      current.frames.push(frame[2] ? `${image} ${frame[2]}` : image);
    }
  }
  return threads.filter((thread) => thread.frames.length > 0);
}

export function threadSamplesFromStacks(stacks: ThreadStackSample[]): ThreadCpuSample[] {
  return stacks.slice(0, 40).map((thread) => ({
    tid: thread.tid,
    name: thread.name,
    state: IOS_STATE[thread.state.toLowerCase()] ?? (thread.state === 'R' ? 'RUNNABLE' : 'WAITING'),
    cpuPercent: 0,
    cpuTimeMs: 0,
  }));
}

/** Frame share across the captured stacks. This is not a CPU percentage. */
export function stacksToHotspots(stacks: ThreadStackSample[]): { hotspots: CpuHotspotNode[]; flames: FlameFrame[] } {
  const counts = new Map<string, { count: number; thread: string }>();
  for (const thread of stacks) {
    const seen = new Set<string>();
    for (const frame of thread.frames) {
      if (seen.has(frame)) continue;
      seen.add(frame);
      const current = counts.get(frame) ?? { count: 0, thread: thread.name };
      current.count += 1;
      counts.set(frame, current);
    }
  }
  const total = Math.max(1, stacks.length);
  const hotspots = [...counts.entries()]
    .sort((left, right) => right[1].count - left[1].count)
    .slice(0, 12)
    .map(([symbol, row], index) => ({
      id: `HS_${index}`,
      symbol,
      thread: row.thread,
      selfCpuPercent: Number(((row.count / total) * 100).toFixed(1)),
      totalCpuPercent: Number(((row.count / total) * 100).toFixed(1)),
      sampleMs: 0,
      category: categoryFor(symbol),
    }));
  const main = stacks.find((thread) => /main|ui/i.test(thread.name)) ?? stacks[0];
  const flames: FlameFrame[] = (main?.frames ?? []).slice(0, 16).map((frame, depth, all) => ({
    id: `FL_${depth}`,
    name: frame,
    depth,
    startPct: 0,
    widthPct: 100,
    selfMs: 0,
    totalMs: all.length - depth,
    category: categoryFor(frame),
  }));
  return { hotspots, flames };
}
