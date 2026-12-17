import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BatteryCharging,
  Cpu,
  Database,
  Download,
  FileText,
  FolderClock,
  GitBranch,
  LayoutDashboard,
  Menu,
  Settings,
  Terminal,
  X,
} from 'lucide-react';
import { BatteryNetworkView } from './components/BatteryNetworkView';
import { CpuMemoryView } from './components/CpuMemoryView';
import { DatabaseHardwareView } from './components/DatabaseHardwareView';
import { LiveProfilerView } from './components/LiveProfilerView';
import { OverviewView } from './components/OverviewView';
import { ReportsExportView } from './components/ReportsExportView';
import { SessionsCompareView } from './components/SessionsCompareView';
import { SettingsDevicesView } from './components/SettingsDevicesView';
import { TracesJourneysView } from './components/TracesJourneysView';
import { UiLogsCrashesView } from './components/UiLogsCrashesView';
import { evaluatePointAlerts, sanitizeTelemetryText } from './lib/analytics';
import { DEFAULT_SETTINGS, SEED_DEVICES, SEED_SESSIONS } from './lib/seedSessions';
import type { DeviceInfo, MetricPoint, SessionData, TelemetrySettings } from './lib/types';

type NavTab =
  | 'overview'
  | 'live'
  | 'cpu_memory'
  | 'network'
  | 'db_hardware'
  | 'traces_journeys'
  | 'logs_crashes'
  | 'sessions'
  | 'reports'
  | 'settings';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'live', label: 'Live Monitor', icon: Activity },
  { id: 'cpu_memory', label: 'CPU & Memory', icon: Cpu },
  { id: 'network', label: 'Battery & Network', icon: BatteryCharging },
  { id: 'db_hardware', label: 'Database & Hardware', icon: Database },
  { id: 'traces_journeys', label: 'Traces & Journeys', icon: GitBranch },
  { id: 'logs_crashes', label: 'UI, Logs & Crashes', icon: Terminal },
  { id: 'sessions', label: 'Sessions & Compare', icon: FolderClock },
  { id: 'reports', label: 'Reports & Export', icon: FileText },
  { id: 'settings', label: 'Devices & Settings', icon: Settings },
];

