import type {
  DeviceInfo,
  PerfettoCounterTrack,
  PerfettoFrameTimeline,
  PerfettoIpcTransaction,
  PerfettoSchedSlice,
  PerfettoThreadSlice,
  PerfettoTraceData,
  SessionData,
} from './types';

export interface TraceSqlResult {
  columns: string[];
  rows: Array<Record<string, string | number | boolean>>;
  executionMs: number;
  error?: string;
}

export const PERFETTO_SQL_PRESETS: Array<{ label: string; sql: string; description: string }> = [
  {
    label: 'Longest Userspace Slices',
    sql: 'SELECT name, trackName, category, durUs, cpuTimeUs FROM slice ORDER BY durUs DESC LIMIT 15',
    description: 'Ranks Chrome/atrace/os_signpost spans by wall duration across UI, RenderThread, SDKs, and DB',
  },
  {
    label: 'Janky VSync Frames',
    sql: "SELECT token, layerName, jankType, presentType, startUs, actualEndUs FROM frame_timeline WHERE presentType != 'OnTime' ORDER BY token ASC LIMIT 20",
    description: 'Finds missed SurfaceFlinger (Android) or CAMetalDisplayLink (iOS) deadlines',
  },
  {
    label: 'CPU Scheduling Slices',
    sql: 'SELECT cpu, threadName, state, startUs, durUs, priority FROM sched ORDER BY durUs DESC LIMIT 20',
    description: 'Inspects kernel ftrace/Time Profiler per-core thread execution intervals',
  },
  {
    label: 'Synchronous Binder / XPC IPC',
    sql: 'SELECT protocol, callerThread, targetService, method, durUs, sync, payloadBytes FROM ipc ORDER BY durUs DESC LIMIT 15',
    description: 'Surfaces blocking main-thread Binder IPC or iOS XPC calls',
  },
  {
    label: 'Counter Peak Values',
    sql: 'SELECT name, unit, source, offsetUs, value FROM counter ORDER BY value DESC LIMIT 20',
    description: 'Lists top frequency, RSS/PhysFootprint, and power-rail counter samples',
  },
];

function normalizeRows(tableName: string, trace: PerfettoTraceData): Array<Record<string, string | number | boolean>> {
  const t = tableName.toLowerCase();
  if (t === 'slice' || t === 'slices') {
    return trace.threadSlices.map((s) => ({
      id: s.id,
      name: s.name,
      trackName: s.trackName,
      tid: s.tid,
      category: s.category,
      startUs: s.startUs,
      durUs: s.durUs,
      cpuTimeUs: s.cpuTimeUs,
      depth: s.depth,
    }));
  }
  if (t === 'sched' || t === 'sched_slice') {
    return trace.schedSlices.map((s) => ({
      id: s.id,
      cpu: s.cpu,
      threadName: s.threadName,
      processName: s.processName,
      tid: s.tid,
      state: s.state,
      startUs: s.startUs,
      durUs: s.durUs,
      priority: s.priority,
    }));
  }
  if (t === 'frame_timeline' || t === 'android_frame_timeline' || t === 'frames') {
    return trace.frameTimeline.map((f) => ({
      token: f.token,
      displayFrameToken: f.displayFrameToken,
      layerName: f.layerName,
      startUs: f.startUs,
      expectedEndUs: f.expectedEndUs,
      actualEndUs: f.actualEndUs,
      overrunUs: Math.max(0, f.actualEndUs - f.expectedEndUs),
      jankType: f.jankType,
      presentType: f.presentType,
    }));
  }
  if (t === 'ipc' || t === 'binder' || t === 'xpc') {
    return trace.ipcTransactions.map((i) => ({
      id: i.id,
      protocol: i.protocol,
      callerThread: i.callerThread,
      targetService: i.targetService,
      method: i.method,
      startUs: i.startUs,
      durUs: i.durUs,
      sync: i.sync,
      payloadBytes: i.payloadBytes,
    }));
  }
  if (t === 'counter' || t === 'counters') {
    const out: Array<Record<string, string | number | boolean>> = [];
    for (const c of trace.counters) {
      for (const pt of c.points) {
        out.push({
          name: c.name,
          unit: c.unit,
          source: c.source,
          offsetUs: pt.offsetUs,
          value: pt.value,
        });
      }
    }
    return out;
  }
  return [];
}

