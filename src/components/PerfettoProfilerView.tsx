import React, { useMemo, useRef, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronRight,
  Cpu,
  Download,
  FileCode,
  RotateCcw,
  Terminal,
  Zap,
} from 'lucide-react';
import { triggerDownload } from '../lib/exporters';
import {
  executePerfettoSql,
  exportPerfettoChromeTraceJson,
  PERFETTO_SQL_PRESETS,
} from '../lib/perfetto';
import type {
  PerfettoFrameTimeline,
  PerfettoIpcTransaction,
  PerfettoSchedSlice,
  PerfettoThreadSlice,
  PerfettoTraceData,
  SessionData,
} from '../lib/types';

interface PerfettoProfilerViewProps {
  session: SessionData;
  onUpdatePerfettoTrace: (nextTrace: PerfettoTraceData) => void;
  onCaptureProfile?: (kind: 'heap' | 'cpu', durationSec: 3 | 10 | 20) => Promise<{ ok: boolean; message: string }>;
}

type InspectorTab = 'selection' | 'frames_ipc' | 'sql' | 'probes';

type SelectedEntity =
  | { kind: 'sched'; item: PerfettoSchedSlice }
  | { kind: 'slice'; item: PerfettoThreadSlice }
  | { kind: 'frame'; item: PerfettoFrameTimeline }
  | { kind: 'ipc'; item: PerfettoIpcTransaction }
  | null;

