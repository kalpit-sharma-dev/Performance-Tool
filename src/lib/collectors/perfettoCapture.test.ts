import assert from 'node:assert/strict';
import test from 'node:test';
import { cpuProfileConfig, heapProfileConfig, lightTraceArgs, parseTraceDurationSec, systemTraceConfig } from './perfettoCapture';

test('trace duration accepts only the offered windows and otherwise uses 10 seconds', () => {
  assert.equal(parseTraceDurationSec(3), 3);
  assert.equal(parseTraceDurationSec(20), 20);
  assert.equal(parseTraceDurationSec(7), 10);
  assert.equal(parseTraceDurationSec(undefined), 10);
});

test('the system trace config asks Perfetto for FrameTimeline, binder, and the profiled app', () => {
  const config = systemTraceConfig('com.example.app', 10);
  assert.match(config, /android\.surfaceflinger\.frametimeline/);
  assert.match(config, /binder\/binder_transaction/);
  assert.match(config, /atrace_apps: "com.example.app"/);
  assert.match(config, /duration_ms: 10000/);
  assert.doesNotMatch(config, /heapprofd/);
});

test('the light fallback still records binder and the app, without inventing a second timeline', () => {
  const args = lightTraceArgs('/data/misc/perfetto-traces/mpidp.pftrace', 3, 'com.example.app');
  assert.deepEqual(args.slice(0, 6), ['shell', 'perfetto', '-o', '/data/misc/perfetto-traces/mpidp.pftrace', '-t', '3s']);
  assert.ok(args.includes('binder_driver'));
  assert.ok(args.includes('com.example.app'));
});

test('a heap profile targets the package and does not reuse the system trace config', () => {
  const config = heapProfileConfig('com.example.app', 10);
  assert.match(config, /android\.heapprofd/);
  assert.match(config, /process_cmdline: "com.example.app"/);
  assert.doesNotMatch(config, /frametimeline/);
});

test('a CPU profile samples the package call stacks and does not reuse the heap config', () => {
  const config = cpuProfileConfig('com.example.app', 3);
  assert.match(config, /linux\.perf/);
  assert.match(config, /target_cmdline: "com.example.app"/);
  assert.match(config, /duration_ms: 3000/);
  assert.doesNotMatch(config, /heapprofd/);
});
