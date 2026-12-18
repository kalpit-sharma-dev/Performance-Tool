import React, { useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Flame,
  Info,
  Pause,
  Play,
  RotateCcw,
  Square,
  Trash2,
  WifiOff,
  Zap,
  AlertOctagon,
  HardDriveUpload,
  Plus,
  Camera,
  FileCode,
  ShieldAlert,
} from 'lucide-react';
import { formatOffsetTime } from '../lib/analytics';
import type { DeviceInfo, MetricPoint, MetricSeriesKey, SamplingMode, SessionData } from '../lib/types';
import { DeviceConnectPanel } from './DeviceConnectPanel';

interface LiveProfilerViewProps {
  session: SessionData;
  devices: DeviceInfo[];
  deviceNotes: string[];
  streamNotice: string | null;
  disableScreenshots: boolean;
  isStreaming: boolean;
  samplingMode: SamplingMode;
  onStartStream: () => void;
  onPauseStream: () => void;
  onStopAndSave: () => void;
  onClearSession: () => void;
  onInjectWorkload: (kind: 'launch' | 'leak' | 'slow_api' | 'ui_freeze' | 'thermal' | 'offline') => void;
  onAddBookmark: (label: string, note: string) => void;
  onChangeSampling: (mode: 'low' | 'standard' | 'deep') => void;
  onCreateSession: (payload: {
    name: string;
    deviceId: string;
    appName: string;
    packageName: string;
    version: string;
    categories: string[];
    authorizedConsent: boolean;
  }) => Promise<boolean>;
  onCaptureArtifact: (kind: 'screenshot' | 'system_trace') => Promise<{ ok: boolean; message: string }>;
  onSessionReady: (session: SessionData) => void;
}

interface SeriesMeta {
  key: MetricSeriesKey;
  label: string;
  unit: string;
  group: 'Marks' | 'CPU' | 'Memory' | 'Render' | 'Network' | 'Energy';
  color: string;
  maxScale: number;
  info: string;
}

const SERIES_CONFIG: SeriesMeta[] = [
  { key: 'marks', label: 'Marks', unit: '', group: 'Marks', color: '#7C3AED', maxScale: 1, info: 'Journey checkpoints and developer bookmarks' },
  { key: 'appCpuPercent', label: 'App CPU', unit: '%', group: 'CPU', color: '#2563EB', maxScale: 350, info: 'Monitored application process CPU % across cores' },
  { key: 'deviceCpuPercent', label: 'Device CPU', unit: '%', group: 'CPU', color: '#0284C7', maxScale: 700, info: 'Total system CPU utilization (restricted on iOS)' },
  { key: 'threads', label: 'Threads', unit: '', group: 'CPU', color: '#3B82F6', maxScale: 300, info: 'Active thread count inside app process' },
  { key: 'appMemoryMb', label: 'App Memory MB', unit: 'MB', group: 'Memory', color: '#B45309', maxScale: 1200, info: 'App Proportional Set Size (PSS) in MB' },
  { key: 'deviceMemoryMb', label: 'Device Memory MB', unit: 'MB', group: 'Memory', color: '#D97706', maxScale: 7000, info: 'Total device RAM used in MB' },
  { key: 'dalvikMemoryMb', label: 'App Memory Dalvik MB', unit: 'MB', group: 'Memory', color: '#92400E', maxScale: 800, info: 'Managed JVM/ART Dalvik heap (Android only)' },
  { key: 'nativeMemoryMb', label: 'App Memory Native MB', unit: 'MB', group: 'Memory', color: '#78350F', maxScale: 800, info: 'Native C/C++ & graphics allocation heap' },
  { key: 'fps', label: 'FPS', unit: 'FPS', group: 'Render', color: '#7C3AED', maxScale: 65, info: 'UI frames rendered per second (target 60 FPS)' },
  { key: 'renderJanks', label: 'Render Janks', unit: 'Janks', group: 'Render', color: '#9333EA', maxScale: 140, info: 'Missed VSync frames causing visible stutter' },
  { key: 'layoutMeasureMs', label: 'Layout Measure Time ms', unit: 'ms', group: 'Render', color: '#A855F7', maxScale: 200, info: 'View hierarchy measure & layout pass duration' },
  { key: 'drawTimeMs', label: 'Draw Time ms', unit: 'ms', group: 'Render', color: '#6D28D9', maxScale: 200, info: 'Canvas display-list recording duration' },
  { key: 'inputEventsMs', label: 'Input Events ms', unit: 'ms', group: 'Render', color: '#C084FC', maxScale: 200, info: 'Touch/input dispatch latency' },
  { key: 'animationsMs', label: 'Animations ms', unit: 'ms', group: 'Render', color: '#5B21B6', maxScale: 200, info: 'Animation frame evaluation duration' },
  { key: 'networkUploadKb', label: 'Network Upload KB', unit: 'KB', group: 'Network', color: '#DC2626', maxScale: 600, info: 'App outbound network payload in KB/s' },
  { key: 'networkDownloadKb', label: 'Network Download KB', unit: 'KB', group: 'Network', color: '#EF4444', maxScale: 600, info: 'App inbound network payload in KB/s' },
  { key: 'energyScore', label: 'Energy Score', unit: 'pts', group: 'Energy', color: '#16A34A', maxScale: 900, info: 'Composite battery impact score (estimated from CPU, radio, GPU)' },
];

