import { deviceCpuPercentFromProc, type AndroidRawSample } from './androidParse';

const APP_CPU = [18, 24, 41, 66, 110, 72, 33, 21];
const DEVICE_CPU = [40, 55, 88, 130, 190, 120, 70, 48];
const FRAMES = [60, 58, 50, 36, 22, 44, 57, 60];
const JANKS = [0, 2, 6, 14, 20, 5, 1, 0];
const SCREENS = [
  'LoginActivity',
  'DashboardActivity',
  'DashboardActivity',
  'AccountActivity',
  'TransferActivity',
  'TransferActivity',
  'DashboardActivity',
  'DashboardActivity',
];
const CORE_LOADS = [
  [40, 30, 22, 18, 12, 10, 8, 6],
  [44, 28, 20, 16, 11, 9, 7, 5],
  [55, 40, 28, 22, 14, 11, 8, 6],
  [70, 48, 33, 24, 16, 12, 9, 7],
  [88, 61, 40, 30, 18, 12, 8, 6],
  [60, 42, 30, 22, 14, 10, 8, 5],
  [36, 24, 18, 14, 10, 8, 6, 4],
  [22, 16, 12, 10, 8, 6, 5, 4],
];

export const REPLAY_FRAME_COUNT = APP_CPU.length;
export const REPLAY_PACKAGE = 'com.example.mobile';
export const REPLAY_INTERVAL_MS = 1000;

/** Recorded view tree used by the replay when a frame is janky. Resource ids match the replay screens. */
export function replayViewDump(screen: string): string {
  const list = screen === 'AccountActivity' ? 'account_list' : 'dashboard_list';
  const body =
    screen === 'TransferActivity' || screen === 'LoginActivity'
      ? `<node text="" resource-id="${REPLAY_PACKAGE}:id/${screen === 'LoginActivity' ? 'login_form' : 'transfer_form'}" class="android.widget.LinearLayout" package="${REPLAY_PACKAGE}" clickable="false" bounds="[40,160][1040,900]" />`
      : `<node text="" resource-id="${REPLAY_PACKAGE}:id/${list}" class="androidx.recyclerview.widget.RecyclerView" package="${REPLAY_PACKAGE}" scrollable="true" clickable="false" bounds="[0,120][1080,1800]" />
    <node text="" resource-id="${REPLAY_PACKAGE}:id/hero_image" class="android.widget.ImageView" package="${REPLAY_PACKAGE}" clickable="false" bounds="[40,140][1040,420]" />`;
  return `<?xml version='1.0'?>
<hierarchy>
  <node class="android.widget.FrameLayout" package="${REPLAY_PACKAGE}" bounds="[0,0][1080,1920]">
    ${body}
  </node>
</hierarchy>`;
}

export interface ReplayExpectation {
  appCpuPercent: number;
  deviceCpuPercent: number;
  appMemoryMb: number;
  residentMemoryMb: number;
  javaMb: number;
  nativeMb: number;
  heapUsedMb: number;
  heapAllocatedMb: number;
  fps: number;
  renderJanks: number;
  layoutMeasureMs: number;
  drawTimeMs: number;
  inputEventsMs: number;
  animationsMs: number;
  batteryPercent: number;
  batteryTempC: number;
  screen: string;
  threads: number;
  perCoreCpuPercent: number[];
  networkUploadKb: number;
  networkDownloadKb: number;
  networkSpeedMbps: number;
  thermalState: 'nominal' | 'fair' | 'serious' | 'critical';
}

function kb(value: number): number {
  return Math.round((value / 1024) * 100) / 100;
}

export function expectedReplayPoint(index: number): ReplayExpectation {
  const slot = index % REPLAY_FRAME_COUNT;
  const pssKb = 380000 + slot * 10240;
  const javaKb = 180224 + slot * 4096;
  const nativeKb = 143360 + slot * 2048;
  const heapAllocKb = 262144 + slot * 2048;
  const heapUsedKb = 210000 + slot * 3072;
  const thermalState = slot >= 6 ? 'serious' : slot >= 4 ? 'fair' : 'nominal';
  return {
    appCpuPercent: APP_CPU[slot],
    deviceCpuPercent: deviceCpuPercentFromProc(procStat(null), procStat(CORE_LOADS[slot])) ?? DEVICE_CPU[slot],
    appMemoryMb: kb(pssKb),
    residentMemoryMb: kb(pssKb + 40000),
    javaMb: kb(javaKb),
    nativeMb: kb(nativeKb),
    heapUsedMb: kb(heapUsedKb),
    heapAllocatedMb: kb(heapAllocKb),
    fps: FRAMES[slot],
    renderJanks: JANKS[slot],
    layoutMeasureMs: 7,
    drawTimeMs: 4,
    inputEventsMs: 3,
    animationsMs: 6,
    batteryPercent: 90 - slot,
    batteryTempC: Math.round((31 + slot * 0.8) * 10) / 10,
    screen: SCREENS[slot],
    threads: 120 + slot * 3,
    perCoreCpuPercent: CORE_LOADS[slot],
    networkUploadKb: 8 + slot,
    networkDownloadKb: 40 + slot * 5,
    networkSpeedMbps: 144,
    thermalState,
  };
}

