import assert from 'node:assert/strict';
import test from 'node:test';
import { buildUiFixBrief } from './uiFixBrief';
import type { SessionData } from './types';

function session(partial: Partial<SessionData>): SessionData {
  return {
    schemaVersion: '1',
    sessionId: 'S',
    name: 'test',
    startTime: '',
    endTime: null,
    status: 'completed',
    samplingMode: 'standard',
    samplingIntervalMs: 1000,
    monitoringOverheadCpuPct: null,
    monitoringOverheadRamMb: null,
    device: {} as SessionData['device'],
    application: {} as SessionData['application'],
    metrics: [],
    sdks: [],
    apis: [],
    screens: [],
    logs: [],
    crashes: [],
    marks: [],
    alerts: [],
    cpuHotspots: [],
    notes: '',
    ...partial,
  };
}

test('a layout jank names the screen, the list view, and the layout fix', () => {
  const brief = buildUiFixBrief(
    session({
      metrics: [
        {
          timestamp: '',
          offsetMs: 2000,
          appCpuPercent: 70,
          deviceCpuPercent: 40,
          threads: 12,
          appMemoryMb: 200,
          deviceMemoryMb: null,
          dalvikMemoryMb: null,
          nativeMemoryMb: null,
          heapUsedMb: null,
          heapAllocatedMb: null,
          gcCount: null,
          gcPauseMs: null,
          fps: 28,
          renderJanks: 6,
          layoutMeasureMs: 18,
          drawTimeMs: 4,
          inputEventsMs: 2,
          animationsMs: 3,
          networkUploadKb: null,
          networkDownloadKb: null,
          energyScore: null,
          batteryPercent: null,
          batteryTempC: null,
          thermalState: null,
          chargingState: null,
          networkType: null,
          networkSpeedMbps: null,
          activeScreen: 'AccountActivity',
          slowUiThread: 6,
          visibleViews: [
            {
              className: 'RecyclerView',
              resourceId: 'account_list',
              text: '',
              bounds: '[0,0][100,100]',
              depth: 2,
              clickable: false,
              scrollable: true,
            },
          ],
          jankFrames: [
            {
              durationMs: 32,
              deadlineMs: 16.7,
              overByMs: 15.3,
              stage: 'layout',
              inputMs: 1,
              animationMs: 2,
              layoutMs: 20,
              drawMs: 4,
              gpuMs: 3,
              cause: 'Layout and measure took 20.0 ms on the UI thread.',
            },
          ],
        },
      ],
    })
  );
  assert.equal(brief.length, 1);
  assert.equal(brief[0].screen, 'AccountActivity');
  assert.match(brief[0].where, /account_list/);
  assert.match(brief[0].how.join(' '), /onMeasure/);
  assert.match(brief[0].how.join(' '), /account_list/);
  assert.equal(brief[0].how.join(' ').includes('inflates a list'), false);
  assert.equal(brief[0].missing.some((line) => /method is unknown/.test(line)), true);
});

test('repeated layout jank on one screen becomes one fix item', () => {
  const point = (offsetMs: number) => ({
    timestamp: '',
    offsetMs,
    appCpuPercent: 40,
    deviceCpuPercent: 20,
    threads: 8,
    appMemoryMb: 180,
    deviceMemoryMb: null,
    dalvikMemoryMb: null,
    nativeMemoryMb: null,
    heapUsedMb: null,
    heapAllocatedMb: null,
    gcCount: null,
    gcPauseMs: null,
    fps: 40,
    renderJanks: 3,
    layoutMeasureMs: 16,
    drawTimeMs: 4,
    inputEventsMs: 1,
    animationsMs: 2,
    networkUploadKb: null,
    networkDownloadKb: null,
    energyScore: null,
    batteryPercent: null,
    batteryTempC: null,
    thermalState: null,
    chargingState: null,
    networkType: null,
    networkSpeedMbps: null,
    activeScreen: 'DashboardActivity',
    jankFrames: [
      {
        durationMs: 28,
        deadlineMs: 16.7,
        overByMs: 11.3,
        stage: 'layout' as const,
        inputMs: 1,
        animationMs: 1,
        layoutMs: 18,
        drawMs: 3,
        gpuMs: 2,
        cause: 'Layout and measure took 18.0 ms on the UI thread.',
      },
    ],
  });
  const brief = buildUiFixBrief(session({ metrics: [point(1000), point(2000), point(3000)] }));
  assert.equal(brief.length, 1);
  assert.match(brief[0].evidence[0], /3 samples/);
});

test('a crash fix uses the stored stack and does not invent a frame', () => {
  const brief = buildUiFixBrief(
    session({
      crashes: [
        {
          id: 'C1',
          timestamp: '',
          offsetMs: 500,
          type: 'Exception',
          networkState: 'Wi-Fi',
          title: 'IllegalStateException',
          stackTrace: 'java.lang.IllegalStateException\n\tat com.example.mobile.AccountActivity.onCreate(AccountActivity.java:10)',
          threadName: 'main',
          lastScreen: 'AccountActivity',
          appVersion: '1',
          deviceModel: 'Pixel',
          cpuAtCrash: null,
          ramAtCrashMb: null,
          occurrences: 1,
          breadcrumbs: [],
        },
      ],
    })
  );
  assert.match(brief[0].evidence.join(' '), /AccountActivity\.onCreate/);
  assert.equal(brief[0].screen, 'AccountActivity');

  const unread = buildUiFixBrief(
    session({
      crashes: [
        {
          id: 'C2',
          timestamp: '',
          offsetMs: 800,
          type: 'Exception',
          networkState: null,
          title: 'IllegalStateException',
          stackTrace: 'java.lang.IllegalStateException',
          threadName: 'unknown',
          lastScreen: '',
          appVersion: '1',
          deviceModel: 'Pixel',
          cpuAtCrash: null,
          ramAtCrashMb: null,
          occurrences: 1,
          breadcrumbs: [],
        },
      ],
    })
  );
  assert.equal(unread[0].screen, 'N/A');
  assert.equal(unread[0].where, 'Screen N/A. Thread N/A.');
});
