import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS } from '../seedSessions';
import {
  parseAndroidOsFacts,
  parseAdbDevices,
  parseAndroidSample,
  parsePmPackageList,
  parseLauncherComponent,
  parseGfxinfo,
  appCpuPercentFromTicks,
  deviceCpuPercentFromProc,
  parseAppCpuTicks,
  batteryPowerMw,
  gpuPercentFromCounters,
  parseBattery,
  parseCpuinfo,
  parseCpuThreads,
  parseGetprop,
  parseGfxWindowMs,
  parseMeminfo,
  parseResumedScreen,
  parseGpuSample,
  parseThreadCount,
  parseUidIoStats,
  parseUidNetBytes,
  perCorePercent,
  splitMarkedSections,
} from './androidParse';
import { deviceFromIosInfo, iosBatteryPercent, parseIosDeviceList, parseKeyValueDump } from './iosParse';
import { androidCoreScript, androidDetailScript, androidExtraScript, attachProfileStore, joinShellScript, launchCpuFromBlob, launchCpuScript, resumeProfile, startReplayProfile, stopProfile } from './profileLoop';
import { buildReplaySample, expectedReplayPoint } from './replayCapture';

test('marked adb sections still split when Windows adb returns CRLF', () => {
  const blob = '\r\n---CPUINFO---\r\ncpu line\r\n---MEMINFO---\r\nmem line\r\n';
  const sections = splitMarkedSections(blob);
  assert.equal(sections.CPUINFO.trim(), 'cpu line');
  assert.equal(sections.MEMINFO.trim(), 'mem line');
});

test('adb shell join keeps a command after then instead of a semicolon', () => {
  const joined = joinShellScript(`echo ---PROC---
if [ -n "$uid" ] && [ -r /proc/net/xt_qtaguid/stats ]; then
  rx=$(cat /proc/uid_stat/$uid/tcp_rcv)
fi
echo done`);
  assert.equal(joined.includes('then;'), false);
  assert.match(joined, /then rx=/);
  assert.match(joined, /fi; echo done/);
});

test('launcher resolution keeps the activity for the selected package', () => {
  const text = `priority=0 preferredOrder=0 match=0x108000 specificIndex=-1 isDefault=true
com.other.app/.MainActivity
com.hdfcbank.mb.uat/com.hdfcbank.mb.uat.MainActivity
`;
  assert.equal(parseLauncherComponent(text, 'com.hdfcbank.mb.uat'), 'com.hdfcbank.mb.uat/com.hdfcbank.mb.uat.MainActivity');
  assert.equal(parseLauncherComponent('No activity found\n', 'com.hdfcbank.mb.uat'), null);
});

test('pm package list keeps package names and ignores version text', () => {
  const names = parsePmPackageList(`package:com.google.android.apps.translate
package:com.example.mobile versionCode:12
WARNING: skipped
package:com.example.mobile
package:not-a-name
`);
  assert.deepEqual(names, ['com.example.mobile', 'com.google.android.apps.translate']);
});

test('adb device list keeps unauthorized devices out of the connected set', () => {
  const rows = parseAdbDevices(`List of devices attached
emulator-5554          device product:sdk_gphone64_arm64 model:sdk_gphone64_arm64 device:emu64a transport_id:1
R5CW12345              device usb:1-1 product:husky model:Pixel_9_Pro device:husky transport_id:2
R5CW99999              unauthorized usb:1-2 transport_id:3
`);
  assert.equal(rows.length, 3);
  assert.equal(rows[1].serial, 'R5CW12345');
  assert.equal(rows[1].model, 'Pixel 9 Pro');
  assert.equal(rows[1].usb, true);
  assert.equal(rows[0].emulator, true);
  assert.equal(rows[2].state, 'unauthorized');
});

test('cpuinfo sums the app process and its following thread rows', () => {
  const text = `12% 10/com.example.mobile: 8% user + 4% kernel
  + 6% 11/RenderThread: 4% user + 2% kernel
  3% 12/system_server: 2% user + 1% kernel
  + 1% 13/binder:1: 1% user + 0% kernel
48% TOTAL: 20% user + 10% kernel`;
  const parsed = parseCpuinfo(text, 'com.example.mobile');
  assert.equal(parsed.appCpuPercent, 12);
  assert.equal(parsed.deviceCpuPercent, 48);
  const threads = parseCpuThreads(text, 'com.example.mobile', 1000);
  assert.deepEqual(
    threads.map((thread) => [thread.name, thread.cpuPercent]),
    [
      ['process', 12],
      ['RenderThread', 6],
    ]
  );
});

