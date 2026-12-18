import test from 'node:test';
import assert from 'node:assert/strict';
import { ioRateKbPerSec, parseAndroidDuration, parseBatteryMah, parseDeviceEvents, parseProcIo, screensFromMetrics } from './androidEvents';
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

test('adb resolves to the command name when no SDK directory is present', () => {
  const resolved = resolveAdb({ ADB_PATH: '', ANDROID_HOME: '', ANDROID_SDK_ROOT: '', LOCALAPPDATA: '' }, 'linux');
  assert.equal(resolved, 'adb');
});
