import assert from 'node:assert/strict';
import test from 'node:test';
import {
  bytesPerIntervalToKb,
  matchAppProcess,
  parseBatteryDomain,
  parseFpsText,
  parseInstalledApps,
  parseIosCrashLines,
  parseIosUrlLoads,
  parseNetworkCounters,
  parseSysmonProcesses,
  parseSysmonSystem,
} from './iosCollect';

const SYSMON = `
[
  {
    "name": "Example",
    "execName": "/private/var/containers/Bundle/Application/ABC/Example.app/Example",
    "cpuUsage": 18.5,
    "physFootprint": 389021696,
    "memResidentSize": 420000000,
    "memVirtualSize": 8000000000,
    "memAnon": 120000000,
    "memCompressed": 8000000,
    "memRPrvt": 150000000,
    "memRShrd": 40000000,
    "memPurgeable": 2000000,
    "wiredSize": 16384,
    "threadCount": 12,
    "pid": 440,
    "diskBytesRead": 1000,
    "diskBytesWritten": 2000,
    "powerScore": 12.5
  },
  { "name": "SpringBoard", "cpuUsage": 4, "physFootprint": 80000000, "pid": 90 }
]
`;

test('sysmon process snapshot keeps the matching app CPU and memory', () => {
  const processes = parseSysmonProcesses(SYSMON);
  const app = matchAppProcess(processes, ['com.example.mobile', 'Example']);
  assert.equal(app?.name, 'Example');
  assert.equal(app?.cpuPercent, 18.5);
  assert.equal(app?.memoryMb, Number((389021696 / (1024 * 1024)).toFixed(2)));
  assert.equal(app?.residentMb, Number((420000000 / (1024 * 1024)).toFixed(2)));
  assert.equal(app?.anonMb, Number((120000000 / (1024 * 1024)).toFixed(2)));
  assert.equal(app?.compressedMb, Number((8000000 / (1024 * 1024)).toFixed(2)));
  assert.equal(app?.threads, 12);
  assert.equal(app?.pid, 440);
  assert.equal(app?.powerScore, 12.5);
  assert.equal(matchAppProcess(processes, ['com.other.app']), null);
});

test('system snapshot reads CPU and byte-sized memory only', () => {
  const small = parseSysmonSystem('physMemSize: 361582\nthreadCount: 1909');
  assert.equal(small.deviceCpuPercent, null);
  assert.equal(small.deviceMemoryMb, null);
  assert.equal(small.perCoreCpuPercent, null);
  const measured = parseSysmonSystem('{"CPUUsage": 37.5, "physMemUsed": 2147483648}');
  assert.equal(measured.deviceCpuPercent, 37.5);
  assert.equal(measured.deviceMemoryMb, 2048);
  const cores = parseSysmonSystem(JSON.stringify({
    CPUCount: 6,
    EnabledCPUs: 6,
    SystemCPUUsage: { CPU_TotalLoad: 16.92, CPU_UserLoad: -1 },
    PerCPUUsage: [
      { CPU_TotalLoad: 6.9, CPU_UserLoad: -1 },
      { CPU_TotalLoad: 0 },
      { CPU_TotalLoad: -1 },
      { CPU_TotalLoad: 8 },
    ],
  }));
  assert.deepEqual(cores.perCoreCpuPercent, [6.9, 0, 8]);
  assert.equal(cores.deviceCpuPercent, Number((16.92 / 6).toFixed(1)));
  assert.equal(cores.cpuCount, 6);
});

test('fps text keeps the last reported frame rate, including zero', () => {
  assert.equal(parseFpsText('{"fps": 59}\n60'), 60);
  assert.equal(parseFpsText('{"fps": 0}'), 0);
  assert.equal(parseFpsText('Developer Mode is off'), null);
});

test('battery domain reads percent, centi-celsius temperature, and charging', () => {
  const reading = parseBatteryDomain({
    BatteryCurrentCapacity: '86',
    Temperature: '3120',
    BatteryIsCharging: 'false',
    FullyCharged: 'false',
    InstantAmperage: '-420',
    Voltage: '4124',
  });
  assert.equal(reading.percent, 86);
  assert.equal(reading.tempC, 31.2);
  assert.equal(reading.chargingState, 'discharging');
  assert.equal(reading.currentMa, -420);
  assert.equal(reading.voltageMv, 4124);
});

test('network counters and rates use only rx and tx byte fields', () => {
  const counters = parseNetworkCounters('{"rx.bytes": 4096, "tx.bytes": 1024, "rx.packets": 8}');
  assert.equal(counters.rxBytes, 4096);
  assert.equal(counters.txBytes, 1024);
  assert.equal(bytesPerIntervalToKb(1024, 4096, 1000), 3);
  assert.equal(bytesPerIntervalToKb(null, 4096, 1000), null);
});

test('installed apps, url loads, and crash lines come from the tool text', () => {
  const apps = parseInstalledApps('CFBundleIdentifier, CFBundleVersion, CFBundleDisplayName\ncom.example.mobile, 1.2.0, Example');
  assert.deepEqual(apps, [{ packageName: 'com.example.mobile', versionName: '1.2.0', appName: 'Example' }]);
  const loads = parseIosUrlLoads('GET https://api.example/v1/accounts?token=secret status: 200 duration: 0.342 s');
  assert.equal(loads[0].endpoint, 'https://api.example/v1/accounts');
  assert.equal(loads[0].durationMs, 342);
  assert.equal(loads[0].status, 200);
  const crashes = parseIosCrashLines('com.example.mobile Terminating app due to uncaught exception', 'com.example.mobile');
  assert.equal(crashes.length, 1);
  assert.equal(parseIosCrashLines('SpringBoard Terminating app', 'com.example.mobile').length, 0);
});
