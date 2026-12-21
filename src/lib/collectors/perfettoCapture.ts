import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveAdb } from './hostTools';

export const PERFETTO_DURATIONS_SEC = [3, 10, 20] as const;
export type PerfettoDurationSec = (typeof PERFETTO_DURATIONS_SEC)[number];

const LIGHT_CATEGORIES = [
  'sched',
  'freq',
  'idle',
  'am',
  'wm',
  'gfx',
  'view',
  'binder_driver',
  'dalvik',
  'input',
  'res',
  'memory',
];

export function parseTraceDurationSec(value: unknown): PerfettoDurationSec {
  const seconds = Number(value);
  if (seconds === 3 || seconds === 10 || seconds === 20) return seconds;
  return 10;
}

export function assertPackageName(packageName: string): string {
  if (!/^[A-Za-z0-9._]+$/.test(packageName)) {
    throw new Error('The package name is not safe to pass to Perfetto.');
  }
  return packageName;
}

export function systemTraceConfig(packageName: string, durationSec: PerfettoDurationSec): string {
  const app = assertPackageName(packageName);
  const categories = LIGHT_CATEGORIES.map((category) => `      atrace_categories: "${category}"`).join('\n');
  return `duration_ms: ${durationSec * 1000}
buffers: { size_kb: 32768 fill_policy: RING_BUFFER }
buffers: { size_kb: 4096 fill_policy: RING_BUFFER }
data_sources: {
  config {
    name: "linux.ftrace"
    ftrace_config {
      ftrace_events: "sched/sched_switch"
      ftrace_events: "sched/sched_waking"
      ftrace_events: "power/cpu_frequency"
      ftrace_events: "power/cpu_idle"
      ftrace_events: "binder/binder_transaction"
      ftrace_events: "binder/binder_transaction_received"
${categories}
      atrace_apps: "${app}"
    }
  }
}
data_sources: {
  config {
    name: "linux.process_stats"
    target_buffer: 1
    process_stats_config { scan_all_processes_on_start: true }
  }
}
data_sources: {
  config { name: "android.surfaceflinger.frametimeline" }
}
`;
}

export function heapProfileConfig(packageName: string, durationSec: PerfettoDurationSec): string {
  const app = assertPackageName(packageName);
  return `duration_ms: ${durationSec * 1000}
buffers: { size_kb: 32768 fill_policy: RING_BUFFER }
data_sources: {
  config {
    name: "android.heapprofd"
    heapprofd_config {
      sampling_interval_bytes: 4096
      process_cmdline: "${app}"
      shmem_size_bytes: 8388608
      block_client: true
    }
  }
}
`;
}

export function cpuProfileConfig(packageName: string, durationSec: PerfettoDurationSec): string {
  const app = assertPackageName(packageName);
  return `duration_ms: ${durationSec * 1000}
buffers: { size_kb: 32768 fill_policy: RING_BUFFER }
data_sources: {
  config {
    name: "linux.perf"
    perf_event_config {
      timebase {
        frequency: 100
        counter: SW_CPU_CLOCK
      }
      callstack_sampling {
        scope { target_cmdline: "${app}" }
      }
    }
  }
}
`;
}

export function lightTraceArgs(remote: string, durationSec: PerfettoDurationSec, packageName: string): string[] {
  return ['shell', 'perfetto', '-o', remote, '-t', `${durationSec}s`, '-a', assertPackageName(packageName), ...LIGHT_CATEGORIES];
}

function runAdb(args: string[], timeoutMs: number, stdin?: string): Promise<{ stdout: string; stderr: string; code: number; missing: boolean }> {
  return new Promise((resolve) => {
    const child = spawn(resolveAdb(), args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    let missing = false;
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', (error: NodeJS.ErrnoException) => {
      missing = error.code === 'ENOENT';
      stderr = error.message;
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({
        stdout: stdout.replace(/\r/g, ''),
        stderr: stderr.replace(/\r/g, ''),
        code: code ?? 1,
        missing,
      });
    });
    if (stdin != null) child.stdin.end(stdin);
    else child.stdin.end();
  });
}