const GROUPS: Array<{ name: SeriesMeta['group']; color: string }> = [
  { name: 'Marks', color: '#7C3AED' },
  { name: 'CPU', color: '#2563EB' },
  { name: 'Memory', color: '#B45309' },
  { name: 'Render', color: '#7C3AED' },
  { name: 'Network', color: '#DC2626' },
  { name: 'Energy', color: '#16A34A' },
];

const AVAILABLE_CATEGORIES = ['CPU', 'Memory', 'Render', 'Network', 'Energy', 'SDK', 'Database', 'Hardware', 'Traces'];

export function LiveProfilerView({
  session,
  devices,
  deviceNotes,
  streamNotice,
  disableScreenshots,
  isStreaming,
  samplingMode,
  onStartStream,
  onPauseStream,
  onStopAndSave,
  onClearSession,
  onInjectWorkload,
  onAddBookmark,
  onChangeSampling,
  onCreateSession,
  onCaptureArtifact,
  onSessionReady,
}: LiveProfilerViewProps) {
  const [enabledSeries, setEnabledSeries] = useState<Record<MetricSeriesKey, boolean>>({
    marks: true,
    appCpuPercent: true,
    deviceCpuPercent: true,
    threads: true,
    appMemoryMb: true,
    deviceMemoryMb: false,
    dalvikMemoryMb: false,
    nativeMemoryMb: false,
    fps: true,
    renderJanks: true,
    layoutMeasureMs: true,
    drawTimeMs: false,
    inputEventsMs: false,
    animationsMs: true,
    networkUploadKb: true,
    networkDownloadKb: true,
    energyScore: true,
  });

  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [zoomRange, setZoomRange] = useState<[number, number] | null>(null);
  const [dragStartIdx, setDragStartIdx] = useState<number | null>(null);
  const [dragCurrIdx, setDragCurrIdx] = useState<number | null>(null);
  const [highQualityChart, setHighQualityChart] = useState(true);
  const [bookmarkLabel, setBookmarkLabel] = useState('');
  const [bookmarkNote, setBookmarkNote] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [infoTip, setInfoTip] = useState<string | null>(null);
  const [artifactNotice, setArtifactNotice] = useState<{ ok: boolean; message: string } | null>(null);

  // New Session modal / drawer state
  const connectedDevices = devices.filter((device) => device.connected);
  const [showNewSession, setShowNewSession] = useState(false);
  const [newName, setNewName] = useState('Pre-Release Regression Trace');
  const [newDeviceId, setNewDeviceId] = useState(connectedDevices[0]?.deviceId ?? '');
  const [newAppName, setNewAppName] = useState('FinBank Mobile');
  const [newPkg, setNewPkg] = useState('com.finbank.mobile');
  const [newVersion, setNewVersion] = useState('5.2.1');
  const [newCategories, setNewCategories] = useState<string[]>(AVAILABLE_CATEGORIES);
  const [consentChecked, setConsentChecked] = useState(false);

  const svgRef = useRef<SVGSVGElement | null>(null);

  const visiblePoints = useMemo(() => {
    if (!zoomRange) return session.metrics;
    const [s, e] = zoomRange;
    return session.metrics.slice(s, e + 1);
  }, [session.metrics, zoomRange]);

  const chartWidth = 860;
  const chartHeight = 420;
  const padLeft = 52;
  const padRight = 24;
  const padTop = 26;
  const padBottom = 34;
  const plotW = chartWidth - padLeft - padRight;
  const plotH = chartHeight - padTop - padBottom;

  const getMetricValue = (p: MetricPoint, key: MetricSeriesKey): number | null => {
    if (key === 'marks') return null;
    return p[key] as number | null;
  };

  const toggleGroup = (groupName: SeriesMeta['group']) => {
    const keys = SERIES_CONFIG.filter((s) => s.group === groupName).map((s) => s.key);
    const anyOn = keys.some((k) => enabledSeries[k]);
    setEnabledSeries((prev) => {
      const next = { ...prev };
      for (const k of keys) next[k] = !anyOn;
      return next;
    });
  };

  const toggleSingle = (key: MetricSeriesKey) => {
    setEnabledSeries((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const indexFromClientX = (clientX: number): number => {
    if (!svgRef.current || visiblePoints.length === 0) return 0;
    const rect = svgRef.current.getBoundingClientRect();
    const relX = ((clientX - rect.left) / rect.width) * chartWidth - padLeft;
    const ratio = Math.max(0, Math.min(1, relX / plotW));
    return Math.round(ratio * (visiblePoints.length - 1));
  };

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (visiblePoints.length === 0) return;
    const idx = indexFromClientX(e.clientX);
    setHoverIdx(idx);
    if (dragStartIdx !== null) {
      setDragCurrIdx(idx);
    }
  };

  const handleMouseDown = (e: React.MouseEvent<SVGSVGElement>) => {
    if (visiblePoints.length < 3) return;
    const idx = indexFromClientX(e.clientX);
    setDragStartIdx(idx);
    setDragCurrIdx(idx);
  };

  const handleMouseUp = () => {
    if (dragStartIdx !== null && dragCurrIdx !== null && Math.abs(dragCurrIdx - dragStartIdx) >= 3) {
      const baseStart = zoomRange ? zoomRange[0] : 0;
      const s = baseStart + Math.min(dragStartIdx, dragCurrIdx);
      const e = baseStart + Math.max(dragStartIdx, dragCurrIdx);
      setZoomRange([s, e]);
    }
    setDragStartIdx(null);
    setDragCurrIdx(null);
  };

  const activePoint = hoverIdx !== null ? visiblePoints[hoverIdx] : visiblePoints[visiblePoints.length - 1];

  const handleBookmarkSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!bookmarkLabel.trim()) return;
    onAddBookmark(bookmarkLabel.trim(), bookmarkNote.trim() || 'Developer timeline annotation');
    setBookmarkLabel('');
    setBookmarkNote('');
  };

  const visibleMarks = useMemo(() => {
    if (visiblePoints.length === 0) return [];
    const minOff = visiblePoints[0].offsetMs;
    const maxOff = visiblePoints[visiblePoints.length - 1].offsetMs;
    return session.marks.filter((m) => m.offsetMs >= minOff && m.offsetMs <= maxOff);
  }, [session.marks, visiblePoints]);

  return (
    <div className="space-y-4">
      <DeviceConnectPanel samplingMode={samplingMode} onSessionReady={onSessionReady} />
      {streamNotice && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-950">{streamNotice}</div>
      )}
      {deviceNotes.length > 0 && connectedDevices.length === 0 && (
        <p className="text-xs text-slate-500">{deviceNotes[0]}</p>
      )}
      {session.collector && (
        <p className="text-xs font-mono text-slate-500">
          Source {session.collectionSource} · {session.collector.packageName}
          {session.collector.serial ? ` · ${session.collector.serial}` : ''} · last sample {session.collector.lastSampleDurationMs ?? '—'} ms. {session.collector.overheadNote}
        </p>
      )}
      {/* Top Session Control Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          {!isStreaming ? (
            <button
              type="button"
              onClick={onStartStream}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0"
            >
              <Play className="h-3.5 w-3.5" />
              {session.metrics.length > 0 && session.status === 'paused' ? 'Resume Live' : 'Start Live Capture'}
            </button>
          ) : (
            <button
              type="button"
              onClick={onPauseStream}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-700 transition-colors whitespace-nowrap shrink-0"
            >
              <Pause className="h-3.5 w-3.5" />
              Pause
            </button>
          )}

          <button
            type="button"
            onClick={onStopAndSave}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Square className="h-3.5 w-3.5 text-slate-600" />
            Stop &amp; Save Session
          </button>

          {!confirmClear ? (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear
            </button>
          ) : (
            <div className="flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs">
              <span className="text-red-700 font-medium">Clear buffer?</span>
              <button
                type="button"
                onClick={() => {
                  onClearSession();
                  setZoomRange(null);
                  setConfirmClear(false);
                }}
                className="font-semibold text-red-700 underline"
              >
                Confirm
              </button>
              <button type="button" onClick={() => setConfirmClear(false)} className="text-slate-600 ml-1">
                Cancel
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={() => setShowNewSession((s) => !s)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5 text-blue-600" />
            New Session
          </button>

          <button
            type="button"
            onClick={() => {
              void onCaptureArtifact('screenshot').then(setArtifactNotice);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Camera className="h-3.5 w-3.5 text-slate-600" />
            {disableScreenshots ? 'Screenshot (Blocked)' : 'Capture Screenshot'}
          </button>

          <button
            type="button"
            onClick={() => {
              void onCaptureArtifact('system_trace').then(setArtifactNotice);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <FileCode className="h-3.5 w-3.5 text-violet-600" />
            System Trace ({session.device.osName === 'iOS' ? 'Signpost' : 'Perfetto'})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
            {(['low', 'standard', 'deep'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => onChangeSampling(m)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-colors whitespace-nowrap shrink-0 ${
                  session.samplingMode === m ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {m === 'low' ? 'Low (2s)' : m === 'standard' ? 'Standard (1s)' : 'Deep (250ms)'}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setHighQualityChart((q) => !q)}
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            {highQualityChart ? 'Boost Chart Quality: On' : 'Boost Chart Quality: Off'}
          </button>

          {zoomRange && (
            <button
              type="button"
              onClick={() => setZoomRange(null)}
              className="inline-flex items-center gap-1 rounded-lg bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Zoom
            </button>
          )}
        </div>
      </div>

      {artifactNotice && (
        <div
          className={`flex items-center justify-between gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium ${
            artifactNotice.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-amber-200 bg-amber-50 text-amber-900'
          }`}
        >
          <span className="flex items-center gap-2">
            {!artifactNotice.ok && <ShieldAlert className="h-4 w-4 shrink-0 text-amber-700" />}
            {artifactNotice.message}
          </span>
          <button type="button" onClick={() => setArtifactNotice(null)} className="text-[11px] underline shrink-0">
            Dismiss
          </button>
        </div>
      )}

      {showNewSession && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!consentChecked) return;
            const started = await onCreateSession({
              name: newName.trim() || 'Authorized Profiling Session',
              deviceId: newDeviceId,
              appName: newAppName.trim() || 'FinBank Mobile',
              packageName: newPkg.trim() || 'com.finbank.mobile',
              version: newVersion.trim() || '5.2.1',
              categories: newCategories,
              authorizedConsent: consentChecked,
            });
            if (!started) return;
            setShowNewSession(false);
            setConsentChecked(false);
            setZoomRange(null);
          }}
          className="rounded-xl border border-blue-200 bg-white p-4 space-y-3"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Create Authorized Monitoring Session</h2>
              <p className="text-xs text-slate-500">Select connected device, target build, metric categories, and confirm testing authorization</p>
            </div>
            <button type="button" onClick={() => setShowNewSession(false)} className="text-xs text-slate-500 hover:text-slate-800">
              Cancel
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4 text-xs">
            <div>
              <label htmlFor="ns-name" className="block text-slate-600 mb-1">Session Name</label>
              <input id="ns-name" type="text" value={newName} onChange={(e) => setNewName(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5" />
            </div>
            <div>
              <label htmlFor="ns-device" className="block text-slate-600 mb-1">Target Device</label>
              <select id="ns-device" value={newDeviceId} onChange={(e) => setNewDeviceId(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5">
                {connectedDevices.length === 0 ? (
                  <option value="">No device connected</option>
                ) : (
                  connectedDevices.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.manufacturer} {d.model} ({d.osName} {d.osVersion})
                    </option>
                  ))
                )}
              </select>
            </div>
            <div>
              <label htmlFor="ns-pkg" className="block text-slate-600 mb-1">App Package</label>
              <input id="ns-pkg" type="text" value={newPkg} onChange={(e) => setNewPkg(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono" />
            </div>
            <div>
              <label htmlFor="ns-ver" className="block text-slate-600 mb-1">App Version</label>
              <input id="ns-ver" type="text" value={newVersion} onChange={(e) => setNewVersion(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono" />
            </div>
          </div>

          <div className="text-xs">
            <div className="text-slate-600 mb-1.5 font-medium">Enabled Telemetry Categories</div>
            <div className="flex flex-wrap gap-3">
              {AVAILABLE_CATEGORIES.map((cat) => {
                const checked = newCategories.includes(cat);
                return (
                  <label key={cat} className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setNewCategories((prev) =>
                          prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
                        )
                      }
                      className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                    />
                    <span>{cat}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 text-xs">
            <label className="inline-flex items-center gap-2 cursor-pointer font-medium text-slate-800">
              <input
                type="checkbox"
                checked={consentChecked}
                onChange={(e) => setConsentChecked(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-blue-600"
              />
              <span>Explicit device-owner consent &amp; authorized diagnostics scope confirmed (no silent monitoring)</span>
            </label>
            <button
              type="submit"
              disabled={!consentChecked}
              className={`rounded-lg px-4 py-2 text-xs font-semibold text-white whitespace-nowrap ${
                consentChecked ? 'bg-blue-600 hover:bg-blue-700' : 'bg-slate-300 cursor-not-allowed'
              }`}
            >
              Initialize Session
            </button>
          </div>
        </form>
      )}

      {/* Main Chart + Metric Tree Selector Grid */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12 items-start">
        {/* Left/Center Synchronized Multi-Axis Chart */}
        <div className="xl:col-span-9 space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
              <div className="flex items-center gap-3">
                <span className="font-semibold text-slate-800">Synchronized Telemetry Timeline</span>
                <span>Click and drag across chart to filter time range</span>
              </div>
              <div className="flex items-center gap-3 font-mono tabular-nums">
                {isStreaming && (
                  <span className="inline-flex items-center gap-1.5 text-emerald-700 font-semibold">
                    <span className="h-2 w-2 rounded-full bg-emerald-500" />
                    {session.collectionSource === 'ios'
                      ? 'Battery watch (CPU, memory, and FPS are not collected on iPhone)'
                      : `Streaming (${session.samplingIntervalMs}ms)`}
                  </span>
                )}
                <span>Samples: {visiblePoints.length}</span>
                <span>Screen: {activePoint?.activeScreen ?? '—'}</span>
              </div>
            </div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-400">
              <span>Scales: CPU 0–700% · Memory 0–1200 MB · Render 0–65 FPS / 140 Janks</span>
              <span>Network 0–600 KB/s · Energy 0–900 pts</span>
            </div>

            {visiblePoints.length === 0 ? (
              <div className="flex h-[380px] flex-col items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50 text-center p-6">
                <p className="text-sm font-semibold text-slate-700">No telemetry samples in current buffer</p>
                <p className="mt-1 text-xs text-slate-500">Start a device profile or replay the sample capture. Recorded examples stay as they were saved.</p>
                <button
                  type="button"
                  onClick={onStartStream}
                  className="mt-4 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                >
                  Start Live Capture
                </button>
              </div>
            ) : (
              <div className="relative select-none">
                <svg
                  ref={svgRef}
                  data-testid="profiler-chart"
                  viewBox={`0 0 ${chartWidth} ${chartHeight}`}
                  className="w-full h-auto cursor-crosshair overflow-visible"
                  onMouseMove={handleMouseMove}
                  onMouseDown={handleMouseDown}
                  onMouseUp={handleMouseUp}
                  onMouseLeave={() => {
                    setHoverIdx(null);
                    setDragStartIdx(null);
                    setDragCurrIdx(null);
                  }}
                >
                  {/* Grid & Y-axis % labels */}
                  {[0, 100, 200, 300, 400, 500, 600, 700].map((pct) => {
                    const y = padTop + plotH - (pct / 700) * plotH;
                    return (
                      <g key={pct}>
                        <line x1={padLeft} x2={padLeft + plotW} y1={y} y2={y} stroke="#E2E8F0" strokeWidth={1} />
                        <text x={padLeft - 8} y={y + 4} textAnchor="end" fontSize="10" fill="#64748B" fontFamily="JetBrains Mono, monospace">
                          {pct}%
                        </text>
                      </g>
                    );
                  })}

                  {/* Heavy & Light threshold reference bands matching reference screenshots */}
                  <line
                    x1={padLeft}
                    x2={padLeft + plotW}
                    y1={padTop + plotH * 0.06}
                    y2={padTop + plotH * 0.06}
                    stroke="#DC2626"
                    strokeDasharray="5 5"
                    strokeWidth={1.5}
                  />
                  <text x={padLeft + 10} y={padTop + plotH * 0.06 - 5} fontSize="10" fontWeight="600" fill="#DC2626">
                    Heavy
                  </text>

                  <line
                    x1={padLeft}
                    x2={padLeft + plotW}
                    y1={padTop + plotH * 0.48}
                    y2={padTop + plotH * 0.48}
                    stroke="#B45309"
                    strokeDasharray="4 4"
                    strokeWidth={1.2}
                  />

                  <line
                    x1={padLeft}
                    x2={padLeft + plotW}
                    y1={padTop + plotH * 0.78}
                    y2={padTop + plotH * 0.78}
                    stroke="#16A34A"
                    strokeDasharray="4 4"
                    strokeWidth={1.2}
                  />
                  <text x={padLeft + 10} y={padTop + plotH * 0.78 - 5} fontSize="10" fontWeight="600" fill="#16A34A">
                    Light
                  </text>

                  {/* X-axis timestamps */}
                  {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
                    const idx = Math.min(visiblePoints.length - 1, Math.round(ratio * (visiblePoints.length - 1)));
                    const pt = visiblePoints[idx];
                    const x = padLeft + ratio * plotW;
                    return (
                      <g key={ratio}>
                        <line x1={x} x2={x} y1={padTop} y2={padTop + plotH} stroke="#F1F5F9" strokeWidth={1} />
                        <text x={x} y={chartHeight - 10} textAnchor="middle" fontSize="10" fill="#64748B" fontFamily="JetBrains Mono, monospace">
                          {formatOffsetTime(pt.offsetMs).slice(0, 8)}
                        </text>
                      </g>
                    );
                  })}

                  {/* Bookmark / Mark vertical markers */}
                  {enabledSeries.marks &&
                    visibleMarks.map((mark) => {
                      const minOff = visiblePoints[0].offsetMs;
                      const span = Math.max(1, visiblePoints[visiblePoints.length - 1].offsetMs - minOff);
                      const ratio = (mark.offsetMs - minOff) / span;
                      const x = padLeft + ratio * plotW;
                      return (
                        <g key={mark.id}>
                          <line x1={x} x2={x} y1={padTop} y2={padTop + plotH} stroke="#7C3AED" strokeDasharray="3 3" strokeWidth={1.2} opacity={0.75} />
                          <polygon points={`${x},${padTop - 6} ${x + 5},${padTop} ${x},${padTop + 6} ${x - 5},${padTop}`} fill="#7C3AED" />
                        </g>
                      );
                    })}

                  {/* Render enabled telemetry lines */}
                  {SERIES_CONFIG.filter((s) => s.key !== 'marks' && enabledSeries[s.key]).map((series) => {
                    const segments: string[][] = [];
                    let segment: string[] = [];
                    visiblePoints.forEach((p, idx) => {
                      const val = getMetricValue(p, series.key);
                      if (val === null || val === undefined) {
                        if (segment.length > 0) segments.push(segment);
                        segment = [];
                        return;
                      }
                      const x = visiblePoints.length === 1 ? padLeft + plotW / 2 : padLeft + (idx / (visiblePoints.length - 1)) * plotW;
                      const norm = Math.min(1, Math.max(0, val / series.maxScale));
                      const y = padTop + plotH - norm * plotH;
                      segment.push(`${x.toFixed(1)},${y.toFixed(1)}`);
                    });
                    if (segment.length > 0) segments.push(segment);
                    const drawn = segments.filter((points) => points.length >= 2);
                    if (drawn.length === 0) return null;
                    return drawn.map((points, segmentIndex) => (
                      <polyline
                        key={`${series.key}-${segmentIndex}`}
                        fill="none"
                        stroke={series.color}
                        strokeWidth={highQualityChart ? 1.8 : 1.2}
                        points={points.join(' ')}
                        strokeLinejoin="round"
                        opacity={0.92}
                      />
                    ));
                  })}

                  {/* Drag brush selection box */}
                  {dragStartIdx !== null && dragCurrIdx !== null && (
                    <rect
                      x={padLeft + (Math.min(dragStartIdx, dragCurrIdx) / Math.max(1, visiblePoints.length - 1)) * plotW}
                      y={padTop}
                      width={(Math.abs(dragCurrIdx - dragStartIdx) / Math.max(1, visiblePoints.length - 1)) * plotW}
                      height={plotH}
                      fill="#2563EB"
                      opacity={0.14}
                      stroke="#2563EB"
                      strokeWidth={1}
                    />
                  )}

                  {/* Active Crosshair */}
                  {hoverIdx !== null && visiblePoints[hoverIdx] && (
                    <g>
                      <line
                        x1={padLeft + (hoverIdx / Math.max(1, visiblePoints.length - 1)) * plotW}
                        x2={padLeft + (hoverIdx / Math.max(1, visiblePoints.length - 1)) * plotW}
                        y1={padTop}
                        y2={padTop + plotH}
                        stroke="#0F172A"
                        strokeWidth={1.2}
                        strokeDasharray="2 2"
                      />
                      <rect
                        x={Math.min(chartWidth - 96, Math.max(padLeft, padLeft + (hoverIdx / Math.max(1, visiblePoints.length - 1)) * plotW - 44))}
                        y={2}
                        width={88}
                        height={18}
                        rx={4}
                        fill="#0F172A"
                      />
                      <text
                        x={Math.min(chartWidth - 52, Math.max(padLeft + 44, padLeft + (hoverIdx / Math.max(1, visiblePoints.length - 1)) * plotW))}
                        y={14}
                        textAnchor="middle"
                        fontSize="9.5"
                        fill="#FFFFFF"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {formatOffsetTime(visiblePoints[hoverIdx].offsetMs)}
                      </text>
                    </g>
                  )}
                </svg>

                {/* Synchronized Crosshair Readout Box */}
                {activePoint && (
                  <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2 text-xs">
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {hoverIdx !== null ? 'Cursor Sample' : 'Latest Sample'} · {formatOffsetTime(activePoint.offsetMs)}
                      </span>
                      <span className="font-mono text-slate-600 tabular-nums">
                        Screen: {activePoint.activeScreen} · Network: {activePoint.networkType ?? 'UNAVAIL'} ({activePoint.networkSpeedMbps == null ? 'UNAVAIL' : `${activePoint.networkSpeedMbps} Mbps`}) · Thermal: {activePoint.thermalState ?? 'UNAVAIL'} ({activePoint.batteryTempC == null ? 'UNAVAIL' : `${activePoint.batteryTempC}°C`})
                      </span>
                    </div>
                    <div className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2 lg:grid-cols-3 text-xs font-mono tabular-nums">
                      {SERIES_CONFIG.filter((s) => s.key !== 'marks' && enabledSeries[s.key]).map((s) => {
                        const val = getMetricValue(activePoint, s.key);
                        return (
                          <div key={s.key} className="flex items-center justify-between gap-2 py-0.5">
                            <span className="flex items-center gap-1.5 text-slate-600">
                              <span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: s.color }} />
                              {s.label}
                            </span>
                            <span className="font-semibold text-slate-900 shrink-0">
                              {val === null ? 'UNAVAIL' : `${val.toFixed(s.unit === '' ? 0 : 2)} ${s.unit}`}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Workload / Bottleneck Simulator & Bookmark Controls */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
            <div>
              <div className="text-xs font-semibold text-slate-800">Scenario simulator for recorded examples</div>
              <p className="text-xs text-slate-500">These buttons write synthetic spikes into a recorded example so alerts can be exercised. They do not read a phone, and they stay off while a device or capture replay is active.</p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => onInjectWorkload('launch')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap"
                >
                  <Zap className="h-3.5 w-3.5 text-blue-600" />
                  Simulate App Launch
                </button>
                <button
                  type="button"
                  onClick={() => onInjectWorkload('leak')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap"
                >
                  <HardDriveUpload className="h-3.5 w-3.5 text-amber-600" />
                  Trigger Memory Leak
                </button>
                <button
                  type="button"
                  onClick={() => onInjectWorkload('slow_api')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap"
                >
                  <AlertOctagon className="h-3.5 w-3.5 text-red-600" />
                  Slow API Spike
                </button>
                <button
                  type="button"
                  onClick={() => onInjectWorkload('ui_freeze')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap"
                >
                  <AlertOctagon className="h-3.5 w-3.5 text-violet-600" />
                  UI Freeze / Jank
                </button>
                <button
                  type="button"
                  onClick={() => onInjectWorkload('thermal')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap"
                >
                  <Flame className="h-3.5 w-3.5 text-orange-600" />
                  Thermal Throttle
                </button>
                <button
                  type="button"
                  onClick={() => onInjectWorkload('offline')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap"
                >
                  <WifiOff className="h-3.5 w-3.5 text-slate-600" />
                  Disconnect Network
                </button>
              </div>
            </div>

            <form onSubmit={handleBookmarkSubmit} className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
              <label htmlFor="bookmark-label" className="sr-only">Bookmark label</label>
              <input
                id="bookmark-label"
                type="text"
                value={bookmarkLabel}
                onChange={(e) => setBookmarkLabel(e.target.value)}
                placeholder="Bookmark label (e.g. Dashboard Scroll)"
                className="flex-1 min-w-[180px] rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
              />
              <label htmlFor="bookmark-note" className="sr-only">Bookmark annotation</label>
              <input
                id="bookmark-note"
                type="text"
                value={bookmarkNote}
                onChange={(e) => setBookmarkNote(e.target.value)}
                placeholder="Optional note"
                className="flex-1 min-w-[160px] rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <BookmarkPlus className="h-3.5 w-3.5" />
                Add Mark ({session.marks.length})
              </button>
            </form>
          </div>
        </div>

        {/* Right-hand Metric Tree Selector matching profiler screenshots */}
        <aside className="xl:col-span-3 space-y-2.5">
          {infoTip && (
            <div className="rounded-lg border border-blue-200 bg-blue-50 p-2.5 text-xs text-blue-900">
              {infoTip}
            </div>
          )}

          {GROUPS.map((grp) => {
            const items = SERIES_CONFIG.filter((s) => s.group === grp.name);
            const allChecked = items.every((i) => enabledSeries[i.key]);
            return (
              <div key={grp.name} className="rounded-xl border border-slate-200 bg-white p-3">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-900 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allChecked}
                      onChange={() => toggleGroup(grp.name)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span>{grp.name}</span>
                  </label>
                  <span className="h-1 w-6 rounded-full" style={{ backgroundColor: grp.color }} />
                </div>

                <div className="mt-2 space-y-1.5">
                  {grp.name === 'Marks' && session.marks.length === 0 ? (
                    <p className="text-xs text-slate-400">No marks recorded for this session.</p>
                  ) : (
                    items.map((item) => {
                      const isRestricted =
                        (item.key === 'deviceCpuPercent' && session.device.capabilities.deviceCpu !== 'available') ||
                        (item.key === 'dalvikMemoryMb' && session.device.capabilities.dalvikHeap !== 'available');

                      return (
                        <div key={item.key} className="flex items-center justify-between gap-2 text-xs">
                          <label className="flex items-center gap-2 text-slate-700 cursor-pointer truncate">
                            <input
                              type="checkbox"
                              checked={enabledSeries[item.key]}
                              onChange={() => toggleSingle(item.key)}
                              className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500 shrink-0"
                            />
                            <span className="truncate">{item.label}</span>
                            {isRestricted && <span className="text-[11px] text-amber-600">(N/A)</span>}
                          </label>
                          <button
                            type="button"
                            aria-label={`Info for ${item.label}`}
                            onClick={() => setInfoTip(`${item.label}: ${item.info}`)}
                            className="text-slate-400 hover:text-slate-700 p-0.5 shrink-0"
                          >
                            <Info className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </aside>
      </div>
    </div>
  );
}