function PerfettoTraceCanvas({
  session,
  trace,
  onUpdatePerfettoTrace,
}: PerfettoProfilerViewProps & { trace: PerfettoTraceData }) {

  const [zoomUs, setZoomUs] = useState<[number, number]>([0, trace.durationUs]);
  const [dragStartUs, setDragStartUs] = useState<number | null>(null);
  const [dragCurrUs, setDragCurrUs] = useState<number | null>(null);
  const [areaSelectionUs, setAreaSelectionUs] = useState<[number, number] | null>(null);
  const [selectedEntity, setSelectedEntity] = useState<SelectedEntity>({
    kind: 'slice',
    item: trace.threadSlices[2] ?? trace.threadSlices[0],
  });
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('selection');
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [sqlInput, setSqlInput] = useState(PERFETTO_SQL_PRESETS[0].sql);
  const [sqlResult, setSqlResult] = useState(() => executePerfettoSql(trace, PERFETTO_SQL_PRESETS[0].sql));
  const [captureMsg, setCaptureMsg] = useState<string | null>(null);

  const trackAreaRef = useRef<HTMLDivElement | null>(null);

  const [viewStartUs, viewEndUs] = zoomUs;
  const viewSpanUs = Math.max(1000, viewEndUs - viewStartUs);

  const pctFromUs = (us: number) => ((us - viewStartUs) / viewSpanUs) * 100;
  const usFromClientX = (clientX: number) => {
    if (!trackAreaRef.current) return viewStartUs;
    const rect = trackAreaRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    return Math.round(viewStartUs + ratio * viewSpanUs);
  };

  const toggleGroup = (key: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleExportChromeJson = () => {
    const json = exportPerfettoChromeTraceJson(session);
    triggerDownload(`${session.sessionId}_perfetto.trace.json`, json, 'application/json;charset=utf-8');
    setCaptureMsg(`Exported the stored timeline as Chrome trace JSON. A device capture is the .pftrace file from Live Monitor.`);
  };

  const handleRunSql = (queryText = sqlInput) => {
    setSqlResult(executePerfettoSql(trace, queryText));
  };

  const handleMouseDownTrack = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button[data-trace-block="true"]')) return;
    const u = usFromClientX(e.clientX);
    setDragStartUs(u);
    setDragCurrUs(u);
  };

  const handleMouseMoveTrack = (e: React.MouseEvent<HTMLDivElement>) => {
    if (dragStartUs === null) return;
    setDragCurrUs(usFromClientX(e.clientX));
  };

  const handleMouseUpTrack = () => {
    if (dragStartUs !== null && dragCurrUs !== null && Math.abs(dragCurrUs - dragStartUs) >= 2000) {
      const s = Math.min(dragStartUs, dragCurrUs);
      const e = Math.max(dragStartUs, dragCurrUs);
      setAreaSelectionUs([s, e]);
      setZoomUs([s, e]);
      setInspectorTab('selection');
    }
    setDragStartUs(null);
    setDragCurrUs(null);
  };

  const cpuCores = useMemo(() => {
    const set = new Set(trace.schedSlices.map((s) => s.cpu));
    return Array.from(set).sort((a, b) => a - b);
  }, [trace.schedSlices]);

  const threadTrackNames = useMemo(() => {
    return Array.from(new Set(trace.threadSlices.map((s) => s.trackName)));
  }, [trace.threadSlices]);

  const areaSlices = useMemo(() => {
    if (!areaSelectionUs) return [];
    const [as, ae] = areaSelectionUs;
    return trace.threadSlices.filter((s) => s.startUs + s.durUs >= as && s.startUs <= ae);
  }, [trace.threadSlices, areaSelectionUs]);

  const sliceColor = (cat: PerfettoThreadSlice['category']) => {
    if (cat === 'UI/Choreographer') return 'bg-blue-600 text-white';
    if (cat === 'RenderThread/Metal') return 'bg-violet-600 text-white';
    if (cat === 'SDK') return 'bg-amber-600 text-white';
    if (cat === 'Database/IO') return 'bg-rose-600 text-white';
    if (cat === 'Network') return 'bg-teal-600 text-white';
    return 'bg-slate-700 text-white';
  };

  const schedColor = (threadName: string, state: PerfettoSchedSlice['state']) => {
    if (state === 'Runnable') return 'bg-amber-400 text-slate-900';
    if (threadName.includes('main')) return 'bg-blue-600 text-white';
    if (threadName.includes('Render') || threadName.includes('CoreAnimation')) return 'bg-violet-600 text-white';
    if (threadName.includes('rasp') || threadName.includes('sdk')) return 'bg-amber-600 text-white';
    return 'bg-emerald-600 text-white';
  };

  return (
    <div className="space-y-4">
      {/* Header & Trace Recording / Scenario Configurator */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            Perfetto &amp; OS System Trace Profiler ({session.device.osName})
          </h1>
          <p className="mt-1 text-xs text-slate-500 font-mono">
            Stored timeline · Engine: {trace.engine} · Probes: {trace.probesEnabled.slice(0, 4).join(', ')}
            {trace.probesEnabled.length > 4 ? ` +${trace.probesEnabled.length - 4}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportChromeJson}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Export ui.perfetto.dev JSON
          </button>

          {(viewStartUs > 0 || viewEndUs < trace.durationUs) && (
            <button
              type="button"
              onClick={() => {
                setZoomUs([0, trace.durationUs]);
                setAreaSelectionUs(null);
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-200 whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Zoom
            </button>
          )}
        </div>
      </div>

      {captureMsg && (
        <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-800">
          <span>{captureMsg}</span>
          <button type="button" onClick={() => setCaptureMsg(null)} className="underline text-[11px]">
            Dismiss
          </button>
        </div>
      )}

      {session.device.osName === 'iOS' && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-900">
          iOS Mode Active: Kernel-level ftrace and raw power-rail counters are unavailable per iOS sandbox policy. Traces reflect <strong>os_signpost</strong>, <strong>CoreAnimation DisplayLink</strong>, <strong>Mach XPC</strong>, and <strong>MetricKit</strong> telemetry.
        </div>
      )}

      {/* Multi-Track Perfetto Swimlane Timeline */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        {/* Time Ruler */}
        <div className="grid grid-cols-12 border-b border-slate-200 bg-slate-50 text-[11px] font-mono tabular-nums text-slate-500">
          <div className="col-span-3 px-3 py-2 font-semibold text-slate-700 border-r border-slate-200 flex items-center justify-between">
            <span>Trace Tracks (Drag timeline to zoom/select)</span>
          </div>
          <div className="col-span-9 px-2 py-2 flex items-center justify-between">
            {[0, 0.25, 0.5, 0.75, 1].map((r) => {
              const tMs = (viewStartUs + r * viewSpanUs) / 1000;
              return <span key={r}>{tMs.toFixed(1)} ms</span>;
            })}
          </div>
        </div>

        <div
          ref={trackAreaRef}
          onMouseDown={handleMouseDownTrack}
          onMouseMove={handleMouseMoveTrack}
          onMouseUp={handleMouseUpTrack}
          onMouseLeave={() => {
            setDragStartUs(null);
            setDragCurrUs(null);
          }}
          className="relative select-none divide-y divide-slate-200 text-xs"
        >
          {/* Active drag highlight overlay */}
          {dragStartUs !== null && dragCurrUs !== null && (
            <div
              className="pointer-events-none absolute top-0 bottom-0 z-20 bg-blue-500/15 border-x border-blue-600"
              style={{
                left: `${25 + Math.max(0, Math.min(pctFromUs(dragStartUs), pctFromUs(dragCurrUs))) * 0.75}%`,
                width: `${Math.abs(pctFromUs(dragCurrUs) - pctFromUs(dragStartUs)) * 0.75}%`,
              }}
            />
          )}

          {/* Group 1: CPU Scheduling / Ftrace */}
          <div>
            <button
              type="button"
              onClick={() => toggleGroup('sched')}
              className="w-full flex items-center gap-2 bg-slate-50/70 px-3 py-1.5 text-left text-xs font-semibold text-slate-800 hover:bg-slate-100"
            >
              {collapsedGroups.sched ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              <Cpu className="h-3.5 w-3.5 text-blue-600" />
              <span>CPU Scheduling ({cpuCores.length} cores · {session.device.osName === 'iOS' ? 'Mach Thread Info' : 'ftrace sched_switch'})</span>
            </button>
            {!collapsedGroups.sched &&
              cpuCores.map((cpu) => {
                const slices = trace.schedSlices.filter(
                  (s) => s.cpu === cpu && s.startUs + s.durUs >= viewStartUs && s.startUs <= viewEndUs
                );
                return (
                  <div key={cpu} className="grid grid-cols-12 border-t border-slate-100 items-center h-7">
                    <div className="col-span-3 px-3 font-mono text-[11px] text-slate-600 border-r border-slate-200 truncate">
                      CPU {cpu} ({cpu < 2 ? 'Prime' : cpu < 4 ? 'Perf' : 'Eff'})
                    </div>
                    <div className="col-span-9 relative h-full overflow-hidden">
                      {slices.map((sl) => {
                        const left = Math.max(0, pctFromUs(sl.startUs));
                        const right = Math.min(100, pctFromUs(sl.startUs + sl.durUs));
                        const width = Math.max(0.5, right - left);
                        return (
                          <button
                            key={sl.id}
                            type="button"
                            data-trace-block="true"
                            onClick={() => {
                              setSelectedEntity({ kind: 'sched', item: sl });
                              setInspectorTab('selection');
                            }}
                            title={`${sl.threadName} (${(sl.durUs / 1000).toFixed(2)}ms · ${sl.state})`}
                            className={`absolute top-1 bottom-1 rounded-[2px] px-1 text-[10px] font-mono truncate border border-white/40 ${schedColor(sl.threadName, sl.state)}`}
                            style={{ left: `${left}%`, width: `${width}%` }}
                          >
                            {width > 4 ? sl.threadName : ''}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
          </div>

          {/* Group 2: SurfaceFlinger / CoreAnimation FrameTimeline */}
          <div>
            <button
              type="button"
              onClick={() => toggleGroup('frames')}
              className="w-full flex items-center gap-2 bg-slate-50/70 px-3 py-1.5 text-left text-xs font-semibold text-slate-800 hover:bg-slate-100"
            >
              {collapsedGroups.frames ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              <Activity className="h-3.5 w-3.5 text-violet-600" />
              <span>Frame Timeline (VSync Expected vs Actual · {session.device.osName === 'iOS' ? 'CAMetalDisplayLink' : 'SurfaceFlinger'})</span>
            </button>
            {!collapsedGroups.frames && (
              <div className="grid grid-cols-12 border-t border-slate-100 items-center h-9">
                <div className="col-span-3 px-3 font-mono text-[11px] text-slate-600 border-r border-slate-200 truncate">
                  Actual Frame Present
                </div>
                <div className="col-span-9 relative h-full overflow-hidden">
                  {trace.frameTimeline
                    .filter((f) => f.actualEndUs >= viewStartUs && f.startUs <= viewEndUs)
                    .map((ft) => {
                      const left = Math.max(0, pctFromUs(ft.startUs));
                      const right = Math.min(100, pctFromUs(ft.actualEndUs));
                      const width = Math.max(0.8, right - left);
                      const color =
                        ft.presentType === 'Dropped'
                          ? 'bg-red-600 text-white'
                          : ft.presentType === 'Late'
                            ? 'bg-amber-500 text-slate-950'
                            : 'bg-emerald-600 text-white';
                      return (
                        <button
                          key={ft.token}
                          type="button"
                          data-trace-block="true"
                          onClick={() => {
                            setSelectedEntity({ kind: 'frame', item: ft });
                            setInspectorTab('selection');
                          }}
                          className={`absolute top-1.5 bottom-1.5 rounded-[3px] px-1 text-[10px] font-mono font-semibold truncate border border-white/50 ${color}`}
                          style={{ left: `${left}%`, width: `${width}%` }}
                        >
                          #{ft.token}
                        </button>
                      );
                    })}
                </div>
              </div>
            )}
          </div>

          {/* Group 3: Userspace Thread Slices (atrace / os_signpost) */}
          <div>
            <button
              type="button"
              onClick={() => toggleGroup('threads')}
              className="w-full flex items-center gap-2 bg-slate-50/70 px-3 py-1.5 text-left text-xs font-semibold text-slate-800 hover:bg-slate-100"
            >
              {collapsedGroups.threads ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              <FileCode className="h-3.5 w-3.5 text-blue-600" />
              <span>Process &amp; Thread Slices ({session.application.packageName} · Nested Call Stacks)</span>
            </button>
            {!collapsedGroups.threads &&
              threadTrackNames.map((tName) => {
                const slices = trace.threadSlices.filter(
                  (s) => s.trackName === tName && s.startUs + s.durUs >= viewStartUs && s.startUs <= viewEndUs
                );
                const maxDepth = Math.max(0, ...slices.map((s) => s.depth));
                const rowHeightPx = (maxDepth + 1) * 22 + 8;
                return (
                  <div
                    key={tName}
                    className="grid grid-cols-12 border-t border-slate-100 items-stretch"
                    style={{ minHeight: `${rowHeightPx}px` }}
                  >
                    <div className="col-span-3 px-3 py-1.5 font-mono text-[11px] text-slate-700 border-r border-slate-200 truncate">
                      {tName}
                    </div>
                    <div className="col-span-9 relative overflow-hidden">
                      {slices.map((sl) => {
                        const left = Math.max(0, pctFromUs(sl.startUs));
                        const right = Math.min(100, pctFromUs(sl.startUs + sl.durUs));
                        const width = Math.max(0.8, right - left);
                        return (
                          <button
                            key={sl.id}
                            type="button"
                            data-trace-block="true"
                            onClick={() => {
                              setSelectedEntity({ kind: 'slice', item: sl });
                              setInspectorTab('selection');
                            }}
                            style={{
                              left: `${left}%`,
                              width: `${width}%`,
                              top: `${sl.depth * 22 + 4}px`,
                              height: '19px',
                            }}
                            className={`absolute rounded-[2px] px-1.5 text-[10px] font-mono truncate border border-white/50 text-left ${sliceColor(sl.category)}`}
                          >
                            {sl.name} ({(sl.durUs / 1000).toFixed(1)}ms)
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
          </div>

          {/* Group 4: Binder / XPC IPC */}
          <div>
            <button
              type="button"
              onClick={() => toggleGroup('ipc')}
              className="w-full flex items-center gap-2 bg-slate-50/70 px-3 py-1.5 text-left text-xs font-semibold text-slate-800 hover:bg-slate-100"
            >
              {collapsedGroups.ipc ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              <Zap className="h-3.5 w-3.5 text-amber-600" />
              <span>IPC Transactions ({session.device.osName === 'iOS' ? 'XPC / Mach Ports' : 'Android Binder'})</span>
            </button>
            {!collapsedGroups.ipc && (
              <div className="grid grid-cols-12 border-t border-slate-100 items-center h-8">
                <div className="col-span-3 px-3 font-mono text-[11px] text-slate-600 border-r border-slate-200 truncate">
                  Sync / Async IPC
                </div>
                <div className="col-span-9 relative h-full overflow-hidden">
                  {trace.ipcTransactions
                    .filter((i) => i.startUs + i.durUs >= viewStartUs && i.startUs <= viewEndUs)
                    .map((ipc) => {
                      const left = Math.max(0, pctFromUs(ipc.startUs));
                      const right = Math.min(100, pctFromUs(ipc.startUs + ipc.durUs));
                      const width = Math.max(1, right - left);
                      return (
                        <button
                          key={ipc.id}
                          type="button"
                          data-trace-block="true"
                          onClick={() => {
                            setSelectedEntity({ kind: 'ipc', item: ipc });
                            setInspectorTab('selection');
                          }}
                          style={{ left: `${left}%`, width: `${width}%` }}
                          className={`absolute top-1.5 bottom-1.5 rounded-[2px] px-1 text-[10px] font-mono truncate border border-white/40 ${
                            ipc.sync ? 'bg-red-600 text-white' : 'bg-slate-600 text-white'
                          }`}
                        >
                          {ipc.method}
                        </button>
                      );
                    })}
                </div>
              </div>
            )}
          </div>

          {/* Group 5: Hardware / Memory / Frequency Counters */}
          <div>
            <button
              type="button"
              onClick={() => toggleGroup('counters')}
              className="w-full flex items-center gap-2 bg-slate-50/70 px-3 py-1.5 text-left text-xs font-semibold text-slate-800 hover:bg-slate-100"
            >
              {collapsedGroups.counters ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              <Terminal className="h-3.5 w-3.5 text-emerald-600" />
              <span>Counter Tracks (CPU Freq, RSS / PhysFootprint, Power / ProMotion)</span>
            </button>
            {!collapsedGroups.counters &&
              trace.counters.map((cnt) => {
                const maxVal = Math.max(1, ...cnt.points.map((p) => p.value));
                return (
                  <div key={cnt.name} className="grid grid-cols-12 border-t border-slate-100 items-center h-9">
                    <div className="col-span-3 px-3 font-mono text-[11px] text-slate-600 border-r border-slate-200 truncate">
                      {cnt.name} ({cnt.unit})
                    </div>
                    <div className="col-span-9 h-full px-1 py-1">
                      <svg viewBox="0 0 600 28" preserveAspectRatio="none" className="w-full h-full">
                        <polyline
                          fill="none"
                          stroke="#0D9488"
                          strokeWidth="1.8"
                          points={cnt.points
                            .filter((pt) => pt.offsetUs >= viewStartUs && pt.offsetUs <= viewEndUs)
                            .map((pt) => {
                              const x = (pctFromUs(pt.offsetUs) / 100) * 600;
                              const y = 26 - (pt.value / maxVal) * 22;
                              return `${x.toFixed(1)},${y.toFixed(1)}`;
                            })
                            .join(' ')}
                        />
                      </svg>
                    </div>
                  </div>
                );
              })}
          </div>
        </div>
      </div>

      {/* Bottom Perfetto Details & TraceSQL Panel */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2">
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                { id: 'selection', label: 'Current Selection' },
                { id: 'frames_ipc', label: 'FrameTimeline & Binder/XPC' },
                { id: 'sql', label: 'Query (TraceSQL)' },
                { id: 'probes', label: 'OS Probes & Config' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setInspectorTab(tab.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  inspectorTab === tab.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {areaSelectionUs && (
            <span className="text-xs font-mono text-blue-700">
              Selected Window: {(areaSelectionUs[0] / 1000).toFixed(1)}ms – {(areaSelectionUs[1] / 1000).toFixed(1)}ms ({areaSlices.length} slices)
            </span>
          )}
        </div>

        <div className="p-4 text-xs">
          {inspectorTab === 'selection' && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              <div className="lg:col-span-6 space-y-2">
                <div className="font-semibold text-slate-900">Selected Trace Event Inspector</div>
                {!selectedEntity ? (
                  <p className="text-slate-500">Click any CPU sched block, userspace slice, VSync frame, or IPC span above.</p>
                ) : selectedEntity.kind === 'slice' ? (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1.5 font-mono">
                    <div className="font-bold text-slate-900">{selectedEntity.item.name}</div>
                    <div className="text-slate-600">
                      Track: {selectedEntity.item.trackName} · Category: {selectedEntity.item.category}
                    </div>
                    <div className="text-slate-700">
                      Start: {(selectedEntity.item.startUs / 1000).toFixed(2)} ms · Wall Dur: <strong>{(selectedEntity.item.durUs / 1000).toFixed(2)} ms</strong> · CPU Time: <strong>{(selectedEntity.item.cpuTimeUs / 1000).toFixed(2)} ms</strong>
                    </div>
                    <div className="pt-1 border-t border-slate-200 text-slate-600">
                      Args: {JSON.stringify(selectedEntity.item.args)}
                    </div>
                  </div>
                ) : selectedEntity.kind === 'sched' ? (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1 font-mono">
                    <div className="font-bold text-slate-900">CPU {selectedEntity.item.cpu} · {selectedEntity.item.threadName} (TID {selectedEntity.item.tid})</div>
                    <div className="text-slate-700">
                      Process: {selectedEntity.item.processName} · State: {selectedEntity.item.state} · Priority: {selectedEntity.item.priority}
                    </div>
                    <div className="text-slate-700">
                      Start: {(selectedEntity.item.startUs / 1000).toFixed(2)} ms · Duration: <strong>{(selectedEntity.item.durUs / 1000).toFixed(2)} ms</strong>
                    </div>
                  </div>
                ) : selectedEntity.kind === 'frame' ? (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1 font-mono">
                    <div className="font-bold text-slate-900">Frame Token #{selectedEntity.item.token} ({selectedEntity.item.presentType})</div>
                    <div className="text-slate-700">Layer: {selectedEntity.item.layerName} · Jank: {selectedEntity.item.jankType}</div>
                    <div className="text-slate-700">
                      Expected: {(selectedEntity.item.expectedEndUs / 1000).toFixed(2)} ms · Actual: {(selectedEntity.item.actualEndUs / 1000).toFixed(2)} ms
                    </div>
                  </div>
                ) : (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1 font-mono">
                    <div className="font-bold text-slate-900">{selectedEntity.item.protocol}: {selectedEntity.item.method}</div>
                    <div className="text-slate-700">
                      {selectedEntity.item.callerThread} → {selectedEntity.item.targetService} ({selectedEntity.item.sync ? 'SYNC BLOCKING' : 'ASYNC'})
                    </div>
                    <div className="text-slate-700">
                      Duration: {(selectedEntity.item.durUs / 1000).toFixed(2)} ms · Payload: {selectedEntity.item.payloadBytes} bytes
                    </div>
                  </div>
                )}
              </div>

              <div className="lg:col-span-6 space-y-2">
                <div className="font-semibold text-slate-900">
                  {areaSelectionUs ? 'Slices Inside Dragged Range' : 'Top Heavy Slices in Trace Window'}
                </div>
                <div className="max-h-40 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100 font-mono">
                  {(areaSelectionUs ? areaSlices : [...trace.threadSlices].sort((a, b) => b.durUs - a.durUs).slice(0, 6)).map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setSelectedEntity({ kind: 'slice', item: s })}
                      className="w-full px-3 py-1.5 flex items-center justify-between text-left hover:bg-slate-50"
                    >
                      <span className="truncate text-slate-800">{s.name}</span>
                      <span className="text-slate-600 shrink-0 ml-2">{(s.durUs / 1000).toFixed(1)} ms</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {inspectorTab === 'frames_ipc' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <div>
                <h3 className="font-semibold text-slate-900 mb-2">Expected vs Actual FrameTimeline</h3>
                <div className="max-h-56 overflow-y-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                      <tr>
                        <th className="py-1.5 px-2.5">Token</th>
                        <th className="py-1.5 px-2.5">Present</th>
                        <th className="py-1.5 px-2.5">Jank Type</th>
                        <th className="py-1.5 px-2.5 text-right">Overrun</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-mono">
                      {trace.frameTimeline.map((f) => {
                        const overrun = Math.max(0, (f.actualEndUs - f.expectedEndUs) / 1000);
                        return (
                          <tr key={f.token} className="hover:bg-slate-50">
                            <td className="py-1.5 px-2.5">#{f.token}</td>
                            <td className={`py-1.5 px-2.5 font-semibold ${f.presentType === 'OnTime' ? 'text-emerald-700' : f.presentType === 'Late' ? 'text-amber-700' : 'text-red-600'}`}>
                              {f.presentType}
                            </td>
                            <td className="py-1.5 px-2.5 text-slate-700">{f.jankType}</td>
                            <td className="py-1.5 px-2.5 text-right text-slate-800">{overrun.toFixed(1)} ms</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              <div>
                <h3 className="font-semibold text-slate-900 mb-2">Binder / Mach XPC Transactions</h3>
                <div className="border border-slate-200 rounded-lg">
                  <table className="w-full text-left">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                      <tr>
                        <th className="py-1.5 px-2.5">Method</th>
                        <th className="py-1.5 px-2.5">Target Service</th>
                        <th className="py-1.5 px-2.5">Mode</th>
                        <th className="py-1.5 px-2.5 text-right">Duration</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-mono">
                      {trace.ipcTransactions.map((i) => (
                        <tr key={i.id} className="hover:bg-slate-50">
                          <td className="py-1.5 px-2.5 text-slate-900">{i.method}</td>
                          <td className="py-1.5 px-2.5 text-slate-600">{i.targetService}</td>
                          <td className={`py-1.5 px-2.5 font-semibold ${i.sync ? 'text-red-600' : 'text-slate-600'}`}>
                            {i.sync ? 'SYNC' : 'ASYNC'}
                          </td>
                          <td className="py-1.5 px-2.5 text-right">{(i.durUs / 1000).toFixed(1)} ms</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {inspectorTab === 'sql' && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                {PERFETTO_SQL_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => {
                      setSqlInput(p.sql);
                      handleRunSql(p.sql);
                    }}
                    className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor="perfetto-sql-input" className="sr-only">Perfetto SQL query</label>
                <input
                  id="perfetto-sql-input"
                  type="text"
                  value={sqlInput}
                  onChange={(e) => setSqlInput(e.target.value)}
                  className="flex-1 min-w-[280px] rounded-lg border border-slate-300 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => handleRunSql(sqlInput)}
                  className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
                >
                  Execute TraceSQL
                </button>
                <span className="font-mono text-[11px] text-slate-500">
                  {sqlResult.rows.length} rows in {sqlResult.executionMs} ms
                </span>
              </div>

              {sqlResult.error ? (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 font-mono">
                  {sqlResult.error}
                </div>
              ) : (
                <div className="max-h-56 overflow-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left font-mono text-[11px]">
                    <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        {sqlResult.columns.map((c) => (
                          <th key={c} className="py-1.5 px-2.5 font-semibold whitespace-nowrap">
                            {c}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {sqlResult.rows.map((r, idx) => (
                        <tr key={idx} className="hover:bg-slate-50">
                          {sqlResult.columns.map((c) => (
                            <td key={c} className="py-1.5 px-2.5 whitespace-nowrap text-slate-800">
                              {String(r[c])}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {inspectorTab === 'probes' && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <div className="font-semibold text-slate-900">Active {session.device.osName} Probes</div>
                <ul className="list-disc pl-4 space-y-1 font-mono text-slate-700">
                  {trace.probesEnabled.map((pr) => (
                    <li key={pr}>{pr}</li>
                  ))}
                </ul>
              </div>
              <div className="space-y-1.5">
                <div className="font-semibold text-slate-900">Available TraceSQL Tables</div>
                <p className="font-mono text-slate-600 leading-relaxed">
                  <code>slice</code> · <code>sched</code> · <code>frame_timeline</code> · <code>ipc</code> · <code>counter</code>
                </p>
                <p className="text-slate-500">
                  Supports Android Perfetto daemon probes (`ftrace`, `atrace`, `heapprofd`, `SurfaceFlinger`, `binder_driver`) and iOS Instruments (`os_signpost`, `MetricKit`, `CAMetalLayer`).
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function TraceSummaries({ session }: { session: SessionData }) {
  const summaries = session.perfettoSummaries ?? [];
  if (summaries.length === 0) return null;
  return (
    <div className="space-y-3">
      {summaries.map((summary) => (
        <div key={summary.file} className="rounded-xl border border-slate-200 bg-white p-4 text-xs">
          <h2 className="text-sm font-semibold text-slate-900">Trace facts from {summary.file}</h2>
          <p className="mt-1 text-slate-500">{summary.note}</p>
          {summary.analyzed && (
            <div className="mt-3 grid gap-3 md:grid-cols-3">
              <div>
                <div className="font-semibold text-slate-800">FrameTimeline</div>
                <p className="mt-1 text-slate-600">
                  {summary.frameCount == null ? 'No FrameTimeline rows for this package.' : `${summary.frameCount} frames for ${summary.packageName}.`}
                </p>
                <ul className="mt-1 space-y-0.5 text-slate-700">
                  {summary.jank.map((row) => (
                    <li key={row.jankType}>{row.jankType}: {row.frames}</li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="font-semibold text-slate-800">Thread wait</div>
                {summary.threadWait ? (
                  <ul className="mt-1 space-y-0.5 text-slate-700">
                    <li>Running: {summary.threadWait.runningMs == null ? 'N/A' : `${summary.threadWait.runningMs.toFixed(1)} ms`}</li>
                    <li>Runnable, not running: {summary.threadWait.runnableMs == null ? 'N/A' : `${summary.threadWait.runnableMs.toFixed(1)} ms`}</li>
                    <li>Sleeping: {summary.threadWait.sleepingMs == null ? 'N/A' : `${summary.threadWait.sleepingMs.toFixed(1)} ms`}</li>
                    <li>Uninterruptible sleep: {summary.threadWait.uninterruptibleMs == null ? 'N/A' : `${summary.threadWait.uninterruptibleMs.toFixed(1)} ms`}</li>
                  </ul>
                ) : (
                  <p className="mt-1 text-slate-600">Thread states were not in this trace.</p>
                )}
              </div>
              <div>
                <div className="font-semibold text-slate-800">Binder</div>
                <p className="mt-1 text-slate-600">
                  {summary.binderCount == null
                    ? 'Binder slices were not read.'
                    : `${summary.binderCount} binder slices, ${summary.binderMs == null ? 'N/A' : `${summary.binderMs.toFixed(1)} ms`}.`}
                </p>
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function ProfileCapture({
  session,
  onCaptureProfile,
}: {
  session: SessionData;
  onCaptureProfile?: PerfettoProfilerViewProps['onCaptureProfile'];
}) {
  const [durationSec, setDurationSec] = useState<3 | 10 | 20>(10);
  const [notice, setNotice] = useState<string | null>(null);
  if (session.collectionSource !== 'adb' || !onCaptureProfile) return null;
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs">
      <h2 className="text-sm font-semibold text-slate-900">Heap and CPU profiles</h2>
      <p className="mt-1 text-slate-500">
        These are separate Perfetto captures. A heap profile needs heapprofd, and a CPU profile needs linux.perf. On a production phone the app must be debuggable or profileable. The file opens in the Perfetto UI. MPIDP does not redraw the allocation or call stacks.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <select
          aria-label="Profile duration"
          value={durationSec}
          onChange={(event) => setDurationSec(Number(event.target.value) as 3 | 10 | 20)}
          className="rounded-lg border border-slate-200 bg-white px-2 py-1.5"
        >
          <option value={3}>3s</option>
          <option value={10}>10s</option>
          <option value={20}>20s</option>
        </select>
        <button
          type="button"
          className="rounded-lg border border-slate-200 px-3 py-1.5 font-semibold text-slate-800"
          onClick={() => void onCaptureProfile('heap', durationSec).then((result) => setNotice(result.message))}
        >
          Capture heap profile
        </button>
        <button
          type="button"
          className="rounded-lg border border-slate-200 px-3 py-1.5 font-semibold text-slate-800"
          onClick={() => void onCaptureProfile('cpu', durationSec).then((result) => setNotice(result.message))}
        >
          Capture CPU profile
        </button>
      </div>
      {notice && <p className="mt-2 text-slate-700">{notice}</p>}
    </div>
  );
}

function CapturedTraceFiles({ session }: { session: SessionData }) {
  const files = (session.attachments ?? []).filter(
    (item) => item.kind === 'perfetto' || item.kind === 'stackshot' || item.kind === 'heap-profile' || item.kind === 'cpu-profile'
  );
  if (files.length === 0) return null;
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <h2 className="text-sm font-semibold text-slate-900">Captured Perfetto files</h2>
      <p className="mt-1 text-xs text-slate-500">
        A .pftrace opens in the Perfetto UI. A stackshot JSON is the sampled call stacks pymobiledevice3 returned from the iPhone. MPIDP does not turn either file into a flame graph.
      </p>
      <ul className="mt-3 space-y-1 text-xs">
        {files.map((file) => (
          <li key={file.id}>
            <a
              className="font-mono text-blue-700 underline"
              href={`/api/sessions/${encodeURIComponent(session.sessionId)}/attachments/${encodeURIComponent(file.file)}`}
            >
              {file.file}
            </a>
            <span className="ml-2 font-mono text-slate-500">{file.bytes} bytes · {file.capturedAt}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function PerfettoProfilerView({ session, onUpdatePerfettoTrace, onCaptureProfile }: PerfettoProfilerViewProps) {
  if (!session.perfettoTrace) {
    return (
      <div className="space-y-4">
        <div className="border-b border-slate-200 pb-4">
          <h1 className="text-xl font-bold tracking-tight text-slate-900">Perfetto &amp; OS System Trace Profiler</h1>
          <p className="mt-1 text-xs text-slate-500">
            This page does not draw an illustrated trace. Capture a Perfetto file from Live Monitor on a connected Android session. The file is listed here and opens in the Perfetto UI. When trace processor is installed, FrameTimeline jank types, thread wait, and binder totals from that file are listed below.
          </p>
        </div>
        <ProfileCapture session={session} onCaptureProfile={onCaptureProfile} />
        <TraceSummaries session={session} />
        <CapturedTraceFiles session={session} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <ProfileCapture session={session} onCaptureProfile={onCaptureProfile} />
      <TraceSummaries session={session} />
      <CapturedTraceFiles session={session} />
      <PerfettoTraceCanvas
        key={session.perfettoTrace.traceId}
        session={session}
        trace={session.perfettoTrace}
        onUpdatePerfettoTrace={onUpdatePerfettoTrace}
      />
    </div>
  );
}