async function pullTrace(serial: string, remote: string, destFile: string): Promise<{ bytes: number; pulledTo: string }> {
  const pulled = await runAdb(['-s', serial, 'pull', remote, destFile], 20000);
  if (pulled.code !== 0) throw new Error(pulled.stderr.trim() || 'adb pull failed');
  const bytes = statSync(destFile).size;
  if (bytes < 32) throw new Error('The phone wrote an empty Perfetto file.');
  return { bytes, pulledTo: destFile };
}

async function recordConfig(serial: string, remote: string, config: string, durationSec: PerfettoDurationSec): Promise<void> {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'mpidp-perfetto-'));
  const local = path.join(dir, 'config.pbtxt');
  const remoteConfig = '/data/local/tmp/mpidp-perfetto-config.pbtxt';
  writeFileSync(local, config);
  try {
    const pushed = await runAdb(['-s', serial, 'push', local, remoteConfig], 15000);
    if (pushed.missing) throw new Error('adb is not installed');
    if (pushed.code !== 0) {
      throw new Error(pushed.stderr.trim() || pushed.stdout.trim() || 'adb push of the Perfetto config failed');
    }
    const recorded = await runAdb(
      ['-s', serial, 'shell', 'perfetto', '--txt', '-c', remoteConfig, '-o', remote],
      durationSec * 1000 + 20000
    );
    if (recorded.missing) throw new Error('adb is not installed');
    if (recorded.code !== 0) {
      throw new Error(recorded.stderr.trim() || recorded.stdout.trim() || 'perfetto capture failed');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function captureAndroidTrace(
  serial: string,
  destFile: string,
  packageName: string,
  durationSec: PerfettoDurationSec = 10
): Promise<{ bytes: number; pulledTo: string; usedFrameTimelineConfig: boolean }> {
  if (!/^[A-Za-z0-9._:-]+$/.test(serial)) throw new Error('Invalid serial');
  const remote = '/data/misc/perfetto-traces/mpidp.pftrace';
  let usedFrameTimelineConfig = true;
  try {
    await recordConfig(serial, remote, systemTraceConfig(packageName, durationSec), durationSec);
  } catch (error) {
    const first = error instanceof Error ? error.message : 'perfetto capture failed';
    if (first === 'adb is not installed') throw error;
    const fallback = await runAdb(['-s', serial, ...lightTraceArgs(remote, durationSec, packageName)], durationSec * 1000 + 20000);
    if (fallback.missing) throw new Error('adb is not installed');
    if (fallback.code !== 0) {
      throw new Error(fallback.stderr.trim() || fallback.stdout.trim() || first);
    }
    usedFrameTimelineConfig = false;
  }
  const pulled = await pullTrace(serial, remote, destFile);
  return { ...pulled, usedFrameTimelineConfig };
}

export async function captureAndroidHeapProfile(
  serial: string,
  destFile: string,
  packageName: string,
  durationSec: PerfettoDurationSec = 10
): Promise<{ bytes: number; pulledTo: string }> {
  if (!/^[A-Za-z0-9._:-]+$/.test(serial)) throw new Error('Invalid serial');
  const remote = '/data/misc/perfetto-traces/mpidp-heap.pftrace';
  await recordConfig(serial, remote, heapProfileConfig(packageName, durationSec), durationSec);
  return pullTrace(serial, remote, destFile);
}

export async function captureAndroidCpuProfile(
  serial: string,
  destFile: string,
  packageName: string,
  durationSec: PerfettoDurationSec = 10
): Promise<{ bytes: number; pulledTo: string }> {
  if (!/^[A-Za-z0-9._:-]+$/.test(serial)) throw new Error('Invalid serial');
  const remote = '/data/misc/perfetto-traces/mpidp-cpu.pftrace';
  await recordConfig(serial, remote, cpuProfileConfig(packageName, durationSec), durationSec);
  return pullTrace(serial, remote, destFile);
}