test('cpuinfo keeps a newly added process and every process of the package', () => {
  const text = ` +18% 4321/com.example.mobile: 10% user + 8% kernel
  + 9% 4322/RenderThread: 6% user + 3% kernel
  4% 2/com.example.mobile:sandboxed: 3% user + 1% kernel
  2% 9/u0a12:com.example.mobile: 1% user + 1% kernel
  -3% 8/com.example.mobile:old: 2% user + 1% kernel
  7% 10/com.example.mobile.other: 4% user + 3% kernel
11% TOTAL: 6% user + 5% kernel`;
  const parsed = parseCpuinfo(text, 'com.example.mobile');
  assert.equal(parsed.appCpuPercent, 27);
  assert.equal(parsed.deviceCpuPercent, 11);
  const threads = parseCpuThreads(text, 'com.example.mobile', 1000);
  assert.deepEqual(
    threads.map((thread) => [thread.name, thread.cpuPercent]),
    [
      ['process', 18],
      ['RenderThread', 9],
      ['process', 4],
      ['process', 2],
      ['process', 3],
    ]
  );
});

test('app cpu from /proc stat is the tick delta over wall time', () => {
  const curr = parseAppCpuTicks(`STAT:4321 (com.example.mobile) S 1 1 1 0 -1 0 0 0 0 0 200 50 0 0
STAT:4322 (com.example.mobile:sandboxed) S 1 1 1 0 -1 0 0 0 0 0 80 20 0 0
STAT:9999 (other) S 1 1 1 0 -1 0 0 0 0 0 500 500 0 0`);
  assert.deepEqual(curr, { '4321': 250, '4322': 100, '9999': 1000 });
  const named = parseAppCpuTicks('12 (My App (beta)) S 1 1 1 0 -1 4194304 0 0 0 0 40 10 0 0');
  assert.deepEqual(named, { '12': 50 });
  assert.equal(appCpuPercentFromTicks({ '4321': 100, '4322': 100 }, curr, 1000, 100), 150);
  assert.equal(appCpuPercentFromTicks({ '4321': 250, '4322': 100 }, curr, 1000, 100), 0);
  assert.equal(appCpuPercentFromTicks({ '1': 0 }, curr, 1000, 100), null);
  assert.equal(appCpuPercentFromTicks(null, curr, 1000, 100), null);
});

test('device cpu from /proc/stat is 0-100 and counts iowait as used', () => {
  assert.equal(deviceCpuPercentFromProc('cpu 0 0 0 0 0 0 0 0\n', 'cpu 50 0 0 50 0 0 0 0\n'), 50);
  assert.equal(deviceCpuPercentFromProc('cpu 0 0 0 100 0 0 0 0\n', 'cpu 0 0 0 100 50 0 0 0\n'), 100);
  assert.equal(deviceCpuPercentFromProc(null, 'cpu 50 0 0 50 0 0 0 0\n'), null);
});

test('proc counters replace a stale dumpsys cpu snapshot', () => {
  const raw = buildReplaySample(0);
  raw.cpuinfo = `1% 4321/com.example.mobile: 1% user + 0% kernel\n99% TOTAL: 1% user + 1% kernel`;
  raw.appStat = 'STAT:4321 (com.example.mobile) S 1 1 1 0 -1 0 0 0 0 0 200 50 0 0';
  raw.prevAppTicks = { '4321': 100 };
  raw.appElapsedMs = 1000;
  raw.clkTck = 100;
  const parsed = parseAndroidSample(raw);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.point.appCpuPercent, 150);
  assert.equal(parsed.point.deviceCpuPercent, expectedReplayPoint(0).deviceCpuPercent);
  assert.equal(parsed.warnings.some((warning) => warning.includes('had no rows')), false);
});

test('a quiet app reports 0% once two /proc reads exist', () => {
  const raw = buildReplaySample(1);
  raw.cpuinfo = '11% TOTAL: 6% user + 5% kernel';
  raw.appStat = 'STAT:4321 (com.example.mobile) S 1 1 1 0 -1 0 0 0 0 0 40 10 0 0';
  raw.prevAppTicks = { '4321': 50 };
  raw.appElapsedMs = 1000;
  raw.clkTck = 100;
  const parsed = parseAndroidSample(raw);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.point.appCpuPercent, 0);
  assert.equal(parsed.warnings.some((warning) => warning.includes('had no rows')), false);
});