const LOCAL_STORAGE_KEY = 'mpidp_sessions_cache_v1';

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [sessions, setSessions] = useState<SessionData[]>(SEED_SESSIONS);
  const [devices, setDevices] = useState<DeviceInfo[]>(SEED_DEVICES);
  const [settings, setSettings] = useState<TelemetrySettings>(DEFAULT_SETTINGS);
  const [activeSessionId, setActiveSessionId] = useState<string>(SEED_SESSIONS[0].sessionId);
  const [isStreaming, setIsStreaming] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);

  // Track active leak or workload state for realistic live simulation
  const leakBiasRef = useRef<number>(0);

  // Hydrate from Express local storage backend on mount
  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await fetch('/api/sessions');
        if (res.ok) {
          const data = (await res.json()) as {
            sessions: SessionData[];
            devices: DeviceInfo[];
            settings: TelemetrySettings;
          };
          if (!cancelled && Array.isArray(data.sessions) && data.sessions.length > 0) {
            setSessions(data.sessions);
            setDevices(data.devices || SEED_DEVICES);
            setSettings(data.settings || DEFAULT_SETTINGS);
            setActiveSessionId(data.sessions[0].sessionId);
            localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(data.sessions));
            setLoading(false);
            return;
          }
        }
      } catch {
        // Fallback to localStorage offline cache
      }
      if (!cancelled) {
        try {
          const cached = localStorage.getItem(LOCAL_STORAGE_KEY);
          if (cached) {
            const parsed = JSON.parse(cached) as SessionData[];
            if (Array.isArray(parsed) && parsed.length > 0) {
              setSessions(parsed);
              setActiveSessionId(parsed[0].sessionId);
            }
          }
        } catch {
          // Use seed defaults
        }
        setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, []);

  const activeSession = useMemo(
    () => sessions.find((s) => s.sessionId === activeSessionId) ?? sessions[0],
    [sessions, activeSessionId]
  );

  const persistSession = useCallback(async (updated: SessionData) => {
    setSessions((prev) => {
      const next = prev.map((s) => (s.sessionId === updated.sessionId ? updated : s));
      try {
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore quota
      }
      return next;
    });
    try {
      await fetch('/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updated),
      });
    } catch {
      // Offline fallback already saved to localStorage
    }
  }, []);

  const updateActiveSession = useCallback(
    (updater: (curr: SessionData) => SessionData, saveToDisk = false) => {
      setSessions((prev) => {
        const next = prev.map((s) => (s.sessionId === activeSessionId ? updater(s) : s));
        const target = next.find((s) => s.sessionId === activeSessionId);
        if (target) {
          try {
            localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(next));
          } catch {
            // ignore
          }
          if (saveToDisk) {
            fetch('/api/sessions', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(target),
            }).catch(() => undefined);
          }
        }
        return next;
      });
    },
    [activeSessionId]
  );

  // Live Streaming Loop
  useEffect(() => {
    if (!isStreaming || !activeSession) return;
    const intervalMs = activeSession.samplingIntervalMs || 1000;

    const timer = setInterval(() => {
      updateActiveSession((curr) => {
        const last = curr.metrics[curr.metrics.length - 1];
        const nextOffset = (last?.offsetMs ?? 0) + curr.samplingIntervalMs;
        const baseMem = curr.metrics[0]?.appMemoryMb ?? 380;
        const t = nextOffset / 1000;

        const nextAppCpu = Math.max(8, Math.min(295, 28 + Math.sin(t * 0.7) * 14 + (Math.random() - 0.5) * 12));
        const nextDeviceCpu =
          curr.device.capabilities.deviceCpu === 'available'
            ? Math.max(nextAppCpu + 35, Math.min(620, 210 + Math.cos(t * 0.4) * 55))
            : null;
        const nextMem = Number(
          Math.max(260, (last?.appMemoryMb ?? 385) + leakBiasRef.current + (Math.random() - 0.45) * 4).toFixed(2)
        );
        const nextFps = Number(Math.max(12, Math.min(60, 56 - leakBiasRef.current * 0.9 + (Math.random() - 0.5) * 4)).toFixed(2));
        const nextBattery = Number(Math.max(5, (last?.batteryPercent ?? 86) - 0.02).toFixed(2));

        const nextPoint: MetricPoint = {
          timestamp: new Date().toISOString(),
          offsetMs: nextOffset,
          appCpuPercent: Number(nextAppCpu.toFixed(2)),
          deviceCpuPercent: nextDeviceCpu === null ? null : Number(nextDeviceCpu.toFixed(2)),
          threads: Math.max(40, Math.round((last?.threads ?? 140) + (Math.random() - 0.48) * 3)),
          appMemoryMb: nextMem,
          deviceMemoryMb: curr.device.capabilities.deviceCpu === 'available' ? 5120 : null,
          dalvikMemoryMb: curr.device.capabilities.dalvikHeap === 'available' ? Number((nextMem * 0.58).toFixed(1)) : null,
          nativeMemoryMb: Number((nextMem * 0.42).toFixed(1)),
          heapUsedMb: Number((nextMem * 0.46).toFixed(1)),
          heapAllocatedMb: Number((nextMem * 0.68).toFixed(1)),
          gcCount: nextOffset % 8000 === 0 ? 1 : 0,
          gcPauseMs: nextOffset % 8000 === 0 ? 8.4 : 0,
          fps: nextFps,
          renderJanks: nextFps < 45 ? 12 : 0,
          layoutMeasureMs: Number((7 + Math.random() * 6).toFixed(1)),
          drawTimeMs: Number((4 + Math.random() * 4).toFixed(1)),
          inputEventsMs: Number((1.5 + Math.random() * 2).toFixed(1)),
          animationsMs: Number((9 + Math.random() * 8).toFixed(1)),
          networkUploadKb: Number((10 + Math.random() * 14).toFixed(1)),
          networkDownloadKb: Number((35 + Math.random() * 65).toFixed(1)),
          energyScore: Number((82 + nextAppCpu * 1.4).toFixed(1)),
          batteryPercent: nextBattery,
          batteryTempC: Number(Math.min(43, (last?.batteryTempC ?? 32.5) + (nextAppCpu > 80 ? 0.1 : -0.02)).toFixed(1)),
          thermalState: (last?.batteryTempC ?? 32) > 37 ? 'serious' : 'nominal',
          chargingState: 'discharging',
          networkType: last?.networkType ?? '5G',
          networkSpeedMbps: last?.networkSpeedMbps ?? 96,
          activeScreen: last?.activeScreen ?? 'Dashboard',
        };

        const newAlerts = evaluatePointAlerts(nextPoint, baseMem, settings.thresholds);
        const dedupAlerts = newAlerts.filter(
          (na) => !curr.alerts.some((ea) => ea.category === na.category && Math.abs(ea.offsetMs - na.offsetMs) < 5000)
        );

        return {
          ...curr,
          status: 'running',
          metrics: [...curr.metrics, nextPoint],
          alerts: [...dedupAlerts, ...curr.alerts].slice(0, 50),
        };
      });
    }, intervalMs);

    return () => clearInterval(timer);
  }, [isStreaming, activeSession?.samplingIntervalMs, settings.thresholds, updateActiveSession]);

  const handleStartStream = () => {
    setIsStreaming(true);
    updateActiveSession((curr) => ({ ...curr, status: 'running', endTime: null }), true);
  };

  const handlePauseStream = () => {
    setIsStreaming(false);
    updateActiveSession((curr) => ({ ...curr, status: 'paused' }), true);
  };

  const handleStopAndSave = () => {
    setIsStreaming(false);
    leakBiasRef.current = 0;
    updateActiveSession(
      (curr) => ({
        ...curr,
        status: 'completed',
        endTime: new Date().toISOString(),
      }),
      true
    );
  };

  const handleClearSession = () => {
    setIsStreaming(false);
    leakBiasRef.current = 0;
    updateActiveSession(
      (curr) => ({
        ...curr,
        metrics: [],
        marks: [],
        alerts: [],
        status: 'paused',
      }),
      true
    );
  };

  const handleChangeSampling = (mode: 'low' | 'standard' | 'deep') => {
    const intervalMap = { low: 2000, standard: 1000, deep: 250 };
    updateActiveSession(
      (curr) => ({
        ...curr,
        samplingMode: mode,
        samplingIntervalMs: intervalMap[mode],
      }),
      true
    );
  };

  const handleAddBookmark = (label: string, note: string) => {
    updateActiveSession((curr) => {
      const last = curr.metrics[curr.metrics.length - 1];
      const offsetMs = last?.offsetMs ?? 0;
      return {
        ...curr,
        marks: [
          ...curr.marks,
          {
            id: `MK_${Date.now()}`,
            timestamp: new Date().toISOString(),
            offsetMs,
            label,
            category: 'user',
            note,
          },
        ],
      };
    }, true);
  };

  const handleInjectWorkload = (kind: 'launch' | 'leak' | 'slow_api' | 'ui_freeze' | 'thermal' | 'offline') => {
    updateActiveSession((curr) => {
      const last = curr.metrics[curr.metrics.length - 1];
      const baseMem = curr.metrics[0]?.appMemoryMb ?? 380;
      const offsetMs = (last?.offsetMs ?? 0) + curr.samplingIntervalMs;
      const nowIso = new Date().toISOString();

      let patch: Partial<MetricPoint> = {};
      let logMsg = '';
      let logLevel: 'INFO' | 'WARN' | 'ERROR' | 'FATAL' = 'WARN';
      let screen = last?.activeScreen ?? 'Dashboard';

      if (kind === 'launch') {
        screen = 'App Launch (NLI)';
        patch = { appCpuPercent: 215, deviceCpuPercent: curr.device.capabilities.deviceCpu === 'available' ? 480 : null, appMemoryMb: (last?.appMemoryMb ?? 380) + 65, fps: 28, renderJanks: 24, energyScore: 620, activeScreen: screen };
        logMsg = 'Simulated Cold Launch NLI + SDK initialization burst (Lookout/RASP/BioCatch)';
      } else if (kind === 'leak') {
        leakBiasRef.current = 18;
        screen = 'Dashboard';
        patch = { appCpuPercent: 72, appMemoryMb: (last?.appMemoryMb ?? 420) + 145, dalvikMemoryMb: curr.device.capabilities.dalvikHeap === 'available' ? ((last?.dalvikMemoryMb ?? 240) + 95) : null, fps: 42, renderJanks: 14, activeScreen: screen };
        logMsg = 'Memory leak scenario injected: DashboardViewModel retaining 145 MB bitmap cache across navigation';
        logLevel = 'ERROR';
      } else if (kind === 'slow_api') {
        screen = 'Account Details';
        patch = { appCpuPercent: 54, networkDownloadKb: 380, fps: 36, energyScore: 290, activeScreen: screen };
        logMsg = 'Slow API spike simulated: GET /api/v2/accounts/transactions-ledger took 4420 ms';
      } else if (kind === 'ui_freeze') {
        screen = 'Fund Transfer';
        patch = { appCpuPercent: 148, fps: 2, renderJanks: 108, animationsMs: 148, layoutMeasureMs: 112, activeScreen: screen };
        logMsg = 'Main-thread UI hang simulated on Fund Transfer (2 FPS, 108 janks)';
        logLevel = 'FATAL';
      } else if (kind === 'thermal') {
        patch = { appCpuPercent: 132, batteryTempC: 39.4, thermalState: 'serious', energyScore: 540 };
        logMsg = 'Thermal throttling state reached: 39.4°C (serious) — adaptive sampling recommended';
      } else if (kind === 'offline') {
        patch = { networkType: 'Offline', networkSpeedMbps: 0, networkDownloadKb: 0, networkUploadKb: 0 };
        logMsg = 'Network connectivity lost (Offline) — queued API requests failing';
        logLevel = 'ERROR';
      }

      const nextPoint: MetricPoint = {
        timestamp: nowIso,
        offsetMs,
        appCpuPercent: patch.appCpuPercent ?? last?.appCpuPercent ?? 35,
        deviceCpuPercent: patch.deviceCpuPercent !== undefined ? patch.deviceCpuPercent : last?.deviceCpuPercent ?? 180,
        threads: (last?.threads ?? 150) + 8,
        appMemoryMb: patch.appMemoryMb ?? last?.appMemoryMb ?? 420,
        deviceMemoryMb: last?.deviceMemoryMb ?? 5000,
        dalvikMemoryMb: patch.dalvikMemoryMb !== undefined ? patch.dalvikMemoryMb : last?.dalvikMemoryMb ?? 220,
        nativeMemoryMb: last?.nativeMemoryMb ?? 190,
        heapUsedMb: Number(((patch.appMemoryMb ?? last?.appMemoryMb ?? 420) * 0.45).toFixed(1)),
        heapAllocatedMb: Number(((patch.appMemoryMb ?? last?.appMemoryMb ?? 420) * 0.65).toFixed(1)),
        gcCount: 2,
        gcPauseMs: 18,
        fps: patch.fps ?? last?.fps ?? 55,
        renderJanks: patch.renderJanks ?? last?.renderJanks ?? 0,
        layoutMeasureMs: patch.layoutMeasureMs ?? 16,
        drawTimeMs: 9,
        inputEventsMs: 3,
        animationsMs: patch.animationsMs ?? 18,
        networkUploadKb: patch.networkUploadKb ?? 18,
        networkDownloadKb: patch.networkDownloadKb ?? 95,
        energyScore: patch.energyScore ?? 240,
        batteryPercent: Math.max(5, (last?.batteryPercent ?? 85) - 0.1),
        batteryTempC: patch.batteryTempC ?? last?.batteryTempC ?? 33.4,
        thermalState: patch.thermalState ?? last?.thermalState ?? 'nominal',
        chargingState: 'discharging',
        networkType: patch.networkType ?? last?.networkType ?? '5G',
        networkSpeedMbps: patch.networkSpeedMbps ?? last?.networkSpeedMbps ?? 90,
        activeScreen: screen,
      };

      const triggeredAlerts = evaluatePointAlerts(nextPoint, baseMem, settings.thresholds);

      return {
        ...curr,
        metrics: [...curr.metrics, nextPoint],
        alerts: [...triggeredAlerts, ...curr.alerts].slice(0, 50),
        marks: [
          ...curr.marks,
          {
            id: `MK_${Date.now()}`,
            timestamp: nowIso,
            offsetMs,
            label: `Injected: ${kind.replace('_', ' ')}`,
            category: 'anomaly',
            note: logMsg,
          },
        ],
        logs: [
          ...curr.logs,
          {
            id: `LOG_${Date.now()}`,
            timestamp: nowIso,
            offsetMs,
            level: logLevel,
            module: 'WorkloadInjector',
            message: logMsg,
            threadId: 'main-1',
            traceId: `tr_sim_${Date.now()}`,
            sessionId: curr.sessionId,
            masked: false,
          },
        ],
      };
    }, true);
  };

  const handleAcknowledgeAlert = (alertId: string) => {
    updateActiveSession(
      (curr) => ({
        ...curr,
        alerts: curr.alerts.map((a) => (a.id === alertId ? { ...a, acknowledged: true } : a)),
      }),
      true
    );
  };

  const handleDeleteSession = async (id: string) => {
    setSessions((prev) => {
      const filtered = prev.filter((s) => s.sessionId !== id);
      if (activeSessionId === id && filtered.length > 0) {
        setActiveSessionId(filtered[0].sessionId);
      }
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(filtered));
      return filtered;
    });
    try {
      await fetch(`/api/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
    } catch {
      // ignore offline
    }
  };

  const handleSaveSettings = async (next: TelemetrySettings) => {
    const withAudit: TelemetrySettings = {
      ...next,
      auditLog: [
        {
          id: `AUD_${Date.now()}`,
          timestamp: new Date().toISOString(),
          action: 'SETTINGS_UPDATED',
          actor: 'developer@local',
          detail: `Updated thresholds (CPU ${next.thresholds.appCpuWarn}/${next.thresholds.appCpuCrit}%) & push config (${next.pushBatchSizeKb}KB/${next.pushFlushIntervalSec}s)`,
        },
        ...next.auditLog,
      ].slice(0, 40),
    };
    setSettings(withAudit);
    try {
      await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(withAudit),
      });
    } catch {
      // ignore offline
    }
  };

  const handleIngestTestMetric = async (payload: {
    appCpuPercent: number;
    appMemoryMb: number;
    fps: number;
    logMessage: string;
  }) => {
    try {
      const res = await fetch('/api/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: activeSession.sessionId,
          metric: {
            appCpuPercent: payload.appCpuPercent,
            appMemoryMb: payload.appMemoryMb,
            fps: payload.fps,
          },
          log: {
            level: 'INFO',
            module: 'RemoteAgentSDK',
            message: payload.logMessage,
          },
        }),
      });
      if (res.ok) {
        const result = (await res.json()) as { maskedFieldsCount: number };
        const refreshed = await fetch(`/api/sessions/${encodeURIComponent(activeSession.sessionId)}`);
        if (refreshed.ok) {
          const updatedSession = (await refreshed.json()) as SessionData;
          persistSession(updatedSession);
        }
        return { maskedFieldsCount: result.maskedFieldsCount };
      }
    } catch {
      // Fallback client-side sanitization
    }
    const { sanitized, maskedCount } = sanitizeTelemetryText(payload.logMessage);
    updateActiveSession((curr) => {
      const last = curr.metrics[curr.metrics.length - 1];
      const offsetMs = (last?.offsetMs ?? 0) + curr.samplingIntervalMs;
      return {
        ...curr,
        metrics: [
          ...curr.metrics,
          {
            ...(last ?? SEED_SESSIONS[0].metrics[0]),
            timestamp: new Date().toISOString(),
            offsetMs,
            appCpuPercent: payload.appCpuPercent,
            appMemoryMb: payload.appMemoryMb,
            fps: payload.fps,
          },
        ],
        logs: [
          ...curr.logs,
          {
            id: `LOG_${Date.now()}`,
            timestamp: new Date().toISOString(),
            offsetMs,
            level: 'INFO',
            module: 'RemoteAgentSDK',
            message: sanitized,
            threadId: 'agent-1',
            traceId: `tr_ing_${Date.now()}`,
            sessionId: curr.sessionId,
            masked: maskedCount > 0,
          },
        ],
      };
    });
    return { maskedFieldsCount: maskedCount };
  };

  const currentNavLabel = NAV_ITEMS.find((i) => i.id === activeTab)?.label ?? 'Overview';
  const unackAlertCount = activeSession?.alerts.filter((a) => !a.acknowledged).length ?? 0;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-slate-200 bg-white no-print">
        <div className="flex h-14 items-center px-5 border-b border-slate-200">
          <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
            MPIDP Profiler
          </span>
        </div>

        <nav className="flex-1 space-y-1 p-3 overflow-y-auto" aria-label="Primary navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center justify-between gap-2.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {item.id === 'overview' && unackAlertCount > 0 && (
                  <span className={`font-mono text-[11px] font-semibold ${active ? 'text-amber-300' : 'text-red-600'}`}>
                    {unackAlertCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 p-4 text-xs space-y-1">
          <div className="font-semibold text-slate-800 truncate">{activeSession.device.model}</div>
          <div className="text-slate-500 font-mono truncate">
            {activeSession.device.osName} {activeSession.device.osVersion} · {activeSession.application.version}
          </div>
          <div className="text-[11px] text-slate-400 font-mono">
            Push: {settings.pushBatchSizeKb}KB / {settings.pushFlushIntervalSec}s
          </div>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Top Bar (Clean 3-zone contract) */}
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 sm:px-6 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Toggle navigation menu"
              onClick={() => setMobileMenuOpen((o) => !o)}
              className="lg:hidden rounded-lg border border-slate-200 p-2 text-slate-700 hover:bg-slate-50 shrink-0"
            >
              {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>

            <div className="flex items-center gap-2 text-xs text-slate-500 truncate">
              <span className="font-semibold text-slate-900 whitespace-nowrap">MPIDP</span>
              <span aria-hidden="true">/</span>
              <span className="text-slate-700 font-medium whitespace-nowrap">{currentNavLabel}</span>
              <span aria-hidden="true" className="hidden sm:inline">/</span>
              <span className="hidden sm:inline font-mono text-slate-500 truncate">{activeSession.sessionId}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <label htmlFor="header-session-select" className="sr-only">Active monitoring session</label>
            <select
              id="header-session-select"
              value={activeSession.sessionId}
              onChange={(e) => {
                setIsStreaming(false);
                setActiveSessionId(e.target.value);
              }}
              className="hidden md:block max-w-[240px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono text-slate-800"
            >
              {sessions.map((s) => (
                <option key={s.sessionId} value={s.sessionId}>
                  {s.sessionId} · {s.application.version}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setActiveTab('reports')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              Export Report
            </button>
          </div>
        </header>

        {/* Mobile Nav Drawer */}
        {mobileMenuOpen && (
          <div className="lg:hidden border-b border-slate-200 bg-white px-4 py-3 space-y-1 no-print">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-xs font-medium whitespace-nowrap ${
                    active ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Viewport Content */}
        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
          {loading ? (
            <div className="space-y-4">
              <div className="h-10 w-64 rounded-lg bg-slate-200 animate-pulse" />
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
                {[1, 2, 3, 4].map((n) => (
                  <div key={n} className="h-24 rounded-xl bg-slate-200 animate-pulse" />
                ))}
              </div>
              <div className="h-80 rounded-xl bg-slate-200 animate-pulse" />
            </div>
          ) : (
            <>
              {activeTab === 'overview' && (
                <OverviewView
                  session={activeSession}
                  onNavigate={(tab) => setActiveTab(tab as NavTab)}
                  onAcknowledgeAlert={handleAcknowledgeAlert}
                />
              )}
              {activeTab === 'live' && (
                <LiveProfilerView
                  session={activeSession}
                  isStreaming={isStreaming}
                  onStartStream={handleStartStream}
                  onPauseStream={handlePauseStream}
                  onStopAndSave={handleStopAndSave}
                  onClearSession={handleClearSession}
                  onInjectWorkload={handleInjectWorkload}
                  onAddBookmark={handleAddBookmark}
                  onChangeSampling={handleChangeSampling}
                />
              )}
              {activeTab === 'cpu_memory' && <CpuMemoryView session={activeSession} />}
              {activeTab === 'network' && <BatteryNetworkView session={activeSession} />}
              {activeTab === 'db_hardware' && <DatabaseHardwareView session={activeSession} />}
              {activeTab === 'traces_journeys' && <TracesJourneysView session={activeSession} />}
              {activeTab === 'logs_crashes' && <UiLogsCrashesView session={activeSession} />}
              {activeTab === 'sessions' && (
                <SessionsCompareView
                  sessions={sessions}
                  activeSessionId={activeSession.sessionId}
                  onSelectSession={(id) => {
                    setIsStreaming(false);
                    setActiveSessionId(id);
                  }}
                  onDeleteSession={handleDeleteSession}
                />
              )}
              {activeTab === 'reports' && <ReportsExportView session={activeSession} sessions={sessions} />}
              {activeTab === 'settings' && (
                <SettingsDevicesView
                  devices={devices}
                  session={activeSession}
                  settings={settings}
                  onSaveSettings={handleSaveSettings}
                  onIngestTestMetric={handleIngestTestMetric}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
