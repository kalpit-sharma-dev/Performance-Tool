import { useEffect, useState } from 'react';
import { Camera, Cpu, HardDrive } from 'lucide-react';
import { detectMemoryLeak, formatOffsetTime } from '../lib/analytics';
import { coreBusyIdle, coreFreePercent } from '../lib/coreLoad';
import type { MetricPoint, SessionData } from '../lib/types';
import { TimeSeriesChart } from './TimeSeriesChart';

function heapSegments(
  metrics: MetricPoint[],
  pick: (point: MetricPoint) => number | null,
  maxMem: number
): string[][] {
  const segments: string[][] = [];
  let segment: string[] = [];
  metrics.forEach((point, idx) => {
    const value = pick(point);
    if (value == null) {
      if (segment.length > 0) segments.push(segment);
      segment = [];
      return;
    }
    const x = (idx / (metrics.length - 1)) * 540;
    const y = 120 - (value / maxMem) * 110;
    segment.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  });
  if (segment.length > 0) segments.push(segment);
  return segments.filter((points) => points.length >= 2);
}

interface CpuMemoryViewProps {
  session: SessionData;
}

interface HeapSnapshot {
  id: string;
  label: string;
  offsetMs: number;
  pssMb: number | null;
  dalvikMb: number | null;
  nativeMb: number | null;
  retainedObjects: number | null;
}

function buildHeapSnapshots(metrics: SessionData['metrics']): HeapSnapshot[] {
  const first = metrics[0];
  const mid = metrics[Math.floor(metrics.length / 2)] ?? first;
  if (!first) return [];
  return [
    {
      id: 'SNAP_BASE',
      label: `Baseline (${first.activeScreen})`,
      offsetMs: first.offsetMs,
      pssMb: first.appMemoryMb,
      dalvikMb: first.dalvikMemoryMb,
      nativeMb: first.nativeMemoryMb,
      retainedObjects: first.viewCount ?? null,
    },
    {
      id: 'SNAP_MID',
      label: `Post-Navigation (${mid.activeScreen})`,
      offsetMs: mid.offsetMs,
      pssMb: mid.appMemoryMb,
      dalvikMb: mid.dalvikMemoryMb,
      nativeMb: mid.nativeMemoryMb,
      retainedObjects: mid.viewCount ?? null,
    },
  ];
}

