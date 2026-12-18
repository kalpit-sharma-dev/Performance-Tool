import assert from 'node:assert/strict';
import test from 'node:test';
import { parseAndroidSample } from './collectors/androidParse';
import { buildReplaySample } from './collectors/replayCapture';
import { buildDashboard, chartSvg, finiteSeriesValues, osFactRows } from './dashboards';
import type { SessionData } from './types';

test('dashboards and the report chart keep the signals the sample actually has', () => {
  const parsed = parseAndroidSample(buildReplaySample(0));
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const session = {
    metrics: [{ ...parsed.point, timestamp: '2026-12-18T00:00:00.000Z', offsetMs: 0 }],
    apis: [],
    componentReadings: parsed.components,
    device: {
      osName: 'Android',
      osVersion: '14',
      apiLevel: '34',
      kernelVersion: '6.1.75',
      hardwareModel: 'husky',
      manufacturer: 'Google',
      model: 'Pixel',
      buildNumber: 'AP1A',
      securityPatch: '2026-01-01',
      cpuArchitecture: 'arm64-v8a',
      cpuCores: 8,
      maxFreqGhz: 3.1,
      totalRamMb: 8000,
      availableRamMb: 3000,
      totalStorageGb: 128,
      usedStorageGb: 40,
      uptimeSeconds: 7200,
      connectionMode: 'USB / ADB',
      batteryHealthPct: 96,
      batteryCapacityMah: 4500,
    },
  } as unknown as SessionData;
  const power = buildDashboard('power', session);
  assert.ok(finiteSeriesValues(power.find((panel) => panel.title === 'Battery current')?.series ?? []).includes(-280));
  const os = buildDashboard('os', session);
  assert.ok(os.some((panel) => panel.title === 'Thermal zones' && finiteSeriesValues(panel.series).length > 0));
  const facts = osFactRows(session);
  assert.equal(facts.find((row) => row.label === 'Kernel')?.value, '6.1.75');
  assert.equal(facts.find((row) => row.label === 'API level')?.value, '34');
  assert.match(chartSvg(power[0].series), /polyline/);
});