test('live gfx, screen, battery, threads, and netstats use the phone text', () => {
  const gfx = parseGfxinfo('Stats since: 2s500ms ago\nTotal frames rendered: 150\nJanky frames: 3 (2.00%)\n', 1000, 60);
  assert.equal(gfx.fps, 60);
  assert.equal(gfx.renderJanks, 3);
  assert.equal(parseGfxWindowMs('Stats since: 2m 0s 0ms\n'), 120000);
  assert.equal(parseGfxWindowMs('Stats since: 2500000000ns ago\n'), 2500);
  assert.equal(parseThreadCount('THREADS:     142\n'), 142);

  const screen = parseResumedScreen(
    'topResumedActivity=ActivityRecord{abc u0 com.hdfcbank.mb.uat/com.hdfcbank.mb.uat.MainActivity t22}',
    'com.hdfcbank.mb.uat'
  );
  assert.equal(screen.screen, 'MainActivity');
  assert.deepEqual(screen.warnings, []);
  assert.equal(
    parseResumedScreen('mResumedActivity=ActivityRecord{abc u0 com.example.mobile/.DashboardActivity t2}', 'com.example.mobile').screen,
    'DashboardActivity'
  );

  const battery = parseBattery('level: 80\ntemperature: 310\nstatus: 3\ncurrent now: -180000\nvoltage_now: 4320000\n');
  assert.equal(battery.level, 80);
  assert.equal(battery.tempC, 31);
  assert.equal(battery.currentMa, -180);
  assert.equal(battery.voltageMv, 4320);

  const bytes = parseUidNetBytes(
    `iface=wlan0 uid=10234 set=DEFAULT rxBytes=2048 txBytes=1024
iface=wlan0 uid=10234 set=DEFAULT rxBytes=2048 txBytes=1024
iface=rmnet0 uid=10234 rxBytes=1024 txBytes=512
iface=wlan0 uid=102340 rxBytes=99999 txBytes=99999
bucket rxBytes=50 txBytes=10`,
    10234
  );
  assert.deepEqual(bytes, { rx: 3072, tx: 1536 });

  const memory = parseMeminfo(
    `App Summary
           Java Heap:    180224
         Native Heap:    143360
               TOTAL:    380000                          500000
           TOTAL RSS:    420000
      TOTAL SWAP PSS:         0`,
    'MemTotal:        8024124 kB\nMemAvailable:    3011224 kB\n'
  );
  assert.equal(memory.appPssMb, 371.09);
  assert.equal(memory.appRssMb, Number((420000 / 1024).toFixed(2)));
  assert.equal(memory.javaMb, 176);
  assert.equal(memory.nativeMb, 140);
  assert.equal(memory.deviceUsedMb, 4895.41);

  const raw = buildReplaySample(0);
  raw.prevNetRxBytes = 0;
  raw.prevNetTxBytes = 0;
  raw.netRxBytes = 1024 * 100;
  raw.netTxBytes = 1024 * 40;
  raw.appElapsedMs = 2000;
  raw.intervalMs = 1000;
  const parsed = parseAndroidSample(raw);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.point.networkDownloadKb, 50);
  assert.equal(parsed.point.networkUploadKb, 20);
});

test('uid io, gpu sysfs, and battery power fill the gaps gfxinfo and proc io leave', () => {
  assert.deepEqual(
    parseUidIoStats('10234 10 20 1000 200 30 40 3000 400 1 2\n10235 1 1 9 9 1 1 9 9 1 1', 10234),
    { readBytes: 4000, writeBytes: 600 }
  );
  assert.equal(parseUidIoStats('10234 1 2 3', 10234), null);
  const pixel = parseGpuSample('PCT:37\n');
  assert.equal(gpuPercentFromCounters(pixel, null, null), 37);
  const adreno = parseGpuSample('BUSY:43 128\n');
  assert.equal(gpuPercentFromCounters(adreno, null, null), 33.6);
  const cumulative = parseGpuSample('BUSY:5000000000000 20000000000000\n');
  assert.equal(gpuPercentFromCounters(cumulative, null, null), null);
  assert.equal(gpuPercentFromCounters(cumulative, 4000000000000, 18000000000000), 50);
  assert.equal(batteryPowerMw(-280, 4120), -1153.6);
});

