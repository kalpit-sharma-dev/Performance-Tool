import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Info,
  Pause,
  Play,
  RotateCcw,
  Square,
  Trash2,
  Plus,
  Camera,
  FileCode,
  ShieldAlert,
} from 'lucide-react';
import { formatOffsetTime } from '../lib/analytics';
import { coreBusyIdle, coreFreePercent, measuredCoreLoads } from '../lib/coreLoad';
import { describeJankSample } from '../lib/collectors/androidEvents';
import { uiFixForSample } from '../lib/uiFixBrief';
import type { DeviceInfo, JankFrame, LogEntry, MetricPoint, MetricSeriesKey, SamplingMode, SessionData } from '../lib/types';
import { DeviceConnectPanel } from './DeviceConnectPanel';

interface LiveProfilerViewProps {
  session: SessionData;
  devices: DeviceInfo[];
  deviceNotes: string[];
  streamNotice: string | null;
  disableScreenshots: boolean;
  isStreaming: boolean;
  samplingMode: SamplingMode;
  captureMode: 'manual' | 'auto';
  onCaptureMode: (mode: 'manual' | 'auto') => void;
  onStartStream: () => void;
  onPauseStream: () => void;
  onStopAndSave: () => void;
  onClearSession: () => void;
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
  onCaptureArtifact: (kind: 'screenshot' | 'system_trace', durationSec?: 3 | 10 | 20) => Promise<{ ok: boolean; message: string }>;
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
  { key: 'appCpuPercent', label: 'App CPU', unit: '%', group: 'CPU', color: '#2563EB', maxScale: 100, info: 'App CPU over the sample. 100% is one full core, so several cores can pass 100. Read from /proc/<pid>/stat for every process of the package.' },
  { key: 'deviceCpuPercent', label: 'Device CPU', unit: '%', group: 'CPU', color: '#0284C7', maxScale: 100, info: 'Whole device, 0–100, from /proc/stat. 100% means every core was busy, including time spent waiting on disk.' },
  { key: 'hotCorePercent', label: 'Hottest core', unit: '%', group: 'CPU', color: '#0369A1', maxScale: 100, info: 'The busiest core in this sample. Android reads /proc/stat. iPhone reads sysmon PerCPUUsage.' },
  { key: 'busyCoreCount', label: 'Cores busy', unit: '', group: 'CPU', color: '#1D4ED8', maxScale: 8, info: 'Cores whose measured utilization is at least 5%. Android uses /proc/stat. iPhone uses sysmon PerCPUUsage.' },
  { key: 'idleCoreCount', label: 'Cores idle', unit: '', group: 'CPU', color: '#94A3B8', maxScale: 8, info: 'Measured cores below 5% utilization. Free on each core is 100 minus that core’s used percent.' },
  { key: 'threads', label: 'Threads', unit: '', group: 'CPU', color: '#3B82F6', maxScale: 300, info: 'Tasks in /proc/<pid>/task for the app process' },
  { key: 'appMemoryMb', label: 'App Memory MB', unit: 'MB', group: 'Memory', color: '#B45309', maxScale: 1200, info: 'Android PSS, or iPhone physical footprint, in MB' },
  { key: 'residentMemoryMb', label: 'Resident RAM MB', unit: 'MB', group: 'Memory', color: '#C2410C', maxScale: 1200, info: 'Android TOTAL RSS, or iPhone resident memory from sysmon.' },
  { key: 'anonMemoryMb', label: 'Anonymous / heap MB', unit: 'MB', group: 'Memory', color: '#9A3412', maxScale: 800, info: 'iPhone anonymous memory, the malloc and heap pages. Empty on Android.' },
  { key: 'compressedMemoryMb', label: 'Compressed MB', unit: 'MB', group: 'Memory', color: '#7C2D12', maxScale: 400, info: 'iPhone compressed memory. Empty on Android.' },
  { key: 'privateMemoryMb', label: 'Private memory MB', unit: 'MB', group: 'Memory', color: '#EA580C', maxScale: 800, info: 'Android private dirty pages, or iPhone private resident memory.' },
  { key: 'virtualMemoryMb', label: 'Virtual MB', unit: 'MB', group: 'Memory', color: '#FDBA74', maxScale: 8000, info: 'iPhone virtual memory size. Empty on Android.' },
  { key: 'deviceMemoryMb', label: 'Device Memory MB', unit: 'MB', group: 'Memory', color: '#D97706', maxScale: 7000, info: 'Total device RAM used in MB' },
  { key: 'dalvikMemoryMb', label: 'App Memory Dalvik MB', unit: 'MB', group: 'Memory', color: '#92400E', maxScale: 800, info: 'Managed JVM/ART Dalvik heap (Android only)' },
  { key: 'nativeMemoryMb', label: 'App Memory Native MB', unit: 'MB', group: 'Memory', color: '#78350F', maxScale: 800, info: 'Android native heap. On iPhone this series is the anonymous memory, the closest heap figure sysmon reports.' },
  { key: 'heapUsedMb', label: 'Java heap used', unit: 'MB', group: 'Memory', color: '#A16207', maxScale: 800, info: 'Android Java heap used. On iPhone this series is anonymous memory.' },
  { key: 'heapAllocatedMb', label: 'Heap allocated', unit: 'MB', group: 'Memory', color: '#854D0E', maxScale: 800, info: 'Android Java heap allocated. On iPhone this series is private resident memory.' },
  { key: 'gcPauseMs', label: 'GC pause', unit: 'ms', group: 'Memory', color: '#713F12', maxScale: 50, info: 'Sum of ART GC pauses in this sample. Empty when logcat showed no new GC.' },
  { key: 'fps', label: 'FPS', unit: 'FPS', group: 'Render', color: '#7C3AED', maxScale: 65, info: 'Frames rendered divided by the gfxinfo stats window. On iPhone this is Core Animation display FPS.' },
  { key: 'renderJanks', label: 'Render Janks', unit: 'Janks', group: 'Render', color: '#9333EA', maxScale: 140, info: 'Missed VSync frames causing visible stutter' },
  { key: 'layoutMeasureMs', label: 'Layout Measure Time ms', unit: 'ms', group: 'Render', color: '#A855F7', maxScale: 200, info: 'View hierarchy measure & layout pass duration' },
  { key: 'drawTimeMs', label: 'Draw Time ms', unit: 'ms', group: 'Render', color: '#6D28D9', maxScale: 200, info: 'Canvas display-list recording duration' },
  { key: 'inputEventsMs', label: 'Input Events ms', unit: 'ms', group: 'Render', color: '#C084FC', maxScale: 200, info: 'Touch/input dispatch latency' },
  { key: 'animationsMs', label: 'Animations ms', unit: 'ms', group: 'Render', color: '#5B21B6', maxScale: 200, info: 'Animation frame evaluation duration' },
  { key: 'networkUploadKb', label: 'Network Upload KB', unit: 'KB', group: 'Network', color: '#DC2626', maxScale: 600, info: 'App upload KB/s from the UID byte counters' },
  { key: 'networkDownloadKb', label: 'Network Download KB', unit: 'KB', group: 'Network', color: '#EF4444', maxScale: 600, info: 'App download KB/s from the UID byte counters' },
  { key: 'signalDbm', label: 'Signal dBm', unit: 'dBm', group: 'Network', color: '#BE123C', maxScale: 0, info: 'Wi-Fi RSSI, or cellular RSRP/RSSI. More negative is a weaker signal.' },
  { key: 'diskReadKb', label: 'Disk read KB/s', unit: 'KB/s', group: 'Network', color: '#B45309', maxScale: 4000, info: 'App storage read rate. Uses /proc/pid/io, or /proc/uid_io/stats when the process file is denied.' },
  { key: 'diskWriteKb', label: 'Disk write KB/s', unit: 'KB/s', group: 'Network', color: '#78350F', maxScale: 4000, info: 'App storage write rate. Uses /proc/pid/io, or /proc/uid_io/stats when the process file is denied.' },
  { key: 'energyScore', label: 'Energy Score', unit: 'pts', group: 'Energy', color: '#16A34A', maxScale: 900, info: 'Android leaves this empty. On iPhone it is the powerScore from the sysmon process snapshot when that field is present. Device power mW is current times voltage from the battery.' },
  { key: 'batteryPercent', label: 'Battery %', unit: '%', group: 'Energy', color: '#15803D', maxScale: 100, info: 'Battery level reported by the device' },
  { key: 'batteryTempC', label: 'Battery °C', unit: '°C', group: 'Energy', color: '#EA580C', maxScale: 60, info: 'Battery temperature' },
  { key: 'batteryCurrentMa', label: 'Battery current mA', unit: 'mA', group: 'Energy', color: '#166534', maxScale: 2000, info: 'Signed current from dumpsys battery or the power supply. Negative means the battery is discharging.' },
  { key: 'batteryVoltageMv', label: 'Battery voltage', unit: 'mV', group: 'Energy', color: '#14532D', maxScale: 4500, info: 'Battery voltage from dumpsys battery or the power supply.' },
  { key: 'devicePowerMw', label: 'Device power', unit: 'mW', group: 'Energy', color: '#047857', maxScale: 8000, info: 'Battery current times voltage. Negative means the battery is discharging. This is the whole device, not the app alone.' },
  { key: 'cpuFreqMhz', label: 'CPU frequency MHz', unit: 'MHz', group: 'CPU', color: '#1D4ED8', maxScale: 4000, info: 'Mean of the core frequencies the kernel reported' },
  { key: 'frameP50Ms', label: 'Frame P50 ms', unit: 'ms', group: 'Render', color: '#7E22CE', maxScale: 120, info: '50th percentile frame time from gfxinfo.' },
  { key: 'frameP90Ms', label: 'Frame P90 ms', unit: 'ms', group: 'Render', color: '#6B21A8', maxScale: 120, info: '90th percentile frame time from gfxinfo.' },
  { key: 'frameP95Ms', label: 'Frame P95 ms', unit: 'ms', group: 'Render', color: '#6D28D9', maxScale: 120, info: '95th percentile frame time from gfxinfo' },
  { key: 'frameP99Ms', label: 'Frame P99 ms', unit: 'ms', group: 'Render', color: '#581C87', maxScale: 120, info: '99th percentile frame time from gfxinfo.' },
  { key: 'missedVsync', label: 'Missed Vsync', unit: '', group: 'Render', color: '#86198F', maxScale: 40, info: 'Frames that missed Vsync in this gfxinfo window.' },
  { key: 'slowUiThread', label: 'Slow UI thread', unit: '', group: 'Render', color: '#A21CAF', maxScale: 40, info: 'Frames gfxinfo marked as slow on the UI thread.' },
  { key: 'slowBitmapUploads', label: 'Slow bitmap uploads', unit: '', group: 'Render', color: '#C026D3', maxScale: 20, info: 'Frames gfxinfo marked as slow bitmap uploads.' },
  { key: 'viewCount', label: 'Views', unit: '', group: 'Render', color: '#4C1D95', maxScale: 400, info: 'View objects from dumpsys meminfo.' },
  { key: 'activityCount', label: 'Activities', unit: '', group: 'Render', color: '#312E81', maxScale: 8, info: 'Activity objects from dumpsys meminfo.' },
  { key: 'gpuPercent', label: 'GPU %', unit: '%', group: 'Render', color: '#0F766E', maxScale: 100, info: 'GPU utilization from gfxinfo, or from the Pixel, Mali, Adreno, or devfreq sysfs node when the phone allows the read.' },
  { key: 'gpuFrameMs', label: 'GPU frame ms', unit: 'ms', group: 'Render', color: '#115E59', maxScale: 50, info: '50th percentile GPU frame time from gfxinfo.' },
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
const SERIES_PREF_KEY = 'mpidp.live.enabledSeries';

const DEFAULT_ENABLED: Record<MetricSeriesKey, boolean> = {
  marks: true,
  appCpuPercent: true,
  deviceCpuPercent: true,
  threads: true,
  appMemoryMb: true,
  residentMemoryMb: true,
  anonMemoryMb: true,
  compressedMemoryMb: false,
  privateMemoryMb: false,
  virtualMemoryMb: false,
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
  signalDbm: false,
  diskReadKb: false,
  diskWriteKb: false,
  energyScore: false,
  batteryPercent: true,
  batteryTempC: false,
  batteryCurrentMa: false,
  cpuFreqMhz: false,
  frameP95Ms: false,
  gpuPercent: false,
  gpuFrameMs: false,
  heapUsedMb: false,
  heapAllocatedMb: false,
  gcPauseMs: false,
  frameP50Ms: false,
  frameP90Ms: false,
  frameP99Ms: false,
  viewCount: false,
  activityCount: false,
  batteryVoltageMv: false,
  devicePowerMw: true,
  hotCorePercent: false,
  busyCoreCount: true,
  idleCoreCount: true,
  missedVsync: false,
  slowUiThread: false,
  slowBitmapUploads: false,
};

function readEnabledSeries(): Record<MetricSeriesKey, boolean> {
  const next = { ...DEFAULT_ENABLED };
  try {
    const saved = JSON.parse(localStorage.getItem(SERIES_PREF_KEY) ?? '') as Partial<Record<MetricSeriesKey, boolean>>;
    (Object.keys(next) as MetricSeriesKey[]).forEach((key) => {
      if (typeof saved[key] === 'boolean') next[key] = Boolean(saved[key]);
    });
  } catch {
    // A missing or unreadable preference keeps the default series.
  }
  return next;
}

const JANK_STAGE_LABEL: Record<JankFrame['stage'], string> = {
  input: 'Input',
  animation: 'Animation',
  layout: 'Layout',
  draw: 'Draw',
  gpu: 'GPU',
  unknown: 'Unspecified stage',
};

function pointX(index: number, count: number, padLeft: number, plotW: number): number {
  if (count <= 1) return padLeft + plotW / 2;
  return padLeft + (index / (count - 1)) * plotW;
}

function frameLogsNear(logs: LogEntry[], offsetMs: number, windowMs: number): LogEntry[] {
  return logs
    .filter((log) => {
      if (Math.abs(log.offsetMs - offsetMs) > windowMs) return false;
      if (log.module === 'Collector') return false;
      if (log.module === 'Frame' || log.module === 'ActivityTaskManager') return true;
      if (log.level === 'WARN' || log.level === 'ERROR' || log.level === 'FATAL') return true;
      return /Skipped\s+\d+\s+frames|Davey!|Choreographer|OpenGLRenderer|HWUI|StrictMode/i.test(log.message);
    })
    .slice(0, 10);
}

function sampleContext(point: MetricPoint): string {
  const parts: string[] = [];
  if (point.appCpuPercent != null) parts.push(`App CPU ${point.appCpuPercent.toFixed(1)}%`);
  if (point.appMemoryMb != null) parts.push(`Memory ${point.appMemoryMb.toFixed(1)} MB`);
  if (point.residentMemoryMb != null) parts.push(`Resident ${point.residentMemoryMb.toFixed(1)} MB`);
  if (point.anonMemoryMb != null) parts.push(`Anonymous ${point.anonMemoryMb.toFixed(1)} MB`);
  if (point.threads != null) parts.push(`${point.threads} threads`);
  if (point.viewCount != null) parts.push(`${point.viewCount} views`);
  if (point.gcPauseMs != null && point.gcPauseMs > 0) parts.push(`GC ${point.gcPauseMs.toFixed(1)} ms`);
  return parts.join(' · ');
}

function fact(label: string, value: string | null): { label: string; value: string } | null {
  return value == null || value === '' ? null : { label, value };
}

function num(value: number | null | undefined, digits: number, unit: string): string | null {
  return value == null || !Number.isFinite(value) ? null : `${value.toFixed(digits)}${unit}`;
}

function jankFacts(point: MetricPoint): Array<{ label: string; value: string }> {
  const cores = point.perCoreCpuPercent?.filter((value) => Number.isFinite(value)).map((value) => `${value.toFixed(0)}%`).join(' ') ?? '';
  return [
    fact('Frames', point.framesRendered == null ? null : String(point.framesRendered)),
    fact('Refresh', num(point.refreshHz, 0, ' Hz')),
    fact('P50', num(point.frameP50Ms, 1, ' ms')),
    fact('P90', num(point.frameP90Ms, 1, ' ms')),
    fact('P95', num(point.frameP95Ms, 1, ' ms')),
    fact('P99', num(point.frameP99Ms, 1, ' ms')),
    fact('GPU frame', num(point.gpuFrameMs, 1, ' ms')),
    fact('Device CPU', num(point.deviceCpuPercent, 1, '%')),
    fact('CPU freq', num(point.cpuFreqMhz, 0, ' MHz')),
    fact('Cores', cores || null),
    fact('Cores busy', coreBusyIdle(point.perCoreCpuPercent)?.busy.toString() ?? null),
    fact('Cores idle', coreBusyIdle(point.perCoreCpuPercent)?.idle.toString() ?? null),
    fact('Resident', num(point.residentMemoryMb, 1, ' MB')),
    fact('Anonymous', num(point.anonMemoryMb, 1, ' MB')),
    fact('Compressed', num(point.compressedMemoryMb, 1, ' MB')),
    fact('Private', num(point.privateMemoryMb, 1, ' MB')),
    fact('Java', num(point.dalvikMemoryMb, 1, ' MB')),
    fact('Native', num(point.nativeMemoryMb, 1, ' MB')),
    fact('Heap used', num(point.heapUsedMb, 1, ' MB')),
    fact('Activities', point.activityCount == null ? null : String(point.activityCount)),
    fact('GC count', point.gcCount == null ? null : String(point.gcCount)),
    fact('GPU', num(point.gpuPercent, 0, '%')),
    fact('Layout avg', num(point.layoutMeasureMs, 1, ' ms')),
    fact('Draw avg', num(point.drawTimeMs, 1, ' ms')),
    fact('Input avg', num(point.inputEventsMs, 1, ' ms')),
    fact('Animation avg', num(point.animationsMs, 1, ' ms')),
    fact('Screen load', num(point.screenLoadMs, 0, ' ms')),
    fact('Battery', num(point.batteryPercent, 0, '%')),
    fact('Temp', point.batteryTempC == null ? null : `${point.batteryTempC.toFixed(1)}°C${point.thermalState ? ` ${point.thermalState}` : ''}`),
    fact('Download', num(point.networkDownloadKb, 1, ' KB/s')),
    fact('Upload', num(point.networkUploadKb, 1, ' KB/s')),
    fact('Disk read', num(point.diskReadKb, 1, ' KB/s')),
    fact('Disk write', num(point.diskWriteKb, 1, ' KB/s')),
    fact('Signal', num(point.signalDbm, 0, ' dBm')),
  ].filter((item): item is { label: string; value: string } => item != null);
}

function frameTiming(frame: JankFrame): string {
  const parts: string[] = [
    `Input ${frame.inputMs.toFixed(1)}`,
    `Animation ${frame.animationMs.toFixed(1)}`,
    `Layout ${frame.layoutMs.toFixed(1)}`,
    `Draw ${frame.drawMs.toFixed(1)}`,
    `GPU ${frame.gpuMs.toFixed(1)}`,
  ];
  const extra: Array<[string, number | undefined]> = [
    ['Vsync delay', frame.vsyncDelayMs],
    ['Input latency', frame.inputLatencyMs],
    ['Sync', frame.syncMs],
    ['Draw commands', frame.commandMs],
    ['Dequeue', frame.dequeueBufferMs],
    ['Queue', frame.queueBufferMs],
    ['GPU done', frame.gpuDoneMs],
  ];
  for (const [label, value] of extra) {
    if (value != null && Number.isFinite(value)) parts.push(`${label} ${value.toFixed(1)}`);
  }
  return parts.join(' · ');
}

export function LiveProfilerView({
  session,
  devices,
  deviceNotes,
  streamNotice,
  disableScreenshots,
  isStreaming,
  samplingMode,
  captureMode,
  onCaptureMode,
  onStartStream,
  onPauseStream,
  onStopAndSave,
  onClearSession,
  onAddBookmark,
  onChangeSampling,
  onCreateSession,
  onCaptureArtifact,
  onSessionReady,
}: LiveProfilerViewProps) {
  const [traceDurationSec, setTraceDurationSec] = useState<3 | 10 | 20>(10);
  const [enabledSeries, setEnabledSeries] = useState<Record<MetricSeriesKey, boolean>>(readEnabledSeries);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [hoverPos, setHoverPos] = useState<{ x: number; y: number } | null>(null);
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
  const platformNotes = deviceNotes.filter((note) => {
    if (session.collectionSource === 'adb') return !/idevice|libimobiledevice|Xcode|pymobiledevice|iPhone/i.test(note);
    if (session.collectionSource === 'ios') return !/\badb\b|Android platform-tools/i.test(note);
    return true;
  });
  const [showNewSession, setShowNewSession] = useState(false);
  const [newName, setNewName] = useState(session.name);
  const [newDeviceId, setNewDeviceId] = useState(connectedDevices[0]?.deviceId ?? session.device.deviceId);
  const [newAppName, setNewAppName] = useState(session.application.appName);
  const [newPkg, setNewPkg] = useState(session.application.packageName);
  const [newVersion, setNewVersion] = useState(session.application.version);
  const [newCategories, setNewCategories] = useState<string[]>(AVAILABLE_CATEGORIES);
  const [consentChecked, setConsentChecked] = useState(false);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const chartFrameRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(SERIES_PREF_KEY, JSON.stringify(enabledSeries));
    } catch {
      // Private browsing can reject the write. The selection still lasts for this view.
    }
  }, [enabledSeries]);

  const visiblePoints = useMemo(() => {
    if (!zoomRange) return session.metrics;
    const [s, e] = zoomRange;
    return session.metrics.slice(s, e + 1);
  }, [session.metrics, zoomRange]);

  const lastSampleOffset = session.metrics.at(-1)?.offsetMs ?? -1;
  const collectorIssue = isStreaming
    ? [...session.logs]
        .reverse()
        .find(
          (entry) =>
            entry.module === 'Collector' &&
            (entry.level === 'ERROR' || entry.level === 'WARN') &&
            entry.offsetMs >= lastSampleOffset
        )
    : undefined;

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
    if (key === 'busyCoreCount' || key === 'idleCoreCount') {
      const usage = coreBusyIdle(p.perCoreCpuPercent);
      if (!usage) return null;
      return key === 'busyCoreCount' ? usage.busy : usage.idle;
    }
    const value = p[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  };

  const toggleGroup = (groupName: SeriesMeta['group']) => {
    const keys = SERIES_CONFIG.filter((s) => s.group === groupName).map((s) => s.key);
    setEnabledSeries((prev) => {
      const turnOn = keys.some((key) => !prev[key]);
      const next = { ...prev };
      for (const key of keys) next[key] = turnOn;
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
    if (visiblePoints.length === 0 || !chartFrameRef.current) return;
    const idx = indexFromClientX(e.clientX);
    const frame = chartFrameRef.current.getBoundingClientRect();
    setHoverIdx(idx);
    setHoverPos({ x: e.clientX - frame.left, y: e.clientY - frame.top });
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

  const plottedSeries = useMemo(() => {
    return SERIES_CONFIG.filter((series) => series.key !== 'marks' && enabledSeries[series.key]).map((series) => {
      const values = visiblePoints.map((point) => getMetricValue(point, series.key));
      const present = values.filter((value): value is number => value != null);
      const floor = Math.min(0, ...present, 0);
      const ceiling = Math.max(series.maxScale, ...present, 0);
      const span = ceiling - floor || 1;
      const points = values.map((value, index) => {
        if (value == null) return null;
        const norm = Math.min(1, Math.max(0, (value - floor) / span));
        return {
          x: pointX(index, visiblePoints.length, padLeft, plotW),
          y: padTop + plotH - norm * plotH,
          value,
        };
      });
      return { series, points };
    });
  }, [enabledSeries, visiblePoints]);

  const fixByOffset = useMemo(() => {
    const map = new Map<number, NonNullable<ReturnType<typeof uiFixForSample>>>();
    for (const point of session.metrics) {
      const item = uiFixForSample(session, point.offsetMs);
      if (item) map.set(point.offsetMs, item);
    }
    return map;
  }, [session]);
  const jankSamples = useMemo(
    () => session.metrics.filter((point) => (point.renderJanks ?? 0) > 0 || (point.jankFrames?.length ?? 0) > 0),
    [session.metrics]
  );

  const showJankSample = (point: MetricPoint) => {
    setZoomRange(null);
    const index = session.metrics.findIndex((item) => item.timestamp === point.timestamp && item.offsetMs === point.offsetMs);
    setHoverIdx(index >= 0 ? index : null);
    setHoverPos(null);
  };

  return (
    <div className="space-y-4">
      <DeviceConnectPanel samplingMode={samplingMode} captureMode={captureMode} onCaptureMode={onCaptureMode} onSessionReady={onSessionReady} />
      {session.launchComparison && (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs">
          <h2 className="text-sm font-semibold text-slate-900">CPU and threads around app launch</h2>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            {(['before', 'during'] as const).map((phase) => {
              const snap = phase === 'before' ? session.launchComparison?.before : session.launchComparison?.during;
              return (
                <div key={phase} className="rounded-lg bg-slate-50 px-3 py-2 font-mono">
                  <div className="font-sans font-semibold text-slate-800">{phase === 'before' ? 'Before launch' : 'During launch'}</div>
                  {!snap ? (
                    <div className="mt-1 text-slate-500">UNAVAIL</div>
                  ) : (
                    <div className="mt-1 space-y-0.5 text-slate-700">
                      <div>App CPU {snap.appCpuPercent == null ? 'UNAVAIL' : `${snap.appCpuPercent}%`}</div>
                      <div>Device CPU {snap.deviceCpuPercent == null ? 'UNAVAIL' : `${snap.deviceCpuPercent}%`}</div>
                      <div>App threads {snap.threads == null ? 'UNAVAIL' : snap.threads}</div>
                      <div>App memory {snap.appMemoryMb == null ? 'UNAVAIL' : `${snap.appMemoryMb} MB`}</div>
                      <div>Resident {snap.residentMemoryMb == null ? 'UNAVAIL' : `${snap.residentMemoryMb} MB`}</div>
                      <div>Device threads {snap.deviceThreads == null ? 'UNAVAIL' : snap.deviceThreads}</div>
                      <div>Processes {snap.processCount == null ? 'UNAVAIL' : snap.processCount}</div>
                      <div>{snap.appRunning ? 'App process was running' : 'App process was not running'}</div>
                      {snap.hotThreads.length > 0 && (
                        <div>Hot threads {snap.hotThreads.map((thread) => `${thread.name} ${thread.cpuPercent}%`).join(', ')}</div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
      {(session.threadStacks?.length ?? 0) > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs">
          <h2 className="text-sm font-semibold text-slate-900">Latest thread stacks</h2>
          <ul className="mt-2 max-h-40 space-y-1 overflow-auto font-mono text-slate-700">
            {session.threadStacks?.slice(0, 6).map((thread) => (
              <li key={`${thread.tid}-${thread.name}`}>
                {thread.name} #{thread.tid} · {thread.frames[0] ?? 'no frames'}
              </li>
            ))}
          </ul>
        </div>
      )}
      {(session.autoTour?.length ?? 0) > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs">
          <h2 className="text-sm font-semibold text-slate-900">Automatic tour</h2>
          <ul className="mt-2 max-h-48 space-y-1 overflow-auto font-mono text-slate-700">
            {session.autoTour?.map((step, index) => (
              <li key={`${step.screen}-${step.action}-${index}`}>
                {step.ok ? 'OK' : 'FAIL'} · {step.screen} · {step.action} · {step.durationMs} ms · {step.detail}
              </li>
            ))}
          </ul>
        </div>
      )}
      {streamNotice && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-950">{streamNotice}</div>
      )}
      {collectorIssue && collectorIssue.message !== streamNotice && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-950">{collectorIssue.message}</div>
      )}
      {platformNotes.length > 0 && connectedDevices.length === 0 && (
        <p className="text-xs text-slate-500">{platformNotes[0]}</p>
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
            onClick={() => {
              setNewName(session.name);
              setNewDeviceId(connectedDevices[0]?.deviceId ?? session.device.deviceId);
              setNewAppName(session.application.appName);
              setNewPkg(session.application.packageName);
              setNewVersion(session.application.version);
              setShowNewSession((open) => !open);
            }}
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
              void onCaptureArtifact('system_trace', traceDurationSec).then(setArtifactNotice);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <FileCode className="h-3.5 w-3.5 text-violet-600" />
            System Trace
          </button>
          {session.collector?.transport === 'adb' && (
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
              Trace
              <select
                aria-label="Perfetto trace duration"
                value={traceDurationSec}
                onChange={(event) => setTraceDurationSec(Number(event.target.value) as 3 | 10 | 20)}
                className="rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs text-slate-800"
              >
                <option value={3}>3s</option>
                <option value={10}>10s</option>
                <option value={20}>20s</option>
              </select>
            </label>
          )}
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
            if (!consentChecked || !newPkg.trim() || !newAppName.trim()) return;
            const started = await onCreateSession({
              name: newName.trim() || 'Device profile',
              deviceId: newDeviceId,
              appName: newAppName.trim(),
              packageName: newPkg.trim(),
              version: newVersion.trim(),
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
                <span>Move across the chart to read each sample. Drag to filter the time range.</span>
              </div>
              <div className="flex items-center gap-3 font-mono tabular-nums">
                {isStreaming && (
                  <span className="inline-flex items-center gap-1.5 text-emerald-700 font-semibold">
                    <span className="h-2 w-2 rounded-full bg-emerald-500" />
                    {`Streaming (${session.samplingIntervalMs}ms)`}
                  </span>
                )}
                <span>Samples: {visiblePoints.length}</span>
                <span>Screen: {activePoint?.activeScreen ?? '—'}</span>
              </div>
            </div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-400">
              <span>Scales: CPU 0–700% · Memory 0–1200 MB · Render 0–65 FPS / 140 Janks</span>
              <span>Network 0–600 KB/s · Device power mW</span>
            </div>

            {visiblePoints.length === 0 ? (
              <div className="flex h-[380px] flex-col items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50 text-center p-6">
                <p className="text-sm font-semibold text-slate-700">No telemetry samples in current buffer</p>
                <p className="mt-1 max-w-md text-xs text-slate-500">
                  {isStreaming
                    ? 'Capture is running. CPU, memory, and battery appear on the next sample. FPS stays empty until the app has drawn frames.'
                    : 'Start device profile opens the app on the phone. CPU, memory, and battery appear here. FPS stays empty until the app has drawn frames. Unlock the phone if the screen is locked.'}
                </p>
                {session.logs.filter((entry) => entry.module === 'Collector' && (entry.level === 'ERROR' || entry.level === 'WARN')).slice(-2).map((entry) => (
                  <p key={entry.id} className="mt-2 max-w-md text-xs text-amber-800">{entry.message}</p>
                ))}
                {!isStreaming && (
                  <button
                    type="button"
                    onClick={onStartStream}
                    className="mt-4 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                  >
                    Start Live Capture
                  </button>
                )}
              </div>
            ) : (
              <div ref={chartFrameRef} className="relative select-none">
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
                    setHoverPos(null);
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

                  {visiblePoints.map((point, index) => {
                    const jankCount = point.renderJanks ?? point.jankFrames?.length ?? 0;
                    if (jankCount <= 0) return null;
                    const x = pointX(index, visiblePoints.length, padLeft, plotW);
                    return (
                      <polygon
                        key={`jank-${point.timestamp}-${index}`}
                        points={`${x},${padTop + plotH} ${x - 4},${padTop + plotH + 7} ${x + 4},${padTop + plotH + 7}`}
                        fill="#DC2626"
                      >
                        <title>{`${jankCount} janky frame${jankCount === 1 ? '' : 's'} at ${formatOffsetTime(point.offsetMs)}`}</title>
                      </polygon>
                    );
                  })}

                  {/* Render enabled telemetry lines */}
                  {plottedSeries.map(({ series, points }) => {
                    const segments: string[][] = [];
                    let segment: string[] = [];
                    points.forEach((point) => {
                      if (!point) {
                        if (segment.length > 0) segments.push(segment);
                        segment = [];
                        return;
                      }
                      segment.push(`${point.x.toFixed(1)},${point.y.toFixed(1)}`);
                    });
                    if (segment.length > 0) segments.push(segment);
                    const drawn = segments.filter((coords) => coords.length >= 2);
                    return (
                      <g key={series.key}>
                        {drawn.map((coords, segmentIndex) => (
                          <polyline
                            key={`${series.key}-${segmentIndex}`}
                            fill="none"
                            stroke={series.color}
                            strokeWidth={highQualityChart ? 1.8 : 1.2}
                            points={coords.join(' ')}
                            strokeLinejoin="round"
                            opacity={0.92}
                          />
                        ))}
                        {hoverIdx !== null && points[hoverIdx] ? (
                          <circle cx={points[hoverIdx].x} cy={points[hoverIdx].y} r={3.2} fill={series.color} stroke="#FFFFFF" strokeWidth={1} />
                        ) : null}
                      </g>
                    );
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

                {hoverIdx !== null && hoverPos && visiblePoints[hoverIdx] && (
                  <div
                    className="pointer-events-none absolute z-20 max-h-72 w-60 overflow-hidden rounded-lg border border-slate-800 bg-slate-900/95 px-2.5 py-2 text-[11px] text-white shadow-lg"
                    style={{
                      left: hoverPos.x > (chartFrameRef.current?.clientWidth ?? 0) * 0.62 ? Math.max(8, hoverPos.x - 252) : hoverPos.x + 16,
                      top: Math.max(8, Math.min(hoverPos.y - 8, 220)),
                    }}
                  >
                    <div className="font-mono font-semibold tabular-nums">{formatOffsetTime(visiblePoints[hoverIdx].offsetMs)}</div>
                    <div className="mt-0.5 text-slate-300">
                      {visiblePoints[hoverIdx].activeScreen || 'Unknown screen'}
                      {' · '}
                      {(visiblePoints[hoverIdx].renderJanks ?? 0) > 0
                        ? `${visiblePoints[hoverIdx].renderJanks} janky frames`
                        : 'No jank in this sample'}
                    </div>
                    <ul className="mt-1.5 space-y-0.5">
                      {plottedSeries.map(({ series, points }) => (
                        <li key={series.key} className="flex items-center justify-between gap-3 font-mono tabular-nums">
                          <span className="flex min-w-0 items-center gap-1.5 text-slate-200">
                            <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: series.color }} />
                            <span className="truncate">{series.label}</span>
                          </span>
                          <span className="shrink-0 font-semibold">
                            {points[hoverIdx]?.value == null
                              ? '—'
                              : `${points[hoverIdx].value.toFixed(series.unit === '' ? 0 : 2)}${series.unit ? ` ${series.unit}` : ''}`}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Synchronized Crosshair Readout Box */}
                {activePoint && (
                  <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2 text-xs">
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {hoverIdx !== null ? 'Cursor Sample' : 'Latest Sample'} · {formatOffsetTime(activePoint.offsetMs)}
                      </span>
                      <span className="font-mono text-slate-600 tabular-nums">
                        Screen: {activePoint.activeScreen} · Network: {activePoint.networkType ?? 'UNAVAIL'}{activePoint.radioTechnology ? ` ${activePoint.radioTechnology}` : ''} ({activePoint.networkSpeedMbps == null ? 'UNAVAIL' : `${activePoint.networkSpeedMbps} Mbps`}) · Thermal: {activePoint.thermalState ?? 'UNAVAIL'} ({activePoint.batteryTempC == null ? 'UNAVAIL' : `${activePoint.batteryTempC}°C`}) · Jank: {activePoint.renderJanks ?? 'UNAVAIL'}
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
                              {val == null ? 'UNAVAIL' : `${val.toFixed(s.unit === '' ? 0 : 2)} ${s.unit}`}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                    {measuredCoreLoads(activePoint.perCoreCpuPercent).length > 0 && (
                      <div className="mt-3 border-t border-slate-200 pt-2">
                        <div className="text-[11px] font-sans font-semibold text-slate-700">
                          Cores {coreBusyIdle(activePoint.perCoreCpuPercent)?.busy ?? 0} busy · {coreBusyIdle(activePoint.perCoreCpuPercent)?.idle ?? 0} idle
                          <span className="ml-2 font-normal text-slate-500">Busy means at least 5% used. Free is the rest of that core.</span>
                        </div>
                        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8">
                          {measuredCoreLoads(activePoint.perCoreCpuPercent).map((used, index) => (
                            <div key={`live-core-${index}`} className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px]">
                              <div className="font-mono font-semibold text-slate-800">Core {index}</div>
                              <div className="font-mono text-slate-700">{used.toFixed(0)}% used</div>
                              <div className="font-mono text-slate-500">{coreFreePercent(used).toFixed(0)}% free</div>
                              <div className="mt-1 h-1.5 overflow-hidden rounded bg-slate-200">
                                <div className="h-1.5 rounded bg-sky-700" style={{ width: `${Math.min(100, used)}%` }} />
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Janky frames ({jankSamples.length})</h3>
                <p className="mt-1 text-xs text-slate-500">
                  Each row is a sample that missed the refresh deadline. It names the slow frames, the stage that took the time, the gfxinfo reason counters, and Choreographer, Davey, or StrictMode lines saved beside that sample.
                </p>
              </div>
            </div>
            {jankSamples.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500">No janky frames in this session. FPS can still be empty until the app draws.</p>
            ) : (
              <div className="mt-3 max-h-[32rem] space-y-2 overflow-auto">
                {jankSamples.map((point) => {
                  const frames = point.jankFrames ?? [];
                  const hints = describeJankSample(point);
                  const context = sampleContext(point);
                  const facts = jankFacts(point);
                  const logs = frameLogsNear(session.logs, point.offsetMs, Math.max(session.samplingIntervalMs, 1000));
                  const threads = point.hotThreads ?? [];
                  const parts = point.memoryParts ?? [];
                  const readings = (session.componentReadings ?? []).filter((reading) => reading.offsetMs === point.offsetMs && reading.value != null).slice(0, 8);
                  const slowBuckets = (point.frameHistogram ?? []).filter((bucket) => bucket.ms >= 16);
                  return (
                    <article key={`${point.timestamp}-${point.offsetMs}`} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                      <button type="button" onClick={() => showJankSample(point)} className="block w-full text-left">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-mono font-semibold tabular-nums text-slate-900">{formatOffsetTime(point.offsetMs)}</span>
                          <span className="font-semibold text-red-700">{point.renderJanks ?? frames.length} janky</span>
                        </div>
                        <div className="mt-1 text-[11px] text-slate-600">
                          {point.activeScreen || 'Unknown screen'}
                          {point.fps == null ? '' : ` · ${point.fps.toFixed(1)} FPS`}
                          {point.frameP95Ms == null ? '' : ` · P95 ${point.frameP95Ms.toFixed(1)} ms`}
                          {context ? ` · ${context}` : ''}
                        </div>
                      </button>
                      {facts.length > 0 ? (
                        <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 sm:grid-cols-3 lg:grid-cols-4">
                          {facts.map((item) => (
                            <div key={item.label} className="min-w-0">
                              <dt className="text-[10px] uppercase tracking-wide text-slate-400">{item.label}</dt>
                              <dd className="truncate font-mono text-[11px] tabular-nums text-slate-800">{item.value}</dd>
                            </div>
                          ))}
                        </dl>
                      ) : null}
                      {fixByOffset.get(point.offsetMs) ? (
                        <div className="mt-2 rounded-md bg-white px-2 py-1.5 text-[11px] text-slate-700">
                          <p><span className="font-semibold text-slate-900">Where: </span>{fixByOffset.get(point.offsetMs)?.where}</p>
                          <p className="mt-1"><span className="font-semibold text-slate-900">How to fix: </span>{fixByOffset.get(point.offsetMs)?.how[0]}</p>
                        </div>
                      ) : null}
                      {hints.length > 0 ? (
                        <ul className="mt-2 space-y-1 text-[11px] text-slate-800">
                          {hints.map((hint) => (
                            <li key={hint}>{hint}</li>
                          ))}
                        </ul>
                      ) : null}
                      {threads.length > 0 ? (
                        <p className="mt-2 font-mono text-[11px] tabular-nums text-slate-700">
                          Threads: {threads.map((thread) => `${thread.name} ${thread.cpuPercent.toFixed(1)}%`).join(' · ')}
                        </p>
                      ) : null}
                      {parts.length > 0 ? (
                        <p className="mt-1 font-mono text-[11px] tabular-nums text-slate-700">
                          Memory: {parts.map((part) => `${part.component} ${part.mb.toFixed(1)} MB`).join(' · ')}
                        </p>
                      ) : null}
                      {slowBuckets.length > 0 ? (
                        <p className="mt-1 font-mono text-[11px] tabular-nums text-slate-700">
                          Frames at or over 16 ms: {slowBuckets.map((bucket) => `${bucket.ms} ms × ${bucket.count}`).join(' · ')}
                        </p>
                      ) : null}
                      {readings.length > 0 ? (
                        <p className="mt-1 font-mono text-[11px] tabular-nums text-slate-700">
                          Device: {readings.map((reading) => `${reading.name} ${reading.value}${reading.unit ? ` ${reading.unit}` : ''}`).join(' · ')}
                        </p>
                      ) : null}
                      {frames.length > 0 ? (
                        <ul className="mt-2 space-y-1.5 text-[11px] text-slate-700">
                          {frames.slice(0, 8).map((frame, frameIndex) => (
                            <li key={`${point.timestamp}-frame-${frameIndex}`} className="rounded-md bg-white px-2 py-1.5">
                              <div className="font-mono tabular-nums text-slate-900">
                                Frame {frameIndex + 1} · {frame.durationMs.toFixed(1)} ms · {frame.overByMs.toFixed(1)} ms over {frame.deadlineMs.toFixed(1)} ms · {JANK_STAGE_LABEL[frame.stage]}
                              </div>
                              <p className="mt-0.5 font-mono tabular-nums text-slate-700">{frameTiming(frame)}</p>
                              <p className="mt-0.5 text-slate-600">{frame.cause}</p>
                            </li>
                          ))}
                          {frames.length > 8 ? <li className="text-slate-500">+ {frames.length - 8} more slow frames in this sample</li> : null}
                        </ul>
                      ) : (
                        <p className="mt-2 text-[11px] text-slate-500">
                          This sample counted janky frames. The saved gfxinfo rows did not include each frame. A new capture stores every frame that missed the deadline, with the stage that took the time.
                        </p>
                      )}
                      {logs.length > 0 ? (
                        <ul className="mt-2 space-y-1 font-mono text-[11px] text-slate-700">
                          {logs.map((log) => (
                            <li key={log.id} className="break-words">{log.level} · {log.message}</li>
                          ))}
                        </ul>
                      ) : (
                        <p className="mt-2 text-[11px] text-slate-500">No Choreographer, Davey, or StrictMode line was saved next to this sample.</p>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <form onSubmit={handleBookmarkSubmit} className="flex flex-wrap items-center gap-2">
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
            const someChecked = items.some((i) => enabledSeries[i.key]);
            return (
              <div key={grp.name} className="rounded-xl border border-slate-200 bg-white p-3">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-900 cursor-pointer">
                    <input
                      type="checkbox"
                      ref={(node) => {
                        if (node) node.indeterminate = someChecked && !allChecked;
                      }}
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
                        (item.key === 'deviceCpuPercent' && session.device.capabilities?.deviceCpu !== 'available') ||
                        (item.key === 'dalvikMemoryMb' && session.device.capabilities?.dalvikHeap !== 'available');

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