function procStat(loads: number[] | null): string {
  const lines: string[] = [];
  const cores = loads ?? [0, 0, 0, 0, 0, 0, 0, 0];
  let busySum = 0;
  let idleSum = 0;
  const coreLines: string[] = [];
  cores.forEach((load, index) => {
    const busy = 1000 + (loads ? load : 0);
    const idle = 1000 + (loads ? 100 - load : 0);
    busySum += busy;
    idleSum += idle;
    coreLines.push(`cpu${index} ${busy} 0 0 ${idle} 0 0 0 0 0 0`);
  });
  lines.push(`cpu ${busySum} 0 0 ${idleSum} 0 0 0 0 0 0`);
  lines.push(...coreLines);
  return lines.join('\n');
}

function profileRows(): string {
  const header =
    'Flags,IntendedVsync,Vsync,OldestInputEvent,NewestInputEvent,HandleInputStart,AnimationStart,PerformTraversalsStart,DrawStart,SyncQueued,SyncStart,IssueDrawCommandsStart,SwapBuffers,FrameCompleted,DequeueBufferDuration,QueueBufferDuration,GpuCompleted,';
  const row1 = [
    0,
    1_000_000_000,
    1_000_000_000,
    900_000_000,
    950_000_000,
    1_002_000_000,
    1_004_000_000,
    1_008_000_000,
    1_012_000_000,
    1_015_000_000,
    1_015_500_000,
    1_016_000_000,
    1_017_000_000,
    1_016_000_000,
    0,
    0,
    1_018_000_000,
  ].join(',');
  const row2 = [
    0,
    1_016_666_666,
    1_016_666_666,
    1_010_000_000,
    1_012_000_000,
    1_018_666_666,
    1_022_666_666,
    1_030_666_666,
    1_040_666_666,
    1_045_666_666,
    1_046_000_000,
    1_047_000_000,
    1_048_000_000,
    1_048_666_666,
    0,
    0,
    1_050_000_000,
  ].join(',');
  return `${header}\n${row1},\n${row2},\n`;
}