test('per-core percentages come from /proc/stat deltas', () => {
  const prev = 'cpu0 1000 0 0 1000 0 0 0 0\ncpu1 1000 0 0 1000 0 0 0 0';
  const curr = 'cpu0 1040 0 0 1060 0 0 0 0\ncpu1 1010 0 0 1090 0 0 0 0';
  assert.deepEqual(perCorePercent(prev, curr), [40, 10]);
  assert.equal(perCorePercent(null, curr), null);
});

test('replay capture parses fps, render, cpu, and memory for every frame', () => {
  for (let index = 0; index < 8; index += 1) {
    const expected = expectedReplayPoint(index);
    const parsed = parseAndroidSample(buildReplaySample(index));
    assert.equal(parsed.ok, true);
    if (!parsed.ok) continue;
    assert.equal(parsed.point.appCpuPercent, expected.appCpuPercent);
    assert.equal(parsed.point.deviceCpuPercent, expected.deviceCpuPercent);
    assert.equal(parsed.point.fps, expected.fps);
    assert.equal(parsed.point.renderJanks, expected.renderJanks);
    if (expected.renderJanks > 0) {
      assert.ok((parsed.point.jankFrames?.length ?? 0) > 0);
      assert.match(parsed.point.jankFrames?.[0].cause ?? '', /Layout and measure/);
      assert.ok((parsed.point.jankFrames?.[0].inputLatencyMs ?? 0) > 0);
      assert.equal(parsed.point.missedVsync, expected.renderJanks);
      assert.equal(parsed.point.frameHistogram?.length, 3);
      assert.equal(parsed.point.gpuFrameMs, 9);
      assert.ok((parsed.point.hotThreads ?? []).some((thread) => thread.name === 'RenderThread'));
      assert.ok((parsed.point.memoryParts ?? []).some((part) => part.component === 'Graphics'));
    } else {
      assert.equal(parsed.point.jankFrames, undefined);
    }
    assert.equal(parsed.point.layoutMeasureMs, expected.layoutMeasureMs);
    assert.equal(parsed.point.drawTimeMs, expected.drawTimeMs);
    assert.equal(parsed.point.inputEventsMs, expected.inputEventsMs);
    assert.equal(parsed.point.animationsMs, expected.animationsMs);
    assert.equal(parsed.point.appMemoryMb, expected.appMemoryMb);
    assert.equal(parsed.point.residentMemoryMb, expected.residentMemoryMb);
    assert.equal(parsed.point.dalvikMemoryMb, expected.javaMb);
    assert.equal(parsed.point.nativeMemoryMb, expected.nativeMb);
    assert.equal(parsed.point.heapUsedMb, expected.heapUsedMb);
    assert.equal(parsed.point.heapAllocatedMb, expected.heapAllocatedMb);
    assert.equal(parsed.point.activeScreen, expected.screen);
    assert.equal(parsed.point.batteryPercent, expected.batteryPercent);
    assert.equal(parsed.point.batteryTempC, expected.batteryTempC);
    assert.equal(parsed.point.thermalState, expected.thermalState);
    assert.equal(parsed.point.threads, expected.threads);
    assert.deepEqual(parsed.point.perCoreCpuPercent, expected.perCoreCpuPercent);
    assert.equal(parsed.point.networkUploadKb, expected.networkUploadKb);
    assert.equal(parsed.point.networkDownloadKb, expected.networkDownloadKb);
    assert.equal(parsed.point.networkSpeedMbps, expected.networkSpeedMbps);
    assert.equal(parsed.point.frameP50Ms, 12);
    assert.equal(parsed.point.frameP95Ms, 28);
    assert.equal(parsed.point.viewCount, 86);
    assert.equal(parsed.point.activityCount, 2);
    assert.equal(parsed.point.networkType, 'Wi-Fi');
    assert.equal(parsed.point.batteryCurrentMa, -(280 + index * 25));
    assert.equal(parsed.point.batteryVoltageMv, 4120 - index * 8);
    assert.equal(parsed.point.signalDbm, -42 - index);
    assert.equal(parsed.point.gpuPercent, 18 + index * 4);
    assert.equal(parsed.point.devicePowerMw, batteryPowerMw(parsed.point.batteryCurrentMa ?? null, parsed.point.batteryVoltageMv ?? null));
    assert.equal(parsed.point.hotCorePercent, Math.max(...(parsed.point.perCoreCpuPercent ?? [])));
    assert.equal(parsed.point.cpuFreqMhz, Math.round((1_800_000 + index * 80_000 + 1_200_000 + index * 40_000) / 2 / 1000));
    assert.ok(parsed.components.some((row) => row.group === 'thermal' && row.name === 'cpu-0'));
    assert.ok(parsed.components.some((row) => row.group === 'sensor' && row.name.includes('Accelerometer')));
    assert.equal(parsed.point.energyScore, null);
    assert.ok(parsed.memoryByComponent.some((slice) => slice.component === 'Java Heap' && slice.allocatedMb > 0));
    assert.ok(parsed.threadSamples.some((thread) => thread.name === 'RenderThread' && thread.cpuPercent > 0));
  }
});

