import test from 'node:test';
import assert from 'node:assert/strict';
import { crashFromEvent, describeJankSample, ioRateKbPerSec, parseAndroidDuration, parseArtGc, parseBatteryMah, parseDeviceEvents, parseFrameLogs, parseFrameTimeHistogram, parseProcIo, screensFromMetrics, storageFromIo } from './androidEvents';
import { resolveAdb } from './hostTools';
import type { MetricPoint } from '../types';

test('Android display durations and ANR, crash, and startup lines are parsed from logcat', () => {
  assert.equal(parseAndroidDuration('832ms'), 832);
  assert.equal(parseAndroidDuration('1s234ms'), 1234);
  const text = [
    '12-18 10:00:00.000  100  200 I ActivityTaskManager: Displayed com.example.mobile/.LoginActivity: +832ms',
    '12-18 10:00:01.000  100  200 E ActivityManager: ANR in com.example.mobile (com.example.mobile/.LoginActivity)',
    '12-18 10:00:01.100  100  200 E ActivityManager: Reason: Input dispatching timed out',
    '12-18 10:00:02.000  100  200 E AndroidRuntime: FATAL EXCEPTION: main',
    '12-18 10:00:02.100  100  200 E AndroidRuntime: Process: com.example.mobile, PID: 4321',
    '12-18 10:00:02.200  100  200 E AndroidRuntime: java.lang.IllegalStateException: boom',
    '12-18 10:00:02.300  100  200 E AndroidRuntime: \tat com.example.mobile.LoginActivity.onCreate(LoginActivity.java:10)',
  ].join('\n');
  const events = parseDeviceEvents(text, 'com.example.mobile');
  assert.equal(events.find((event) => event.kind === 'startup')?.startupMs, 832);
  assert.equal(events.find((event) => event.kind === 'startup')?.screen, 'LoginActivity');
  assert.match(events.find((event) => event.kind === 'anr')?.stack ?? '', /Input dispatching timed out/);
  assert.match(events.find((event) => event.kind === 'crash')?.title ?? '', /IllegalStateException/);
});

test('ART GC lines keep the pause and ignore the total GC time', () => {
  const gc = parseArtGc(
    [
      '12-18 10:00:00.000  100  200 I art     : Background young concurrent mark compact GC freed 1MB, paused 1.2ms total 12.4ms',
      '12-18 10:00:01.000  100  200 I art     : Background concurrent mark compact GC freed 2MB, paused 412us,123us total 23.4ms',
      '12-18 10:00:02.000  100  200 I art     : something else paused 9ms',
    ].join('\n')
  );
  assert.deepEqual(gc, { count: 2, pauseMs: 1.74 });
  assert.equal(parseArtGc('no gc here'), null);
});

test('batterystats mAh and proc io bytes are read only from the dump text', () => {
  assert.equal(parseBatteryMah('Uid u0a123: 1.45 ( cpu=0.80 wifi=0.20 )'), 1.45);
  assert.equal(parseBatteryMah('no power section'), null);
  const io = parseProcIo('rchar: 10\nread_bytes: 4096\nwrite_bytes: 2048\nsyscr: 3\nsyscw: 1\n');
  assert.equal(io.readBytes, 4096);
  assert.equal(ioRateKbPerSec(0, 4096, 1000), 4);
  assert.equal(ioRateKbPerSec(null, 4096, 1000), null);
  assert.equal(io.writeBytes, 2048);
  assert.equal(io.readOps, 3);
});

test('screen rows aggregate measured fps and leave load time empty until Displayed is seen', () => {
  const point = {
    activeScreen: 'LoginActivity',
    fps: 60,
    renderJanks: 0,
    layoutMeasureMs: 7,
    drawTimeMs: 4,
    screenLoadMs: null,
  } as MetricPoint;
  const screens = screensFromMetrics([point]);
  assert.equal(screens[0].screenName, 'LoginActivity');
  assert.equal(screens[0].avgFps, 60);
  assert.equal(screens[0].avgLoadMs, null);
});

test('frame logs keep this app Choreographer and Davey lines', () => {
  const text = [
    '12-18 13:45:01.123  4321  4321 I Choreographer: Skipped 36 frames!  The application may be doing too much work on its main thread.',
    '12-18 13:45:01.200  4321  4321 W Choreographer: Davey! duration=712ms; Flags=0',
    '12-18 13:45:01.300  9999  9999 I Choreographer: Skipped 4 frames!  The application may be doing too much work on its main thread.',
    '12-18 13:45:01.400  4321  4400 D StrictMode: android.os.strictmode.DiskReadViolation',
  ].join('\n');
  const lines = parseFrameLogs(text, 4321);
  assert.deepEqual(lines.map((line) => line.tag), ['Choreographer', 'Choreographer', 'StrictMode']);
  assert.match(lines[0].message, /Skipped 36 frames/);
  assert.equal(lines[1].level, 'WARN');
  assert.equal(parseFrameLogs(text, null).length, 4);
});

test('gfxinfo histogram keeps buckets that have a count', () => {
  assert.deepEqual(parseFrameTimeHistogram('HISTOGRAM: 8ms=40 16ms=12 32ms=0 48ms=4'), [
    { ms: 8, count: 40 },
    { ms: 16, count: 12 },
    { ms: 48, count: 4 },
  ]);
});

test('jank sample notes name the gfxinfo counters and a GC pause', () => {
  const notes = describeJankSample({ missedVsync: 2, slowUiThread: 0, slowBitmapUploads: 1, gcPauseMs: 4.5, deadlineMissed: null });
  assert.match(notes[0], /Missed Vsync/);
  assert.match(notes[1], /Slow bitmap uploads/);
  assert.match(notes[2], /GC paused the process for 4.5 ms/);
});

test('a crash leaves network and screen empty when the sample did not report them', () => {
  const crash = crashFromEvent(
    { kind: 'crash', title: 'IllegalStateException', stack: 'boom', threadName: 'unknown', startupMs: null, screen: null, dedupeKey: 'crash' },
    1200,
    { sessionId: 'SESSION_TEST', application: { version: '1.0' }, device: { model: 'Pixel' }, metrics: [] }
  );
  assert.equal(crash.networkState, null);
  assert.equal(crash.lastScreen, '');
  assert.equal(crash.cpuAtCrash, null);
});

test('file IO leaves the low-storage flag empty until that event is stored', () => {
  const summary = storageFromIo(null, { readBytes: 4096, writeBytes: 2048, readOps: 3, writeOps: 1 }, undefined);
  assert.equal(summary?.lowStorageWarning, null);
  assert.equal(summary?.fileReadMb, 0);
});

test('adb resolves to the command name when no SDK directory is present', () => {
  const resolved = resolveAdb({ ADB_PATH: '', ANDROID_HOME: '', ANDROID_SDK_ROOT: '', LOCALAPPDATA: '' }, 'linux');
  assert.equal(resolved, 'adb');
});
