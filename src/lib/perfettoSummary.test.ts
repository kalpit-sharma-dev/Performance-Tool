import assert from 'node:assert/strict';
import test from 'node:test';
import { packagePredicate, parseCsv, resolveTraceProcessor, summaryFromQueryRows } from './perfettoSummary';

test('trace processor CSV keeps jank types and thread wait from the query rows', () => {
  const frames = parseCsv('jank_type,frames\nNone,8\nApp Deadline Missed,2\nSurfaceFlinger CPU Deadline Missed,1\n');
  const waits = parseCsv('running_ms,runnable_ms,sleeping_ms,uninterruptible_ms\n12.5,3,40,1.5\n');
  const binder = parseCsv('binder_count,binder_ms\n4,2.25\n');
  const summary = summaryFromQueryRows('trace_1.pftrace', 'com.example.app', frames, waits, binder);
  assert.equal(summary.analyzed, true);
  assert.equal(summary.frameCount, 11);
  assert.deepEqual(summary.jank, [
    { jankType: 'App Deadline Missed', frames: 2 },
    { jankType: 'SurfaceFlinger CPU Deadline Missed', frames: 1 },
  ]);
  assert.equal(summary.threadWait?.runnableMs, 3);
  assert.equal(summary.binderCount, 4);
  assert.equal(summary.binderMs, 2.25);
});

test('trace processor status lines are ignored before the CSV header', () => {
  const rows = parseCsv('Trace loaded: 1 MB\n\nQuery executed in 0 ms\n"running_ms","runnable_ms"\n12.5,3\n');
  assert.equal(rows[0]?.running_ms, '12.5');
  assert.equal(rows[0]?.runnable_ms, '3');
});

test('an empty FrameTimeline result does not invent jank rows', () => {
  const summary = summaryFromQueryRows('trace_1.pftrace', 'com.example.app', [], [], []);
  assert.equal(summary.frameCount, null);
  assert.deepEqual(summary.jank, []);
  assert.equal(summary.threadWait, null);
  assert.match(summary.note, /FrameTimeline had no rows/);
});

test('a long package name also matches the 15-character process name Perfetto stores', () => {
  const predicate = packagePredicate('com.example.application');
  assert.match(predicate, /process\.name = 'com\.example\.application'/);
  assert.match(predicate, /process\.name = 'com\.example\.app'/);
  assert.doesNotMatch(packagePredicate('com.example.app'), /com\.example\.ap'/);
});

test('trace processor is unresolved when the configured path is missing', () => {
  const previous = process.env.TRACE_PROCESSOR_PATH;
  const previousPath = process.env.PATH;
  process.env.TRACE_PROCESSOR_PATH = '/tmp/mpidp-missing-trace-processor';
  process.env.PATH = '/tmp/mpidp-empty-path';
  try {
    assert.equal(resolveTraceProcessor(), null);
  } finally {
    if (previous == null) delete process.env.TRACE_PROCESSOR_PATH;
    else process.env.TRACE_PROCESSOR_PATH = previous;
    if (previousPath == null) delete process.env.PATH;
    else process.env.PATH = previousPath;
  }
});