test('a sample without frame stats keeps cpu and memory and leaves fps empty', () => {
  const raw = buildReplaySample(0);
  raw.gfxinfo = '';
  const parsed = parseAndroidSample(raw);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.point.fps, null);
  assert.equal(parsed.point.renderJanks, null);
  assert.ok(parsed.point.appCpuPercent != null);
  assert.ok(parsed.point.appMemoryMb != null);
  assert.ok(parsed.warnings.some((warning) => warning.toLowerCase().includes('gfxinfo')));
});

test('missing thermal status and heap columns stay empty', () => {
  const raw = buildReplaySample(0);
  raw.thermal = 'Temperature{mValue=41.0, mType=CPU, mName=cpu-0}';
  raw.meminfo = raw.meminfo
    .split('\n')
    .filter((line) => !/^\s*(Dalvik Heap|Java Heap)\s+[\d,]/.test(line))
    .join('\n');
  const parsed = parseAndroidSample(raw);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.point.thermalState, null);
  assert.equal(parsed.point.energyScore, null);
  assert.ok((parsed.point.dalvikMemoryMb ?? 0) > 0);
  assert.equal(parsed.point.heapUsedMb, null);
  assert.equal(parsed.point.heapAllocatedMb, null);
});

test('getprop and ios dumps keep only values the tool actually read', () => {
  const props = parseGetprop('[ro.product.model]: [Pixel 9 Pro]\n[ro.build.version.release]: [15]\n[ro.build.version.sdk]: [35]\n[ro.product.board]: [husky]');
  assert.deepEqual(parseAndroidOsFacts(props, '6.1.75-android14\n'), {
    apiLevel: '35',
    kernelVersion: '6.1.75-android14',
    hardwareModel: 'husky',
  });
  assert.equal(props['ro.product.model'], 'Pixel 9 Pro');
  assert.equal(props['ro.build.version.release'], '15');

  const info = parseKeyValueDump('UniqueDeviceID: 00008030-001A\nDeviceName: Bench iPhone\nProductVersion: 18.2\nCPUArchitecture: arm64e');
  const battery = parseKeyValueDump('BatteryCurrentCapacity: 86');
  const device = deviceFromIosInfo(info, battery);
  assert.equal(device.deviceId, '00008030-001A');
  assert.equal(device.osName, 'iOS');
  assert.equal(device.capabilities.frameJank, 'unavailable');
  assert.equal(device.capabilities.appCpu, 'unavailable');
  assert.equal(device.cpuArchitecture, 'arm64e');
  assert.equal(deviceFromIosInfo({ UniqueDeviceID: '00008030-001A' }, {}).cpuArchitecture, '');
  assert.equal(iosBatteryPercent(battery), 86);
  assert.deepEqual(parseIosDeviceList('00008030-001A\n\nnot-a-udid\n'), ['00008030-001A']);
});