export function buildReplaySample(index: number): AndroidRawSample {
  const slot = index % REPLAY_FRAME_COUNT;
  const expected = expectedReplayPoint(slot);
  const pssKb = 380000 + slot * 10240;
  const javaKb = 180224 + slot * 4096;
  const nativeKb = 143360 + slot * 2048;
  const heapAllocKb = 262144 + slot * 2048;
  const heapUsedKb = 210000 + slot * 3072;
  const uploadBytes = Math.round(expected.networkUploadKb * 1024);
  const downloadBytes = Math.round(expected.networkDownloadKb * 1024);
  const thermalCode = expected.thermalState === 'serious' ? 3 : expected.thermalState === 'fair' ? 2 : 0;

  return {
    packageName: REPLAY_PACKAGE,
    cpuCores: 8,
    intervalMs: REPLAY_INTERVAL_MS,
    pid: 4321,
    threadCount: expected.threads,
    refreshHz: 60,
    prevNetRxBytes: 1_000_000,
    prevNetTxBytes: 200_000,
    netRxBytes: 1_000_000 + downloadBytes,
    netTxBytes: 200_000 + uploadBytes,
    prevProcStat: procStat(null),
    procStat: procStat(expected.perCoreCpuPercent),
    cpuinfo: [
      'Load: 2.10 / 1.80 / 1.40',
      'CPU usage from 1000ms to 0ms ago:',
      `  ${expected.appCpuPercent}% 4321/${REPLAY_PACKAGE}: 12% user + 6% kernel / faults: 20 minor`,
      `    + ${Math.max(1, Math.round(expected.appCpuPercent * 0.55))}% 4322/RenderThread: 4% user + 2% kernel`,
      `    + ${Math.max(1, Math.round(expected.appCpuPercent * 0.2))}% 4323/Binder:1: 1% user + 1% kernel`,
      '  4% 900/system_server: 3% user + 1% kernel / faults: 4 minor',
      `  ${expected.deviceCpuPercent}% TOTAL: 20% user + 10% kernel + 4% iowait + 1% irq + 2% softirq`,
    ].join('\n'),
    meminfo: [
      '** MEMINFO in pid 4321 [com.example.mobile] **',
      '                   Pss  Private  Private  SwapPss     Heap     Heap     Heap',
      '                 Total    Dirty    Clean    Dirty     Size    Alloc     Free',
      `  Native Heap    ${nativeKb}   ${nativeKb}        0        0   ${nativeKb + 20000}   ${nativeKb - 4000}     8000`,
      `  Dalvik Heap    ${javaKb}   ${javaKb}        0        0   ${heapAllocKb}   ${heapUsedKb}    12000`,
      `          TOTAL   ${pssKb}   ${pssKb - 8000}     4000     1000`,
      ' App Summary',
      '                       Pss(KB)',
      '                        ------',
      `           Java Heap:    ${javaKb}`,
      `         Native Heap:    ${nativeKb}`,
      '                Code:     81920',
      '               Stack:      2048',
      '            Graphics:    24576',
      `           TOTAL PSS:   ${pssKb}            TOTAL RSS:   ${pssKb + 40000}       TOTAL SWAP PSS:     0`,
      ' Objects',
      ' Views: 86',
      ' Activities: 2',
      ' GC count: 1',
      ' GC pause: 4.5 ms',
    ].join('\n'),
    procMeminfo: ['MemTotal:        8024124 kB', 'MemAvailable:    3011224 kB', 'MemFree:         812224 kB'].join('\n'),
    gfxinfo: [
      `** Graphics info for pid 4321 [${REPLAY_PACKAGE}] **`,
      `Stats since: ${REPLAY_INTERVAL_MS}ms ago`,
      `Total frames rendered: ${expected.fps}`,
      `Janky frames: ${expected.renderJanks} (1.00%)`,
      '50th percentile: 12ms',
      '90th percentile: 21ms',
      '95th percentile: 28ms',
      '99th percentile: 41ms',
      `GPU utilization: ${18 + index * 4}%`,
      '---PROFILEDATA---',
      profileRows(),
      '---PROFILEDATA---',
      `Number Missed Vsync: ${expected.renderJanks}`,
      `Number High input latency: 0`,
      `Number Slow UI thread: ${expected.renderJanks}`,
      `Number Slow bitmap uploads: 0`,
      `Number Slow issue draw commands: 0`,
      `Number Frame deadline missed: ${expected.renderJanks}`,
      'HISTOGRAM: 8ms=40 16ms=12 32ms=4',
      '50th gpu percentile: 9ms',
    ].join('\n'),
    battery: [
      'Current Battery Service state:',
      '  AC powered: false',
      '  USB powered: false',
      '  Wireless powered: false',
      '  status: 3',
      '  health: 2',
      '  present: true',
      `  level: ${expected.batteryPercent}`,
      '  scale: 100',
      `  temperature: ${Math.round(expected.batteryTempC * 10)}`,
      `  voltage: ${4120 - index * 8}`,
      `  current now: ${-(280 + index * 25) * 1000}`,
    ].join('\n'),
    activity: `topResumedActivity=ActivityRecord{abc123 u0 ${REPLAY_PACKAGE}/.${expected.screen} t22}`,
    thermal: [
      `ThermalStatus: ${thermalCode}`,
      `Temperature{mValue=${(expected.batteryTempC + 8).toFixed(1)}, mType=CPU, mName=cpu-0, mStatus=0}`,
      `Temperature{mValue=${(expected.batteryTempC - 1).toFixed(1)}, mType=SKIN, mName=skin, mStatus=0}`,
    ].join('\n'),
    wifi: `curState = CONNECTED\nLink speed: 144Mbps\nRSSI: ${-42 - index}\nSSID: "LabNet"`,
    telephony: 'mDataConnectionState=0\nmDataNetworkType=0',
    cpuFreq: [1_800_000 + index * 80_000, 1_200_000 + index * 40_000].join('\n'),
    procIo: [`read_bytes: ${1_048_576 + index * 81920}`, `write_bytes: ${262144 + index * 20480}`, 'syscr: 12', 'syscw: 4'].join('\n'),
    sensors: [
      'Sensor List:',
      '0000000001) name: LSM6DSO Accelerometer',
      ' type: android.sensor.accelerometer',
      ' minDelay: 2400 us',
      ' power: 0.17 mA',
      'Active sensors:',
      'LSM6DSO Accelerometer (handle=0x00000001, connections=1)',
      ` sampling_period=${20000 + index * 1000}us, max_report_latency=0us`,
    ].join('\n'),
  };
}