export function CpuMemoryView({ session }: CpuMemoryViewProps) {
  const metrics = session.metrics;
  const latest = metrics[metrics.length - 1];
  const leak = detectMemoryLeak(metrics);
  const [snapshots, setSnapshots] = useState<HeapSnapshot[]>(() => buildHeapSnapshots(metrics));

  const captureSnapshot = () => {
    if (!latest) return;
    setSnapshots((prev) => [
      ...prev,
      {
        id: `SNAP_${Date.now()}`,
        label: `Manual Snapshot (${latest.activeScreen})`,
        offsetMs: latest.offsetMs,
        pssMb: latest.appMemoryMb,
        dalvikMb: latest.dalvikMemoryMb,
        nativeMb: latest.nativeMemoryMb,
        retainedObjects: latest.viewCount ?? null,
      },
    ]);
  };

  const measuredCores = latest?.perCoreCpuPercent?.filter((value): value is number => typeof value === 'number') ?? [];

  const memoryValues = metrics.map((m) => m.appMemoryMb).filter((value): value is number => value != null);
  const maxMem = Math.max(900, ...(memoryValues.length ? memoryValues : [0]));
  const gcSamples = metrics.map((m) => m.gcCount).filter((value): value is number => value != null);
  const pauseSamples = metrics.map((m) => m.gcPauseMs).filter((value): value is number => value != null);
  const totalGcCount = gcSamples.reduce((sum, value) => sum + value, 0);
  const totalGcPause = pauseSamples.reduce((sum, value) => sum + value, 0);

  const flameFrames = session.flameFrames ?? [];
  const [selectedFrameId, setSelectedFrameId] = useState<string>(flameFrames[0]?.id ?? '');

  useEffect(() => {
    setSnapshots(buildHeapSnapshots(session.metrics));
    setSelectedFrameId(session.flameFrames?.[0]?.id ?? '');
  }, [session.sessionId]);
  const selectedFrame = flameFrames.find((f) => f.id === selectedFrameId) ?? flameFrames[0] ?? null;
  const maxDepth = Math.max(0, ...flameFrames.map((f) => f.depth));

  const categoryColor = (cat: string) => {
    if (cat === 'UI Thread') return '#2563EB';
    if (cat === 'SDK') return '#D97706';
    if (cat === 'JSON/Parsing') return '#7C3AED';
    if (cat === 'Crypto') return '#DC2626';
    return '#0D9488';
  };

  return (
    <div className="space-y-6">
      {session.launchComparison && (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs">
          <h2 className="text-sm font-semibold text-slate-900">CPU and threads around app launch</h2>
          <p className="mt-1 text-slate-600">
            Before launch: app CPU {session.launchComparison.before.appCpuPercent ?? 'UNAVAIL'}
            {session.launchComparison.before.appCpuPercent == null ? '' : '%'}, device CPU {session.launchComparison.before.deviceCpuPercent ?? 'UNAVAIL'}
            {session.launchComparison.before.deviceCpuPercent == null ? '' : '%'}, app threads {session.launchComparison.before.threads ?? 'UNAVAIL'}, device threads {session.launchComparison.before.deviceThreads ?? 'UNAVAIL'}
            {session.launchComparison.before.appMemoryMb == null ? '' : `, app memory ${session.launchComparison.before.appMemoryMb} MB`}
            {session.launchComparison.before.residentMemoryMb == null ? '' : `, resident ${session.launchComparison.before.residentMemoryMb} MB`}
            {session.launchComparison.before.hotThreads.length > 0 ? `, hot threads ${session.launchComparison.before.hotThreads.map((thread) => `${thread.name} ${thread.cpuPercent}%`).join(', ')}` : ''}.
            During launch: app CPU {session.launchComparison.during?.appCpuPercent ?? 'UNAVAIL'}
            {session.launchComparison.during?.appCpuPercent == null ? '' : '%'}, device CPU {session.launchComparison.during?.deviceCpuPercent ?? 'UNAVAIL'}
            {session.launchComparison.during?.deviceCpuPercent == null ? '' : '%'}, app threads {session.launchComparison.during?.threads ?? 'UNAVAIL'}, device threads {session.launchComparison.during?.deviceThreads ?? 'UNAVAIL'}
            {session.launchComparison.during?.appMemoryMb == null ? '' : `, app memory ${session.launchComparison.during.appMemoryMb} MB`}
            {session.launchComparison.during?.residentMemoryMb == null ? '' : `, resident ${session.launchComparison.during.residentMemoryMb} MB`}
            {session.launchComparison.during && session.launchComparison.during.hotThreads.length > 0 ? `, hot threads ${session.launchComparison.during.hotThreads.map((thread) => `${thread.name} ${thread.cpuPercent}%`).join(', ')}` : ''}.
          </p>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">CPU Profiling &amp; Memory Leak Diagnostics</h1>
          <p className="mt-1 text-xs text-slate-500">
            Per-core utilization, interactive CPU flame graph, thread states, component memory, and lifecycle callbacks
          </p>
        </div>
        <button
          type="button"
          onClick={captureSnapshot}
          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
        >
          <Camera className="h-3.5 w-3.5" />
          Save memory snapshot
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <TimeSeriesChart
          title="App and device CPU"
          unit="%"
          series={[
            { label: 'App', color: '#2563EB', values: session.metrics.map((point) => point.appCpuPercent) },
            { label: 'Device', color: '#0284C7', values: session.metrics.map((point) => point.deviceCpuPercent) },
          ]}
        />
        <TimeSeriesChart
          title="App memory"
          unit="MB"
          note="Android PSS and RSS, or iPhone physical footprint, resident RAM, anonymous memory, and compressed memory."
          series={[
            { label: 'App memory', color: '#B45309', values: session.metrics.map((point) => point.appMemoryMb) },
            { label: 'Resident', color: '#C2410C', values: session.metrics.map((point) => point.residentMemoryMb) },
            { label: 'Anonymous', color: '#9A3412', values: session.metrics.map((point) => point.anonMemoryMb) },
            { label: 'Compressed', color: '#7C2D12', values: session.metrics.map((point) => point.compressedMemoryMb) },
            { label: 'Java heap', color: '#92400E', values: session.metrics.map((point) => point.dalvikMemoryMb) },
            { label: 'Native heap', color: '#475569', values: session.metrics.map((point) => point.nativeMemoryMb) },
          ]}
        />
        <TimeSeriesChart
          title="CPU frequency"
          unit="MHz"
          note="Mean of the frequencies scaling_cur_freq reported. Empty on iPhone."
          series={[{ label: 'Mean frequency', color: '#1D4ED8', values: session.metrics.map((point) => point.cpuFreqMhz) }]}
        />
      </div>

      {/* CPU Section */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <Cpu className="h-4 w-4 text-blue-600" />
              <h2 className="text-sm font-semibold text-slate-900">CPU Cores &amp; Thermal Headroom</h2>
            </div>
            <span className="text-xs font-mono text-slate-500">
              {session.device.cpuArchitecture || 'N/A'} · {session.device.cpuCores ? `${session.device.cpuCores} cores` : 'cores N/A'} @ {session.device.maxFreqGhz ? `${session.device.maxFreqGhz} GHz` : 'N/A'}
            </span>
          </div>

          <div className="mt-4 space-y-2.5">
            {session.device.capabilities?.perCoreCpu === 'unavailable' ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                Per-core CPU telemetry is marked <strong>unavailable</strong> on {session.device.osName} {session.device.osVersion}. App process CPU is shown only when a collector actually measured it.
              </div>
            ) : measuredCores.length === 0 ? (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                Per-core utilization was not collected for this session. Process CPU remains available from the samples that were recorded. A live Android profile fills these bars from /proc/stat deltas.
              </div>
            ) : (
              <>
                <p className="text-xs text-slate-600">
                  {coreBusyIdle(measuredCores)?.busy ?? 0} busy · {coreBusyIdle(measuredCores)?.idle ?? 0} idle · {measuredCores.length} measured.
                  A core is busy at 5% or more. Free is 100 minus the used percent on that core.
                </p>
                {measuredCores.map((load, idx) => (
                  <div key={idx} className="space-y-1">
                    <div className="flex justify-between text-xs font-mono tabular-nums">
                      <span className="text-slate-600">Core {idx}</span>
                      <span className="font-semibold text-slate-900">{load}% used · {coreFreePercent(load)}% free</span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${load > 80 ? 'bg-red-600' : load > 55 ? 'bg-amber-500' : 'bg-blue-600'}`}
                        style={{ width: `${load}%` }}
                      />
                    </div>
                  </div>
                ))}
              </>
            )}
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-100 pt-3 text-xs font-mono tabular-nums">
            <div>
              <div className="text-slate-500">Active Threads</div>
              <div className="mt-0.5 text-base font-bold text-slate-900">{latest?.threads == null ? 'UNAVAIL' : latest.threads}</div>
            </div>
            <div>
              <div className="text-slate-500">Thermal Status</div>
              <div className={`mt-0.5 text-base font-bold capitalize ${latest?.thermalState === 'serious' || latest?.thermalState === 'critical' ? 'text-red-600' : 'text-emerald-600'}`}>
                {latest?.thermalState ?? 'UNAVAIL'} ({latest?.batteryTempC == null ? 'UNAVAIL' : `${latest.batteryTempC}°C`})
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">CPU Method Hotspots &amp; Stack Sampling</h2>
              <p className="text-xs text-slate-500">Frames ranked by how many captured thread stacks include them. This share is not CPU time.</p>
            </div>
          </div>

          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-semibold">Function / Symbol</th>
                  <th className="py-2 pr-3 font-semibold">Thread</th>
                  <th className="py-2 pr-3 font-semibold">Category</th>
                  <th className="py-2 pr-3 font-semibold text-right">Self share</th>
                  <th className="py-2 font-semibold text-right">Stack share</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {session.cpuHotspots.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-4 text-slate-500">
                      No stack samples in this session. Android fills this from debuggerd when the phone allows it. iPhone fills it from a stackshot. The percentages are the share of captured threads whose stack includes that frame, not CPU time.
                    </td>
                  </tr>
                )}
                {session.cpuHotspots.map((node) => (
                  <tr key={node.id} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-3 font-mono text-slate-900 break-all">{node.symbol}</td>
                    <td className="py-2.5 pr-3 font-mono text-slate-600 whitespace-nowrap">{node.thread}</td>
                    <td className="py-2.5 pr-3 text-slate-600 whitespace-nowrap">{node.category}</td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-700">{node.selfCpuPercent.toFixed(1)}%</td>
                    <td className="py-2.5 text-right font-mono tabular-nums font-semibold text-blue-700">{node.totalCpuPercent.toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Interactive SVG CPU Flame Graph + Per-Thread States */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">CPU Call-Stack Flame Graph</h2>
              <p className="text-xs text-slate-500">
                {session.collectionSource === 'recorded-example'
                  ? 'Recorded example stacks shipped with this demo. A device profile does not include symbol stacks.'
                  : 'Latest captured stack. Frame order is innermost first. This is a stack snapshot, not a timed flame graph.'}
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-slate-600">
              <span><span className="inline-block h-2 w-2 rounded-sm bg-blue-600 mr-1" />UI Thread</span>
              <span><span className="inline-block h-2 w-2 rounded-sm bg-amber-600 mr-1" />SDK</span>
              <span><span className="inline-block h-2 w-2 rounded-sm bg-violet-600 mr-1" />Parsing</span>
              <span><span className="inline-block h-2 w-2 rounded-sm bg-teal-600 mr-1" />Network</span>
            </div>
          </div>

          {flameFrames.length === 0 ? (
            <p className="text-xs text-slate-500 py-6">No stack-trace flame samples captured for this session.</p>
          ) : (
            <>
              <svg
                viewBox={`0 0 700 ${(maxDepth + 1) * 34 + 12}`}
                className="w-full h-auto rounded-lg border border-slate-200 bg-slate-50"
              >
                {flameFrames.map((frame) => {
                  const x = (frame.startPct / 100) * 684 + 8;
                  const w = Math.max(8, (frame.widthPct / 100) * 684 - 2);
                  const y = (maxDepth - frame.depth) * 34 + 6;
                  const isSel = selectedFrame?.id === frame.id;
                  return (
                    <g
                      key={frame.id}
                      onClick={() => setSelectedFrameId(frame.id)}
                      className="cursor-pointer"
                    >
                      <rect
                        x={x}
                        y={y}
                        width={w}
                        height={28}
                        rx={3}
                        fill={categoryColor(frame.category)}
                        opacity={isSel ? 1 : 0.84}
                        stroke={isSel ? '#0F172A' : '#FFFFFF'}
                        strokeWidth={isSel ? 2 : 1}
                      />
                      {w > 54 && (
                        <text
                          x={x + 6}
                          y={y + 18}
                          fontSize="10"
                          fill="#FFFFFF"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {frame.name.slice(0, Math.max(6, Math.floor(w / 6.8)))}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>

              {selectedFrame && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2 font-mono tabular-nums">
                  <span className="font-semibold text-slate-900">{selectedFrame.name}</span>
                  <span className="text-slate-600">
                    {selectedFrame.selfMs > 0 || selectedFrame.totalMs > 16
                      ? <>Self: <strong>{selectedFrame.selfMs} ms</strong> · Total: <strong>{selectedFrame.totalMs} ms</strong> · Share: {selectedFrame.widthPct}% ({selectedFrame.category})</>
                      : <>Depth {selectedFrame.depth} · {selectedFrame.category}</>}
                  </span>
                </div>
              )}
            </>
          )}
        </div>

        <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-5">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-sm font-semibold text-slate-900">Per-Thread Utilization &amp; Thread States</h2>
            <p className="text-xs text-slate-500">Contention visibility across Runnable, Waiting, and Blocked threads</p>
          </div>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-2 font-semibold">TID / Thread</th>
                  <th className="py-2 pr-2 font-semibold">State</th>
                  <th className="py-2 pr-2 font-semibold text-right">CPU %</th>
                  <th className="py-2 font-semibold text-right">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                {(session.threadSamples ?? []).length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-4 font-sans text-slate-500">
                      No thread rows were collected. Android lists dumpsys cpuinfo threads. iPhone lists stackshot threads when that capture succeeds.
                    </td>
                  </tr>
                )}
                {(session.threadSamples ?? []).map((t) => (
                  <tr key={t.tid} className="hover:bg-slate-50">
                    <td className="py-2 pr-2 text-slate-900">
                      {t.name} <span className="text-slate-400">#{t.tid}</span>
                    </td>
                    <td
                      className={`py-2 pr-2 font-semibold ${
                        t.state === 'BLOCKED'
                          ? 'text-red-600'
                          : t.state === 'RUNNABLE'
                            ? 'text-emerald-700'
                            : 'text-slate-500'
                      }`}
                    >
                      {t.state}
                    </td>
                    <td className="py-2 pr-2 text-right text-slate-900">{session.device.osName === 'iOS' && t.cpuPercent === 0 && t.cpuTimeMs === 0 ? 'N/A' : `${t.cpuPercent.toFixed(1)}%`}</td>
                    <td className="py-2 text-right text-slate-600">{session.device.osName === 'iOS' && t.cpuTimeMs === 0 ? 'N/A' : `${t.cpuTimeMs} ms`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Memory & Leak Analysis Section */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-6 rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <HardDrive className="h-4 w-4 text-amber-600" />
              <h2 className="text-sm font-semibold text-slate-900">Automated Memory Leak Investigation</h2>
            </div>
            <span className={`text-xs font-semibold ${leak.suspected ? 'text-red-600' : 'text-emerald-600'}`}>
              {leak.suspected ? `Suspected Leak (${leak.confidence} confidence)` : 'No Leak Detected'}
            </span>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs font-mono tabular-nums">
            <div className="rounded-lg bg-slate-50 p-2.5 border border-slate-200">
              <div className="text-slate-500">Baseline memory</div>
              <div className="mt-1 text-sm font-bold text-slate-900">{leak.baselineMemoryMb} MB</div>
            </div>
            <div className="rounded-lg bg-slate-50 p-2.5 border border-slate-200">
              <div className="text-slate-500">Peak memory</div>
              <div className="mt-1 text-sm font-bold text-slate-900">{leak.peakMemoryMb} MB</div>
            </div>
            <div className="rounded-lg bg-slate-50 p-2.5 border border-slate-200">
              <div className="text-slate-500">Growth Slope</div>
              <div className={`mt-1 text-sm font-bold ${leak.slopeMbPerMin > 25 ? 'text-red-600' : 'text-slate-900'}`}>
                {leak.slopeMbPerMin >= 0 ? '+' : ''}{leak.slopeMbPerMin} MB/m
              </div>
            </div>
            <div className="rounded-lg bg-slate-50 p-2.5 border border-slate-200">
              <div className="text-slate-500">GC Cycles / Pause</div>
              <div className="mt-1 text-sm font-bold text-slate-900">
                {gcSamples.length === 0 && pauseSamples.length === 0 ? 'UNAVAIL' : `${gcSamples.length === 0 ? 'UNAVAIL' : totalGcCount} / ${pauseSamples.length === 0 ? 'UNAVAIL' : `${totalGcPause.toFixed(0)}ms`}`}
              </div>
            </div>
          </div>

          <div className="mt-4 space-y-2">
            <div className="text-xs font-semibold text-slate-800">Suspect Component: {leak.suspectComponent}</div>
            <ul className="space-y-1 text-xs text-slate-600 list-disc pl-4">
              {leak.evidence.map((ev, i) => (
                <li key={i}>{ev}</li>
              ))}
            </ul>
          </div>

          {/* Mini Memory Timeline SVG */}
          {metrics.length > 1 && (
            <div className="mt-4 pt-3 border-t border-slate-100">
              <div className="flex items-center justify-between text-xs text-slate-500 mb-1.5">
                <span>App memory vs heap (MB)</span>
                <span className="font-mono">Amber: app memory · Brown: Java heap · Slate: native or iPhone anonymous</span>
              </div>
              <svg viewBox="0 0 540 130" className="w-full h-32 rounded-lg border border-slate-200 bg-slate-50">
                {heapSegments(metrics, (point) => point.appMemoryMb, maxMem).map((points, idx) => (
                  <polyline key={`pss-${idx}`} fill="none" stroke="#B45309" strokeWidth="2" points={points.join(' ')} />
                ))}
                {heapSegments(metrics, (point) => point.dalvikMemoryMb, maxMem).map((points, idx) => (
                  <polyline key={`dalvik-${idx}`} fill="none" stroke="#78350F" strokeWidth="1.5" strokeDasharray="3 2" points={points.join(' ')} />
                ))}
                {heapSegments(metrics, (point) => point.nativeMemoryMb, maxMem).map((points, idx) => (
                  <polyline key={`native-${idx}`} fill="none" stroke="#475569" strokeWidth="1.5" points={points.join(' ')} />
                ))}
              </svg>
            </div>
          )}
        </div>

        {/* Heap Snapshots Comparison */}
        <div className="lg:col-span-6 rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Memory snapshots &amp; before/after comparison</h2>
              <p className="text-xs text-slate-500">Memory and view count copied from samples already stored on this session. A view count is not a heap-dump retained set.</p>
            </div>
          </div>

          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-semibold">Snapshot</th>
                  <th className="py-2 pr-3 font-semibold">Offset</th>
                  <th className="py-2 pr-3 font-semibold text-right">Memory (MB)</th>
                  <th className="py-2 pr-3 font-semibold text-right">Dalvik</th>
                  <th className="py-2 pr-3 font-semibold text-right">Native</th>
                  <th className="py-2 font-semibold text-right">Views</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {snapshots.map((snap, idx) => {
                  const basePss = snapshots[0]?.pssMb ?? snap.pssMb;
                  const delta = snap.pssMb == null || basePss == null ? null : snap.pssMb - basePss;
                  return (
                    <tr key={snap.id} className="hover:bg-slate-50">
                      <td className="py-2.5 pr-3 font-medium text-slate-900">{snap.label}</td>
                      <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-500">{formatOffsetTime(snap.offsetMs)}</td>
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-900">
                        {snap.pssMb == null ? 'N/A' : snap.pssMb.toFixed(1)}
                        {idx > 0 && delta != null && (
                          <span className={`ml-1 text-[11px] ${delta > 40 ? 'text-red-600' : 'text-slate-500'}`}>
                            ({delta >= 0 ? '+' : ''}{delta.toFixed(0)})
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-600">
                        {snap.dalvikMb === null ? 'N/A' : snap.dalvikMb.toFixed(1)}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-600">
                        {snap.nativeMb === null ? 'N/A' : snap.nativeMb.toFixed(1)}
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-slate-700">{snap.retainedObjects == null ? 'n/a' : snap.retainedObjects}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Component Memory Breakdown + Foreground/Background Lifecycle */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-6 rounded-xl border border-slate-200 bg-white p-5">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-sm font-semibold text-slate-900">Memory by Component &amp; Retainers</h2>
              <p className="text-xs text-slate-500">Android App Summary, or the iPhone sysmon memory breakdown</p>
          </div>
          <div className="mt-3 space-y-2.5 text-xs">
            {(session.memoryByComponent ?? []).length === 0 && (
              <p className="text-slate-500">No memory breakdown was stored for this session.</p>
            )}
            {(session.memoryByComponent ?? []).map((slice) => (
              <div key={slice.component} className="space-y-1">
                <div className="flex justify-between gap-2">
                  <span className="font-medium text-slate-800">{slice.component}</span>
                  <span className="font-mono tabular-nums text-slate-600">
                    {slice.retainedMb.toFixed(1)} MB retained / {slice.allocatedMb.toFixed(1)} MB alloc ({slice.sharePct.toFixed(1)}%)
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                  <div className="h-full rounded-full bg-amber-600" style={{ width: `${Math.min(100, slice.sharePct)}%` }} />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-12 rounded-xl border border-slate-200 bg-white p-5">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-sm font-semibold text-slate-900">Thread stacks</h2>
            <p className="text-xs text-slate-500">Latest stackshot on iPhone, or debuggerd on Android. Innermost frame first.</p>
          </div>
          {(session.threadStacks ?? []).length === 0 ? (
            <p className="mt-3 text-xs text-slate-500">No thread stacks were captured for this session.</p>
          ) : (
            <div className="mt-3 grid gap-3 lg:grid-cols-2">
              {(session.threadStacks ?? []).slice(0, 8).map((thread) => (
                <div key={thread.tid || thread.name} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                  <div className="font-mono font-semibold text-slate-900">{thread.name} #{thread.tid} · {thread.state}</div>
                  <ol className="mt-1 space-y-0.5 font-mono text-slate-700">
                    {thread.frames.slice(0, 8).map((frame, index) => (
                      <li key={`${thread.tid}-${index}`}>{index} {frame}</li>
                    ))}
                  </ol>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-6 rounded-xl border border-slate-200 bg-white p-5">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-sm font-semibold text-slate-900">Foreground / Background &amp; Low-Memory Callbacks</h2>
            <p className="text-xs text-slate-500">Process state changes, onTrimMemory events, and background telemetry flushes</p>
          </div>
          <div className="mt-3 divide-y divide-slate-100 text-xs">
            {(session.lifecycleEvents ?? []).length === 0 && (
              <p className="py-3 text-slate-500">No resumed-activity changes were recorded for this session.</p>
            )}
            {(session.lifecycleEvents ?? []).map((ev) => (
              <div key={ev.id} className="py-2 flex items-start justify-between gap-3">
                <div>
                  <div className="font-mono font-semibold text-slate-900">
                    {ev.event}
                    <span className={`ml-2 text-[11px] font-sans ${ev.foreground ? 'text-emerald-700' : 'text-amber-700'}`}>
                      {ev.foreground ? 'Foreground' : 'Background'}
                    </span>
                  </div>
                  <div className="text-slate-500 mt-0.5">{ev.detail}</div>
                </div>
                <span className="font-mono tabular-nums text-slate-400 shrink-0">{formatOffsetTime(ev.offsetMs)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