test('replay profile session stores the parsed first sample', async () => {
  const sessions = new Map<string, import('../types').SessionData>();
  attachProfileStore({
    readSession(id) {
      return sessions.get(id) ?? null;
    },
    writeSession(session) {
      sessions.set(session.sessionId, session);
    },
    readSettings: () => DEFAULT_SETTINGS,
  });
  const session = await startReplayProfile({ name: 'Parser replay check', samplingMode: 'low' });
  try {
    assert.equal(session.collectionSource, 'capture-replay');
    assert.equal(session.metrics.length >= 1, true);
    assert.equal(session.metrics[0].fps, 60);
    assert.equal(session.metrics[0].appCpuPercent, 18);
    assert.equal(session.metrics[0].renderJanks, 0);
    assert.ok((session.metrics[0].appMemoryMb ?? 0) > 300);
    assert.equal(session.metrics[0].activeScreen, 'LoginActivity');
    assert.ok((session.threadSamples ?? []).some((thread) => thread.name === 'RenderThread'));
    assert.ok((session.memoryByComponent ?? []).some((slice) => slice.component === 'Graphics'));
    assert.equal(session.lifecycleEvents?.[0]?.event, 'LoginActivity');
    assert.equal(session.application.coldStartMs, null);
    assert.ok((session.screens ?? []).some((screen) => screen.screenName === 'LoginActivity'));
  } finally {
    await stopProfile(session.sessionId);
  }
});

test('resuming one collector pauses the other running collector', async () => {
  const sessions = new Map<string, import('../types').SessionData>();
  attachProfileStore({
    readSession(id) {
      return sessions.get(id) ?? null;
    },
    writeSession(session) {
      sessions.set(session.sessionId, session);
    },
    readSettings: () => DEFAULT_SETTINGS,
  });
  const first = await startReplayProfile({ name: 'First replay', samplingMode: 'low' });
  const second = await startReplayProfile({ name: 'Second replay', samplingMode: 'low' });
  try {
    assert.equal(sessions.get(first.sessionId)?.status, 'paused');
    assert.equal(sessions.get(second.sessionId)?.status, 'running');
    const resumed = await resumeProfile(first.sessionId);
    assert.equal(resumed.status, 'running');
    assert.equal(sessions.get(second.sessionId)?.status, 'paused');
  } finally {
    await stopProfile(first.sessionId);
    await stopProfile(second.sessionId);
  }
});

test('resume refuses an adb session when that phone is not connected', async () => {
  const sessions = new Map<string, import('../types').SessionData>();
  attachProfileStore({
    readSession(id) {
      return sessions.get(id) ?? null;
    },
    writeSession(session) {
      sessions.set(session.sessionId, session);
    },
    readSettings: () => DEFAULT_SETTINGS,
  });
  const session = await startReplayProfile({ name: 'Resume device check', samplingMode: 'low' });
  await stopProfile(session.sessionId);
  const stored = sessions.get(session.sessionId);
  assert.ok(stored?.collector);
  stored.collectionSource = 'adb';
  stored.status = 'paused';
  stored.collector = { ...stored.collector, transport: 'adb', serial: 'NOT_CONNECTED_SERIAL' };
  sessions.set(stored.sessionId, stored);
  await assert.rejects(() => resumeProfile(stored.sessionId), /not connected|adb/i);
  assert.equal(sessions.get(stored.sessionId)?.status, 'paused');
});

test('a frame past the refresh deadline counts as jank when gfxinfo has no jank summary', () => {
  const gfx = parseGfxinfo(
    [
      'Total frames rendered: 2',
      'Stats since: 1000ms',
      '---PROFILEDATA---',
      '1,1000000,0,0,0,1000000,1000000,1000000,1000000,1000000,0,0,0,21000000',
      '1,30000000,0,0,0,30000000,30000000,30000000,30000000,30000000,0,0,0,38000000',
    ].join('\n'),
    1000,
    60
  );
  assert.equal(gfx.renderJanks, 1);
  assert.equal(gfx.fps, 2);
  assert.equal(gfx.jankFrames.length, 1);
  assert.ok(gfx.jankFrames[0].durationMs > gfx.jankFrames[0].deadlineMs);
  assert.equal(gfx.jankFrames[0].stage, 'unknown');
  assert.match(gfx.jankFrames[0].cause, /did not split/);
});

test('a janky profile row names the stage that took the most time', () => {
  const gfx = parseGfxinfo(
    [
      'Total frames rendered: 1',
      'Stats since: 1000ms',
      '---PROFILEDATA---',
      '1,100000000,0,0,0,100000000,100000000,100000000,100000000,130000000,0,0,0,140000000',
    ].join('\n'),
    1000,
    60
  );
  assert.equal(gfx.jankFrames.length, 1);
  assert.equal(gfx.jankFrames[0].stage, 'draw');
  assert.equal(gfx.jankFrames[0].drawMs, 30);
  assert.match(gfx.jankFrames[0].cause, /Recording draw commands took 30\.0 ms/);
  assert.ok(gfx.jankFrames[0].overByMs > 0);
});

