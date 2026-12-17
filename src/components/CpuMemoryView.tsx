import { useState } from 'react';
import { Camera, Cpu, HardDrive } from 'lucide-react';
import { detectMemoryLeak, formatOffsetTime } from '../lib/analytics';
import type { SessionData } from '../lib/types';

interface CpuMemoryViewProps {
  session: SessionData;
}

interface HeapSnapshot {
  id: string;
  label: string;
  offsetMs: number;
  pssMb: number;
  dalvikMb: number | null;
  nativeMb: number | null;
  retainedObjects: number;
}

export function CpuMemoryView({ session }: CpuMemoryViewProps) {
  const metrics = session.metrics;
  const latest = metrics[metrics.length - 1];
  const leak = detectMemoryLeak(metrics);
  const [snapshots, setSnapshots] = useState<HeapSnapshot[]>(() => {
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
        retainedObjects: 1420,
      },
      {
        id: 'SNAP_MID',
        label: `Post-Navigation (${mid.activeScreen})`,
        offsetMs: mid.offsetMs,
        pssMb: mid.appMemoryMb,
        dalvikMb: mid.dalvikMemoryMb,
        nativeMb: mid.nativeMemoryMb,
        retainedObjects: 1890,
      },
    ];
  });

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
        retainedObjects: 1420 + Math.max(0, Math.round((latest.appMemoryMb - (metrics[0]?.appMemoryMb ?? 0)) * 3.1)),
      },
    ]);
  };

  const avgCpu = metrics.length ? metrics.reduce((s, m) => s + m.appCpuPercent, 0) / metrics.length : 0;
  const coreCount = session.device.cpuCores;
  const perCoreLoads = Array.from({ length: coreCount }, (_, i) => {
    const base = Math.min(98, (avgCpu / coreCount) * (i < 2 ? 2.4 : i < 4 ? 1.5 : 0.7));
    return Number(Math.max(4, base).toFixed(1));
  });

  const maxMem = Math.max(900, ...metrics.map((m) => m.appMemoryMb));
  const totalGcCount = metrics.reduce((s, m) => s + m.gcCount, 0);
  const totalGcPause = metrics.reduce((s, m) => s + m.gcPauseMs, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">CPU Profiling &amp; Memory Leak Diagnostics</h1>
          <p className="mt-1 text-xs text-slate-500">
            Per-core utilization, method hotspots, Dalvik vs Native heap growth, and baseline retention analysis
          </p>
        </div>
        <button
          type="button"
          onClick={captureSnapshot}
          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
        >
          <Camera className="h-3.5 w-3.5" />
          Capture Heap Snapshot
        </button>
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
              {session.device.cpuArchitecture} · {session.device.cpuCores} cores @ {session.device.maxFreqGhz} GHz
            </span>
          </div>

          <div className="mt-4 space-y-2.5">
            {session.device.capabilities.perCoreCpu === 'unavailable' ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                Per-core CPU telemetry is marked <strong>unavailable</strong> on {session.device.osName} {session.device.osVersion} due to OS sandbox restrictions. App process CPU remains measured via task_info.
              </div>
            ) : (
              perCoreLoads.map((load, idx) => (
                <div key={idx} className="space-y-1">
                  <div className="flex justify-between text-xs font-mono tabular-nums">
                    <span className="text-slate-600">
                      Core {idx} ({idx < 2 ? 'Prime' : idx < 4 ? 'Perf' : 'Efficiency'})
                    </span>
                    <span className="font-semibold text-slate-900">{load}%</span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${load > 80 ? 'bg-red-600' : load > 55 ? 'bg-amber-500' : 'bg-blue-600'}`}
                      style={{ width: `${load}%` }}
                    />
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-100 pt-3 text-xs font-mono tabular-nums">
            <div>
              <div className="text-slate-500">Active Threads</div>
              <div className="mt-0.5 text-base font-bold text-slate-900">{latest?.threads ?? 0}</div>
            </div>
            <div>
              <div className="text-slate-500">Thermal Status</div>
              <div className={`mt-0.5 text-base font-bold capitalize ${latest?.thermalState === 'serious' || latest?.thermalState === 'critical' ? 'text-red-600' : 'text-emerald-600'}`}>
                {latest?.thermalState ?? 'nominal'} ({latest?.batteryTempC ?? 31}°C)
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">CPU Method Hotspots &amp; Stack Sampling</h2>
              <p className="text-xs text-slate-500">Top sampled functions ranked by inclusive CPU time</p>
            </div>
          </div>

          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-semibold">Function / Symbol</th>
                  <th className="py-2 pr-3 font-semibold">Thread</th>
                  <th className="py-2 pr-3 font-semibold">Category</th>
                  <th className="py-2 pr-3 font-semibold text-right">Self CPU</th>
                  <th className="py-2 font-semibold text-right">Total CPU</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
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
              <div className="text-slate-500">Baseline PSS</div>
              <div className="mt-1 text-sm font-bold text-slate-900">{leak.baselineMemoryMb} MB</div>
            </div>
            <div className="rounded-lg bg-slate-50 p-2.5 border border-slate-200">
              <div className="text-slate-500">Peak PSS</div>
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
              <div className="mt-1 text-sm font-bold text-slate-900">{totalGcCount} / {totalGcPause.toFixed(0)}ms</div>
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
                <span>App PSS vs Dalvik vs Native Heap (MB)</span>
                <span className="font-mono">Amber: PSS · Brown: Dalvik · Slate: Native</span>
              </div>
              <svg viewBox="0 0 540 130" className="w-full h-32 rounded-lg border border-slate-200 bg-slate-50">
                <polyline
                  fill="none"
                  stroke="#B45309"
                  strokeWidth="2"
                  points={metrics
                    .map((m, idx) => `${((idx / (metrics.length - 1)) * 540).toFixed(1)},${(120 - (m.appMemoryMb / maxMem) * 110).toFixed(1)}`)
                    .join(' ')}
                />
                {metrics.some((m) => m.dalvikMemoryMb !== null) && (
                  <polyline
                    fill="none"
                    stroke="#78350F"
                    strokeWidth="1.5"
                    strokeDasharray="3 2"
                    points={metrics
                      .map((m, idx) => `${((idx / (metrics.length - 1)) * 540).toFixed(1)},${(120 - ((m.dalvikMemoryMb ?? 0) / maxMem) * 110).toFixed(1)}`)
                      .join(' ')}
                  />
                )}
                {metrics.some((m) => m.nativeMemoryMb !== null) && (
                  <polyline
                    fill="none"
                    stroke="#475569"
                    strokeWidth="1.5"
                    points={metrics
                      .map((m, idx) => `${((idx / (metrics.length - 1)) * 540).toFixed(1)},${(120 - ((m.nativeMemoryMb ?? 0) / maxMem) * 110).toFixed(1)}`)
                      .join(' ')}
                  />
                )}
              </svg>
            </div>
          )}
        </div>

        {/* Heap Snapshots Comparison */}
        <div className="lg:col-span-6 rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Heap Snapshots &amp; Before/After Comparison</h2>
              <p className="text-xs text-slate-500">Compare retained allocations across screen open/close transitions</p>
            </div>
          </div>

          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-semibold">Snapshot</th>
                  <th className="py-2 pr-3 font-semibold">Offset</th>
                  <th className="py-2 pr-3 font-semibold text-right">PSS (MB)</th>
                  <th className="py-2 pr-3 font-semibold text-right">Dalvik</th>
                  <th className="py-2 pr-3 font-semibold text-right">Native</th>
                  <th className="py-2 font-semibold text-right">Retained Objs</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {snapshots.map((snap, idx) => {
                  const basePss = snapshots[0]?.pssMb ?? snap.pssMb;
                  const delta = snap.pssMb - basePss;
                  return (
                    <tr key={snap.id} className="hover:bg-slate-50">
                      <td className="py-2.5 pr-3 font-medium text-slate-900">{snap.label}</td>
                      <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-500">{formatOffsetTime(snap.offsetMs)}</td>
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-900">
                        {snap.pssMb.toFixed(1)}
                        {idx > 0 && (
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
                      <td className="py-2.5 text-right font-mono tabular-nums text-slate-700">{snap.retainedObjects}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