function evaluateWhere(row: Record<string, string | number | boolean>, whereClause: string): boolean {
  const parts = whereClause.split(/\s+AND\s+/i);
  for (const rawCond of parts) {
    const m = rawCond.trim().match(/^([a-zA-Z0-9_]+)\s*(=|!=|>=|<=|>|<|LIKE)\s*(.+)$/i);
    if (!m) continue;
    const [, col, opRaw, rhsRaw] = m;
    const op = opRaw.toUpperCase();
    const val = row[col];
    if (val === undefined) return false;
    const cleanRhs = rhsRaw.trim().replace(/^['"]|['"]$/g, '');
    const numRhs = Number(cleanRhs);
    const isNum = typeof val === 'number' && !Number.isNaN(numRhs) && cleanRhs !== '';

    if (op === '=') {
      if (isNum ? val !== numRhs : String(val).toLowerCase() !== cleanRhs.toLowerCase()) return false;
    } else if (op === '!=') {
      if (isNum ? val === numRhs : String(val).toLowerCase() === cleanRhs.toLowerCase()) return false;
    } else if (op === '>') {
      if (!(Number(val) > numRhs)) return false;
    } else if (op === '>=') {
      if (!(Number(val) >= numRhs)) return false;
    } else if (op === '<') {
      if (!(Number(val) < numRhs)) return false;
    } else if (op === '<=') {
      if (!(Number(val) <= numRhs)) return false;
    } else if (op === 'LIKE') {
      const pattern = cleanRhs.replace(/%/g, '').toLowerCase();
      if (!String(val).toLowerCase().includes(pattern)) return false;
    }
  }
  return true;
}

export function executePerfettoSql(trace: PerfettoTraceData, rawSql: string): TraceSqlResult {
  const startPerf = performance.now();
  const sql = rawSql.trim().replace(/;+$/, '');
  const match = sql.match(
    /^SELECT\s+(.+?)\s+FROM\s+([a-zA-Z0-9_]+)(?:\s+WHERE\s+(.+?))?(?:\s+ORDER\s+BY\s+([a-zA-Z0-9_]+)(?:\s+(ASC|DESC))?)?(?:\s+LIMIT\s+(\d+))?$/i
  );

  if (!match) {
    return {
      columns: [],
      rows: [],
      executionMs: Number((performance.now() - startPerf).toFixed(2)),
      error: 'Unsupported SQL syntax. Supported: SELECT cols FROM slice|sched|frame_timeline|ipc|counter [WHERE ...] [ORDER BY col ASC|DESC] [LIMIT n]',
    };
  }

  const [, selectPart, tableName, whereClause, orderCol, orderDir, limitRaw] = match;
  let rows = normalizeRows(tableName, trace);
  if (rows.length === 0 && !['slice', 'slices', 'sched', 'frame_timeline', 'ipc', 'counter', 'counters'].includes(tableName.toLowerCase())) {
    return {
      columns: [],
      rows: [],
      executionMs: Number((performance.now() - startPerf).toFixed(2)),
      error: `Unknown trace table "${tableName}". Available: slice, sched, frame_timeline, ipc, counter.`,
    };
  }

  if (whereClause) {
    rows = rows.filter((r) => evaluateWhere(r, whereClause));
  }

  if (orderCol) {
    const dir = (orderDir || 'ASC').toUpperCase() === 'DESC' ? -1 : 1;
    rows = [...rows].sort((a, b) => {
      const av = a[orderCol];
      const bv = b[orderCol];
      if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir;
      return String(av ?? '').localeCompare(String(bv ?? '')) * dir;
    });
  }

  const limit = limitRaw ? Math.min(200, Number(limitRaw)) : 50;
  rows = rows.slice(0, limit);

  const allCols = rows[0] ? Object.keys(rows[0]) : [];
  const requestedCols =
    selectPart.trim() === '*'
      ? allCols
      : selectPart.split(',').map((c) => c.trim()).filter(Boolean);

  const projectedRows = rows.map((r) => {
    const obj: Record<string, string | number | boolean> = {};
    for (const c of requestedCols) {
      obj[c] = r[c] ?? '';
    }
    return obj;
  });

  return {
    columns: requestedCols,
    rows: projectedRows,
    executionMs: Number((performance.now() - startPerf).toFixed(2)),
  };
}

export function generatePerfettoTraceForScenario(
  device: DeviceInfo,
  scenario: PerfettoTraceData['scenario'],
  appPackage: string,
  version: string
): PerfettoTraceData {
  const isIos = device.osName === 'iOS';
  const durationUs = 240_000; // 240 ms crisp zoomed trace window (microsecond precision)

  const probesEnabled = isIos
    ? ['os_signpost (Instruments)', 'Time Profiler (mach_thread_info)', 'CoreAnimation DisplayLink', 'MetricKit Allocations', 'XPC / URLSession', 'ThermalState']
    : ['sched/sched_switch', 'sched/sched_waking', 'power/cpu_frequency', 'gfx/SurfaceFlinger', 'view/Choreographer', 'binder_driver', 'heapprofd (native)', 'power.rails'];

  const cores = Math.min(8, device.cpuCores);
  const schedSlices: PerfettoSchedSlice[] = [];

  for (let c = 0; c < cores; c++) {
    let cursor = c * 1500;
    let toggle = 0;
    while (cursor < durationUs - 8000) {
      const heavyBurst =
        (scenario === 'UI Jank & 120Hz VSync' || scenario === 'All Scenarios (Full Capture)') &&
        cursor > 70_000 &&
        cursor < 175_000;
      const dur = c < 2 ? (heavyBurst ? 18400 : 9200) : 6400;
      const isMain = (c === 0 || (heavyBurst && c === 1)) && toggle % 2 === 0;
      const threadName = isMain
        ? isIos
          ? 'com.apple.main-thread'
          : 'main-1'
        : c === 1
          ? isIos
            ? 'CoreAnimation'
            : 'RenderThread'
          : c === 2
            ? 'rasp-worker'
            : c === 3
              ? 'okhttp-19'
              : `binder-${c}`;

      schedSlices.push({
        id: `SCH_${c}_${cursor}`,
        cpu: c,
        startUs: cursor,
        durUs: dur,
        tid: isMain ? 18492 : 18500 + c * 7,
        threadName,
        processName: `${appPackage} (${version})`,
        state: heavyBurst && toggle % 3 === 1 ? 'Runnable' : 'Running',
        priority: isMain ? 110 : 120,
      });
      cursor += dur + (heavyBurst ? 1200 : 4800);
      toggle += 1;
    }
  }

  const mainThreadName = isIos ? 'com.apple.main-thread (TID 4102)' : 'main-1 (TID 18492)';
  const renderThreadName = isIos ? 'CAMetalLayer / CoreAnimation' : 'RenderThread (TID 18504)';
  const sdkThreadName = isIos ? 'BioCatch / Lookout Queue' : 'rasp-worker (TID 18510)';
  const ioThreadName = isIos ? 'NSURLSession / CoreData' : 'okhttp-19 / Room-IO';

  const threadSlices: PerfettoThreadSlice[] = [
    {
      id: 'TS_01',
      trackName: mainThreadName,
      tid: isIos ? 4102 : 18492,
      depth: 0,
      startUs: 4000,
      durUs: 42000,
      cpuTimeUs: 34200,
      name: isIos ? 'UIApplication.didFinishLaunching' : 'ActivityThread.handleBindApplication',
      category: 'UI/Choreographer',
      args: { coldStartMs: isIos ? 1320 : 1840, screen: 'App Launch (NLI)' },
    },
    {
      id: 'TS_02',
      trackName: mainThreadName,
      tid: isIos ? 4102 : 18492,
      depth: 1,
      startUs: 8000,
      durUs: 19500,
      cpuTimeUs: 18100,
      name: 'RaspSDK.verifyIntegritySync',
      category: 'SDK',
      args: { budgetUs: 0, actualBlockUs: isIos ? 1200 : 14000, status: isIos ? 'Nominal' : 'Budget Breach' },
    },
    {
      id: 'TS_03',
      trackName: mainThreadName,
      tid: isIos ? 4102 : 18492,
      depth: 0,
      startUs: 74000,
      durUs: 96000,
      cpuTimeUs: 82400,
      name: isIos ? 'CADisplayLink::renderDashboard' : 'Choreographer#doFrame 1042',
      category: 'UI/Choreographer',
      args: { vsyncId: 1042, deadlineMissed: true, droppedFrames: isIos ? 3 : 46 },
    },
    {
      id: 'TS_04',
      trackName: mainThreadName,
      tid: isIos ? 4102 : 18492,
      depth: 1,
      startUs: 78000,
      durUs: 54000,
      cpuTimeUs: 51200,
      name: 'AemCardInflater.inflateSync',
      category: 'SDK',
      args: { template: 'wealth_offers_carousel', budgetMs: 12, actualMs: 54 },
    },
    {
      id: 'TS_05',
      trackName: mainThreadName,
      tid: isIos ? 4102 : 18492,
      depth: 2,
      startUs: 84000,
      durUs: 24500,
      cpuTimeUs: 23800,
      name: isIos ? 'JSONDecoder.decode(AccountsSummary)' : 'Gson.fromJson(AccountsSummary)',
      category: 'UI/Choreographer',
      args: { payloadBytes: 184200, allocations: 14280 },
    },
    {
      id: 'TS_06',
      trackName: mainThreadName,
      tid: isIos ? 4102 : 18492,
      depth: 1,
      startUs: 136000,
      durUs: 28000,
      cpuTimeUs: 4200,
      name: isIos ? 'CoreData.executeFetchRequest' : 'SQLiteDatabase.rawQuery(ledger)',
      category: 'Database/IO',
      args: { sqlLockWaitUs: 21400, rows: 1420 },
    },
    {
      id: 'TS_07',
      trackName: renderThreadName,
      tid: isIos ? 4118 : 18504,
      depth: 0,
      startUs: 170000,
      durUs: 52000,
      cpuTimeUs: 44100,
      name: isIos ? 'CAMetalDrawable::presentAndCommit' : 'DrawFrame -> LottieShaderFlush',
      category: 'RenderThread/Metal',
      args: { overdrawLayers: 6, gpuWaitUs: 14800 },
    },
    {
      id: 'TS_08',
      trackName: sdkThreadName,
      tid: isIos ? 4125 : 18510,
      depth: 0,
      startUs: 12000,
      durUs: 68000,
      cpuTimeUs: 48000,
      name: 'LookoutSDK + BioCatch Passive Collect',
      category: 'SDK',
      args: { sensorHz: 120, memoryMb: 22.4 },
    },
    {
      id: 'TS_09',
      trackName: ioThreadName,
      tid: isIos ? 4131 : 18524,
      depth: 0,
      startUs: 48000,
      durUs: 118000,
      cpuTimeUs: 12400,
      name: 'TLS Handshake + /api/v2/dashboard/accounts-summary',
      category: 'Network',
      args: { httpStatus: 200, ttfbMs: 920 },
    },
  ];

  const frameTimeline: PerfettoFrameTimeline[] = Array.from({ length: 12 }, (_, idx) => {
    const startUs = 20000 + idx * 16667;
    const isJank = idx >= 4 && idx <= 9;
    const expectedEndUs = startUs + 16667;
    const actualEndUs = isJank ? expectedEndUs + (idx === 6 ? 34200 : 14800) : expectedEndUs - 1800;
    return {
      token: 1038 + idx,
      displayFrameToken: 2090 + idx,
      startUs,
      expectedEndUs,
      actualEndUs,
      layerName: isIos ? `${appPackage}#UIWindowScene` : `${appPackage}/MainActivity#0`,
      jankType: !isJank
        ? 'None'
        : isIos
          ? 'CAMetalDrawableStall'
          : idx === 6
            ? 'AppDeadlineMissed'
            : 'BufferStuffing',
      presentType: !isJank ? 'OnTime' : idx === 6 ? 'Dropped' : 'Late',
    };
  });

  const ipcTransactions: PerfettoIpcTransaction[] = [
    {
      id: 'IPC_01',
      protocol: isIos ? 'XPC / Mach' : 'Binder',
      callerThread: mainThreadName,
      targetService: isIos ? 'com.apple.Security.keychaind' : 'android.security.keystore2',
      method: 'verifyBiometricEnclaveKey()',
      startUs: 14000,
      durUs: 6800,
      sync: true,
      payloadBytes: 512,
    },
    {
      id: 'IPC_02',
      protocol: isIos ? 'XPC / Mach' : 'Binder',
      callerThread: renderThreadName,
      targetService: isIos ? 'com.apple.backboardd' : 'SurfaceFlinger',
      method: 'commitTransactionSync()',
      startUs: 174000,
      durUs: 14200,
      sync: true,
      payloadBytes: 4096,
    },
    {
      id: 'IPC_03',
      protocol: isIos ? 'XPC / Mach' : 'Binder',
      callerThread: ioThreadName,
      targetService: isIos ? 'com.apple.locationd' : 'system_server::LocationManagerService',
      method: 'requestBalancedLocationUpdate()',
      startUs: 92000,
      durUs: 4100,
      sync: false,
      payloadBytes: 256,
    },
  ];

  const sampleXs = Array.from({ length: 24 }, (_, i) => i * 10000);
  const counters: PerfettoCounterTrack[] = [
    {
      name: isIos ? 'App CPU Freq Proxy (P-Core)' : 'cpufreq cpu0 (Prime Core)',
      unit: 'MHz',
      source: isIos ? 'os_signpost' : 'ftrace',
      points: sampleXs.map((x, i) => ({
        offsetUs: x,
        value: i >= 7 && i <= 16 ? (isIos ? 3890 : 3100) : 1850,
      })),
    },
    {
      name: isIos ? 'PhysFootprint (MetricKit)' : 'heapprofd RSS / App PSS',
      unit: 'MB',
      source: isIos ? 'MetricKit' : 'heapprofd',
      points: sampleXs.map((x, i) => ({
        offsetUs: x,
        value: Number((340 + i * 14.5 + (scenario === 'Memory Leak & heapprofd / VM' ? i * 8 : 0)).toFixed(1)),
      })),
    },
    {
      name: isIos ? 'Display Refresh (ProMotion)' : 'power.rails.cpu.big',
      unit: isIos ? 'Hz' : 'mW',
      source: isIos ? 'os_signpost' : 'ftrace',
      points: sampleXs.map((x, i) => ({
        offsetUs: x,
        value: isIos ? (i >= 7 && i <= 15 ? 48 : 120) : i >= 7 && i <= 16 ? 2840 : 790,
      })),
    },
  ];

  return {
    traceId: `PRF_${device.osName.toUpperCase()}_${Date.now()}`,
    engine: isIos
      ? 'Apple Instruments / os_signpost + MetricKit'
      : 'Perfetto v47 (ftrace / atrace / heapprofd)',
    scenario,
    durationUs,
    probesEnabled,
    schedSlices,
    threadSlices,
    frameTimeline,
    ipcTransactions,
    counters,
  };
}

export function exportPerfettoChromeTraceJson(session: SessionData): string {
  const trace = session.perfettoTrace;
  if (!trace) {
    return JSON.stringify(
      {
        displayTimeUnit: 'ms',
        traceEvents: [],
        note: 'No Perfetto trace is stored for this session. A generated timeline is not a device capture.',
      },
      null,
      2
    );
  }

  const traceEvents: Array<Record<string, unknown>> = [];

  for (const s of trace.schedSlices) {
    traceEvents.push({
      name: `${s.threadName} [${s.state}]`,
      cat: 'sched',
      ph: 'X',
      ts: s.startUs,
      dur: s.durUs,
      pid: session.application.pid,
      tid: `CPU ${s.cpu}`,
      args: { threadTid: s.tid, priority: s.priority },
    });
  }

  for (const sl of trace.threadSlices) {
    traceEvents.push({
      name: sl.name,
      cat: sl.category,
      ph: 'X',
      ts: sl.startUs,
      dur: sl.durUs,
      pid: session.application.pid,
      tid: sl.tid,
      args: sl.args,
    });
  }

  for (const ft of trace.frameTimeline) {
    traceEvents.push({
      name: `Frame #${ft.token} (${ft.presentType})`,
      cat: 'frame_timeline',
      ph: 'X',
      ts: ft.startUs,
      dur: ft.actualEndUs - ft.startUs,
      pid: session.application.pid,
      tid: 'DisplayVSync',
      args: { layerName: ft.layerName, jankType: ft.jankType },
    });
  }

  for (const c of trace.counters) {
    for (const pt of c.points) {
      traceEvents.push({
        name: c.name,
        cat: 'counter',
        ph: 'C',
        ts: pt.offsetUs,
        pid: session.application.pid,
        args: { [c.unit]: pt.value },
      });
    }
  }

  return JSON.stringify(
    {
      displayTimeUnit: 'ms',
      metadata: {
        sessionId: session.sessionId,
        engine: trace.engine,
        os: `${session.device.osName} ${session.device.osVersion}`,
        deviceModel: session.device.model,
        packageName: session.application.packageName,
        probesEnabled: trace.probesEnabled,
      },
      traceEvents,
    },
    null,
    2
  );
}