test('the live sample reads memory and battery before the slow dumps', () => {
  const script = joinShellScript(androidCoreScript('com.hdfcbank.mb'));
  assert.equal(script.includes('/proc/[0-9]*'), false);
  assert.ok(script.indexOf('---MEMINFO---') > 0);
  assert.ok(script.indexOf('---MEMINFO---') < script.indexOf('---BATTERY---'));
  assert.ok(script.indexOf('---BATTERY---') < script.indexOf('---CPU0---'));
  assert.ok(script.indexOf('---CPU0---') < script.indexOf('---CPU1---'));
  assert.ok(script.indexOf('---CPU1---') < script.indexOf('dumpsys cpuinfo'));
  assert.equal(script.includes('framestats'), false);
  assert.equal(script.includes('netstats'), false);
  const detail = joinShellScript(androidDetailScript('com.hdfcbank.mb'));
  assert.equal(detail.includes('/proc/[0-9]*'), false);
  assert.ok(detail.includes('pidof com.hdfcbank.mb'));
  assert.equal(detail.includes('dumpsys cpuinfo'), false);
  assert.equal(detail.includes('framestats'), false);
  const extra = joinShellScript(androidExtraScript('com.hdfcbank.mb'));
  assert.ok(extra.includes('framestats'));
  assert.ok(extra.includes('---GFXFRAMES---'));
  const launch = launchCpuScript('com.hdfcbank.mb');
  assert.equal(launch.includes('/proc/[0-9]*'), false);
  assert.ok(launch.indexOf('dumpsys cpuinfo') < launch.indexOf('pidof com.hdfcbank.mb'));
});

test('one phone sample keeps app CPU, cores, PSS, and resident RAM', () => {
  const raw = buildReplaySample(0);
  raw.cpuinfo = `8.5% 100/${raw.packageName}: 8% user + 0.5% kernel\n22% TOTAL: 10% user + 12% kernel`;
  raw.prevAppTicks = null;
  raw.appStat = '';
  raw.appElapsedMs = null;
  raw.prevProcStat = 'cpu 100 0 0 900 0 0 0 0\ncpu0 40 0 0 460 0 0 0 0\ncpu1 60 0 0 440 0 0 0 0\n';
  raw.procStat = 'cpu 180 0 0 920 0 0 0 0\ncpu0 90 0 0 470 0 0 0 0\ncpu1 90 0 0 450 0 0 0 0\n';
  const parsed = parseAndroidSample(raw);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.point.appCpuPercent, 8.5);
  assert.equal(parsed.point.deviceCpuPercent, 80);
  assert.equal(parsed.point.perCoreCpuPercent?.length, 2);
  assert.ok((parsed.point.appMemoryMb ?? 0) > 0);
  assert.ok((parsed.point.residentMemoryMb ?? 0) > (parsed.point.appMemoryMb ?? 0));
  assert.ok((parsed.point.deviceMemoryMb ?? 0) > 0);
});

test('launch CPU uses dumpsys when the process list is hidden', () => {
  const reading = launchCpuFromBlob(
    `
---STAT1---
cpu 10 0 0 90 0 0 0 0
---APP1---
PID:
---STAT2---
cpu 20 0 0 180 0 0 0 0
---APP2---
PID:
---CPUINFO---
12% 4321/com.hdfcbank.mb: 12% user + 0% kernel
40% TOTAL: 20% user + 20% kernel
---HOST---
DEVTHREADS:100
CLK:100
`,
    'com.hdfcbank.mb',
    'during'
  );
  assert.equal(reading.appRunning, true);
  assert.equal(reading.appCpuPercent, 12);
  assert.equal(reading.deviceCpuPercent, 10);
});

test('device memory alone is enough to keep a live sample', () => {
  const raw = buildReplaySample(0);
  raw.cpuinfo = '';
  raw.procStat = '';
  raw.prevProcStat = null;
  raw.appStat = '';
  raw.prevAppTicks = null;
  raw.battery = '';
  raw.meminfo = '';
  raw.procMeminfo = 'MemTotal: 8000000 kB\nMemAvailable: 4000000 kB\n';
  const parsed = parseAndroidSample(raw);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.point.deviceMemoryMb, 3906.25);
  assert.equal(parsed.point.appCpuPercent, null);
});
