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
  Layers,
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
import { PerfettoProfilerView } from './components/PerfettoProfilerView';
import { ReportsExportView } from './components/ReportsExportView';
import { SessionsCompareView } from './components/SessionsCompareView';
import { SettingsDevicesView } from './components/SettingsDevicesView';
import { TracesJourneysView } from './components/TracesJourneysView';
import { UiLogsCrashesView } from './components/UiLogsCrashesView';
import { evaluatePointAlerts, filterSessionsByRetention, sanitizeTelemetryText } from './lib/analytics';
import { generatePerfettoTraceForScenario } from './lib/perfetto';
import { DEFAULT_SETTINGS, SEED_DEVICES, SEED_SESSIONS } from './lib/seedSessions';
import type { DeviceInfo, MetricPoint, PerfettoTraceData, SessionData, TelemetrySettings } from './lib/types';

function ingestPoint(
  last: MetricPoint | undefined,
  offsetMs: number,
  payload: { appCpuPercent: number; appMemoryMb: number; fps: number }
): MetricPoint {
  return {
    timestamp: new Date().toISOString(),
    offsetMs,
    appCpuPercent: payload.appCpuPercent,
    deviceCpuPercent: last?.deviceCpuPercent ?? null,
    threads: last?.threads ?? null,
    appMemoryMb: payload.appMemoryMb,
    deviceMemoryMb: last?.deviceMemoryMb ?? null,
    dalvikMemoryMb: last?.dalvikMemoryMb ?? null,
    nativeMemoryMb: last?.nativeMemoryMb ?? null,
    heapUsedMb: last?.heapUsedMb ?? null,
    heapAllocatedMb: last?.heapAllocatedMb ?? null,
    gcCount: last?.gcCount ?? null,
    gcPauseMs: last?.gcPauseMs ?? null,
    fps: payload.fps,
    renderJanks: last?.renderJanks ?? 0,
    layoutMeasureMs: last?.layoutMeasureMs ?? null,
    drawTimeMs: last?.drawTimeMs ?? null,
    inputEventsMs: last?.inputEventsMs ?? null,
    animationsMs: last?.animationsMs ?? null,
    networkUploadKb: last?.networkUploadKb ?? null,
    networkDownloadKb: last?.networkDownloadKb ?? null,
    energyScore: last?.energyScore ?? null,
    batteryPercent: last?.batteryPercent ?? null,
    batteryTempC: last?.batteryTempC ?? null,
    thermalState: last?.thermalState ?? null,
    chargingState: last?.chargingState ?? null,
    networkType: last?.networkType ?? null,
    networkSpeedMbps: last?.networkSpeedMbps ?? null,
    activeScreen: last?.activeScreen ?? 'Unknown',
  };
}

type NavTab =
  | 'overview'
  | 'live'
  | 'cpu_memory'
  | 'network'
  | 'db_hardware'
  | 'traces_journeys'
  | 'perfetto'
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
  { id: 'perfetto', label: 'Perfetto Trace', icon: Layers },
  { id: 'logs_crashes', label: 'UI, Logs & Crashes', icon: Terminal },
  { id: 'sessions', label: 'Sessions & Compare', icon: FolderClock },
  { id: 'reports', label: 'Reports & Export', icon: FileText },
  { id: 'settings', label: 'Devices & Settings', icon: Settings },
];

const LOCAL_STORAGE_KEY = 'mpidp_sessions_cache_v1';

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [sessions, setSessions] = useState<SessionData[]>(SEED_SESSIONS);
  const [devices, setDevices] = useState<DeviceInfo[]>([]);
  const [deviceNotes, setDeviceNotes] = useState<string[]>([]);
  const [streamNotice, setStreamNotice] = useState<string | null>(null);
  const [settings, setSettings] = useState<TelemetrySettings>(DEFAULT_SETTINGS);
  const [activeSessionId, setActiveSessionId] = useState<string>(SEED_SESSIONS[0].sessionId);
  const [isStreaming, setIsStreaming] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);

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
            setDevices(data.devices || []);
            setDeviceNotes(Array.isArray((data as { deviceNotes?: string[] }).deviceNotes) ? (data as { deviceNotes?: string[] }).deviceNotes ?? [] : []);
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

  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const pollMs = Math.max(
    250,
    sessions.find((session) => session.sessionId === activeSessionId)?.samplingIntervalMs ?? 1000
  );

  // Pull measured samples from the collector. Recorded examples are not extended with invented points.
  useEffect(() => {
    if (!isStreaming) return;
    let cancelled = false;
    const pull = async () => {
      const current = sessionsRef.current.find((session) => session.sessionId === activeSessionId);
      const source = current?.collectionSource;
      if (source !== 'adb' && source !== 'ios' && source !== 'capture-replay') return;
      try {
        const res = await fetch(`/api/sessions/${encodeURIComponent(activeSessionId)}`);
        if (!res.ok || cancelled) return;
        const updated = (await res.json()) as SessionData;
        if (cancelled) return;
        setSessions((prev) => prev.map((session) => (session.sessionId === updated.sessionId ? updated : session)));
      } catch {
        // Keep the last samples already on screen.
      }
    };
    void pull();
    const timer = setInterval(() => {
      void pull();
    }, pollMs);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [isStreaming, activeSessionId, pollMs]);

  const adoptMeasuredSession = useCallback((session: SessionData) => {
    for (const item of sessionsRef.current) {
      if (item.sessionId !== session.sessionId && item.collector && item.status === 'running') {
        void fetch('/api/profile/pause', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: item.sessionId }),
        });
      }
    }
    setStreamNotice(null);
    setSessions((prev) => {
      const next = [session, ...prev.filter((item) => item.sessionId !== session.sessionId)];
      try {
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore quota
      }
      return next;
    });
    setActiveSessionId(session.sessionId);
    setIsStreaming(session.status === 'running');
    setActiveTab('live');
  }, []);

  const handleStartStream = async () => {
    const source = activeSession?.collectionSource;
    if (source !== 'adb' && source !== 'ios' && source !== 'capture-replay') {
      setStreamNotice('This session is a recorded example. Connect a device or replay the sample capture to collect CPU, memory, FPS, and render timings.');
      return;
    }
    try {
      const res = await fetch('/api/profile/resume', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: activeSession.sessionId }),
      });
      const body = (await res.json()) as SessionData & { error?: string };
      if (!res.ok) {
        setStreamNotice(body.error || 'Could not resume profiling');
        return;
      }
      setStreamNotice(null);
      setSessions((prev) => prev.map((session) => (session.sessionId === body.sessionId ? body : session)));
      setIsStreaming(true);
    } catch {
      setStreamNotice('Profiler API is unreachable.');
    }
  };

  const handlePauseStream = async () => {
    if (!activeSession?.collector) {
      setIsStreaming(false);
      updateActiveSession((curr) => ({ ...curr, status: 'paused' }), true);
      return;
    }
    try {
      const res = await fetch('/api/profile/pause', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: activeSession.sessionId }),
      });
      const body = (await res.json()) as SessionData & { error?: string };
      if (!res.ok) {
        setStreamNotice(body.error || 'Could not pause profiling');
        return;
      }
      setSessions((prev) => prev.map((session) => (session.sessionId === body.sessionId ? body : session)));
      setIsStreaming(false);
    } catch {
      setStreamNotice('Profiler API is unreachable.');
    }
  };

  const handleStopAndSave = async () => {
    if (!activeSession?.collector) {
      setIsStreaming(false);
      updateActiveSession(
        (curr) => ({
          ...curr,
          status: 'completed',
          endTime: new Date().toISOString(),
        }),
        true
      );
      return;
    }
    try {
      const res = await fetch('/api/profile/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: activeSession.sessionId }),
      });
      const body = (await res.json()) as SessionData & { error?: string };
      if (!res.ok) {
        setStreamNotice(body.error || 'Could not stop profiling');
        return;
      }
      setSessions((prev) => prev.map((session) => (session.sessionId === body.sessionId ? body : session)));
      setIsStreaming(false);
    } catch {
      setStreamNotice('Profiler API is unreachable.');
    }
  };

  const handleClearSession = async () => {
    if (activeSession?.collector && (isStreaming || activeSession.status === 'running')) {
      try {
        const res = await fetch('/api/profile/pause', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: activeSession.sessionId }),
        });
        if (!res.ok) {
          setStreamNotice('Pause the profile before clearing samples.');
          return;
        }
      } catch {
        setStreamNotice('Profiler API is unreachable.');
        return;
      }
    }
    setIsStreaming(false);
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
    setSettings((prev) => {
      const next = { ...prev, samplingMode: mode };
      void fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(next),
      });
      return next;
    });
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
    if (activeSession?.collector) {
      setStreamNotice('Scenario buttons are for recorded examples. A connected or replay session keeps the measured samples.');
      return;
    }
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
    const target = sessionsRef.current.find((session) => session.sessionId === id);
    if (target?.collector) {
      try {
        await fetch('/api/profile/stop', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: id }),
        });
      } catch {
        // The delete still removes the saved files.
      }
      if (activeSessionId === id) setIsStreaming(false);
    }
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
      if (!res.ok) {
        const rejected = (await res.json().catch(() => null)) as { error?: string } | null;
        setStreamNotice(rejected?.error || 'Ingest was rejected');
        return { maskedFieldsCount: 0 };
      }
      const result = (await res.json()) as { maskedFieldsCount: number };
      const refreshed = await fetch(`/api/sessions/${encodeURIComponent(activeSession.sessionId)}`);
      if (refreshed.ok) {
        const updatedSession = (await refreshed.json()) as SessionData;
        persistSession(updatedSession);
      }
      return { maskedFieldsCount: result.maskedFieldsCount };
    } catch {
      // Offline only: keep the sample the user typed. Do not copy a demo session.
    }
    const masked = settings.maskSensitiveData
      ? sanitizeTelemetryText(payload.logMessage)
      : { sanitized: payload.logMessage, maskedCount: 0 };
    const { sanitized, maskedCount } = masked;
    updateActiveSession((curr) => {
      const last = curr.metrics[curr.metrics.length - 1];
      const offsetMs = (last?.offsetMs ?? 0) + curr.samplingIntervalMs;
      return {
        ...curr,
        metrics: [
          ...curr.metrics,
          ingestPoint(last, offsetMs, payload),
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

  const handleCreateSession = async (payload: {
    name: string;
    deviceId: string;
    appName: string;
    packageName: string;
    version: string;
    categories: string[];
    authorizedConsent: boolean;
  }) => {
    const selectedDevice = devices.find((d) => d.deviceId === payload.deviceId);
    if (!selectedDevice?.connected) {
      setStreamNotice('That device is not connected. Plug in a phone and refresh devices, or replay the sample capture.');
      return false;
    }
    try {
      const res = await fetch('/api/profile/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platform: selectedDevice.osName === 'iOS' ? 'ios' : 'android',
          serial: selectedDevice.deviceId,
          packageName: payload.packageName,
          appName: payload.appName,
          version: payload.version,
          name: payload.name,
          categories: payload.categories,
          authorizedConsent: payload.authorizedConsent,
          samplingMode: settings.samplingMode,
        }),
      });
      const body = (await res.json()) as SessionData & { error?: string };
      if (!res.ok) {
        setStreamNotice(body.error || 'Could not start profiling');
        return false;
      }
      adoptMeasuredSession(body);
      return true;
    } catch {
      setStreamNotice('Profiler API is unreachable.');
      return false;
    }
  };

  const handleCaptureArtifact = async (kind: 'screenshot' | 'system_trace'): Promise<{ ok: boolean; message: string }> => {
    if (kind === 'screenshot' && settings.disableScreenshots) {
      return {
        ok: false,
        message: 'Blocked by privacy policy: screenshot capture is disabled in Settings.',
      };
    }

    if (activeSession.collector?.transport === 'adb') {
      try {
        const res = await fetch(kind === 'screenshot' ? '/api/profile/screenshot' : '/api/profile/trace', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: activeSession.sessionId }),
        });
        const body = (await res.json()) as { error?: string; bytes?: number; file?: string };
        if (!res.ok) return { ok: false, message: body.error || 'Device capture failed' };
        const label = kind === 'screenshot' ? 'screenshot' : 'Perfetto trace';
        return {
          ok: true,
          message: `Saved ${label} ${body.file} (${body.bytes} bytes) from ${activeSession.collector.serial}.`,
        };
      } catch {
        return { ok: false, message: 'Profiler API is unreachable.' };
      }
    }

    if (kind === 'system_trace' && activeSession.collectionSource === 'capture-replay') {
      return {
        ok: false,
        message: 'Frame timings in this replay were parsed from gfxinfo. A Perfetto file is captured from a connected Android device.',
      };
    }

    const nowIso = new Date().toISOString();
    const last = activeSession.metrics[activeSession.metrics.length - 1];
    const offsetMs = last?.offsetMs ?? 0;

    if (kind === 'system_trace') {
      const freshTrace = generatePerfettoTraceForScenario(
        activeSession.device,
        'All Scenarios (Full Capture)',
        activeSession.application.packageName,
        activeSession.application.version
      );
      updateActiveSession(
        (curr) => ({
          ...curr,
          perfettoTrace: freshTrace,
          marks: [
            ...curr.marks,
            {
              id: `MK_${Date.now()}`,
              timestamp: nowIso,
              offsetMs,
              label:
                curr.device.osName === 'iOS'
                  ? 'Captured iOS os_signpost + MetricKit Trace'
                  : 'Captured Perfetto System Trace',
              category: 'snapshot',
              note: `${freshTrace.engine} (${freshTrace.threadSlices.length} slices, ${freshTrace.frameTimeline.length} frames)`,
            },
          ],
          logs: [
            ...curr.logs,
            {
              id: `LOG_${Date.now()}`,
              timestamp: nowIso,
              offsetMs,
              level: 'INFO',
              module: curr.device.osName === 'iOS' ? 'InstrumentsBridge' : 'PerfettoTraced',
              message: `Captured full ${freshTrace.engine} trace (${freshTrace.traceId}) at offset ${offsetMs}ms`,
              threadId: 'tracer-1',
              traceId: freshTrace.traceId,
              sessionId: curr.sessionId,
              masked: false,
            },
          ],
        }),
        true
      );
      setActiveTab('perfetto');
      return {
        ok: true,
        message: `Opened an illustrated ${freshTrace.engine} model (${freshTrace.traceId}). It is not a capture from a connected device.`,
      };
    }

    updateActiveSession(
      (curr) => ({
        ...curr,
        marks: [
          ...curr.marks,
          {
            id: `MK_${Date.now()}`,
            timestamp: nowIso,
            offsetMs,
            label: `Diagnostic Screenshot (${last?.activeScreen ?? 'Viewport'})`,
            category: 'snapshot',
            note: last
              ? `Screenshot marker at ${last.fps} FPS / ${last.appMemoryMb.toFixed(1)} MB PSS.`
              : 'Screenshot marker. No sample was available for FPS or memory.',
          },
        ],
      }),
      true
    );
    return {
      ok: true,
      message: `Saved diagnostic screenshot marker at ${last?.activeScreen ?? 'Viewport'} (${offsetMs}ms).`,
    };
  };

  const handleUpdatePerfettoTrace = (nextTrace: PerfettoTraceData) => {
    updateActiveSession(
      (curr) => ({
        ...curr,
        perfettoTrace: nextTrace,
      }),
      true
    );
  };

  const handleApplyRetention = async (retentionDays: number): Promise<{ purgedIds: string[]; keptCount: number }> => {
    setSettings((prev) => ({ ...prev, retentionDays }));
    try {
      const res = await fetch('/api/retention/purge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ retentionDays }),
      });
      if (res.ok) {
        const result = (await res.json()) as {
          purgedIds: string[];
          keptCount: number;
          auditLog?: TelemetrySettings['auditLog'];
        };
        const { kept } = filterSessionsByRetention(sessions, retentionDays);
        setSessions(kept);
        setIsStreaming(false);
        if (kept.length === 0) {
          setActiveSessionId('');
        } else if (!kept.some((s) => s.sessionId === activeSessionId)) {
          setActiveSessionId(kept[0].sessionId);
        }
        if (result.auditLog) {
          setSettings((prev) => ({ ...prev, auditLog: result.auditLog ?? prev.auditLog }));
        }
        return { purgedIds: result.purgedIds, keptCount: result.keptCount };
      }
    } catch {
      // Offline fallback below
    }

    const { kept, purgedIds } = filterSessionsByRetention(sessions, retentionDays);
    setSessions(kept);
    setIsStreaming(false);
    if (kept.length === 0) {
      setActiveSessionId('');
    } else if (!kept.some((s) => s.sessionId === activeSessionId)) {
      setActiveSessionId(kept[0].sessionId);
    }
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(kept));
    } catch {
      // ignore
    }
    return { purgedIds, keptCount: kept.length };
  };

  const deviceMatrix = useMemo(() => {
    const map = new Map<string, DeviceInfo>();
    for (const session of sessions) {
      map.set(session.device.deviceId, { ...session.device, connected: false });
    }
    for (const device of devices) map.set(device.deviceId, device);
    return [...map.values()];
  }, [sessions, devices]);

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
          <div className="font-semibold text-slate-800 truncate">{sessions.length === 0 ? 'No session' : activeSession.device.model}</div>
          <div className="text-slate-500 font-mono truncate">
            {sessions.length === 0
              ? 'Start a profile or replay a sample capture'
              : `${activeSession.device.osName} ${activeSession.device.osVersion} · ${activeSession.application.version}`}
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
              <span className="hidden sm:inline font-mono text-slate-500 truncate">{sessions.length === 0 ? '—' : activeSession.sessionId}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <label htmlFor="header-session-select" className="sr-only">Active monitoring session</label>
            <select
              id="header-session-select"
              value={sessions.length === 0 ? '' : activeSession.sessionId}
              onChange={(e) => {
                const nextId = e.target.value;
                if (sessions.length === 0) return;
                const leaving = sessions.find((session) => session.sessionId === activeSession.sessionId);
                if (leaving?.collector && (isStreaming || leaving.status === 'running') && leaving.sessionId !== nextId) {
                  void fetch('/api/profile/pause', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ sessionId: leaving.sessionId }),
                  });
                }
                setIsStreaming(false);
                setActiveSessionId(nextId);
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
          ) : sessions.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-sm text-slate-600">
              No sessions remain. Start a device profile or replay a sample capture from Live Monitor.
            </div>
          ) : (
            <>
              {activeTab === 'overview' && (
                <OverviewView
                  session={activeSession}
                  scoreWeights={settings.scoreWeights}
                  onNavigate={(tab) => setActiveTab(tab as NavTab)}
                  onAcknowledgeAlert={handleAcknowledgeAlert}
                />
              )}
              {activeTab === 'live' && (
                <LiveProfilerView
                  session={activeSession}
                  devices={deviceMatrix}
                  deviceNotes={deviceNotes}
                  streamNotice={streamNotice}
                  disableScreenshots={settings.disableScreenshots}
                  isStreaming={isStreaming}
                  samplingMode={settings.samplingMode}
                  onStartStream={handleStartStream}
                  onPauseStream={handlePauseStream}
                  onStopAndSave={handleStopAndSave}
                  onClearSession={handleClearSession}
                  onInjectWorkload={handleInjectWorkload}
                  onAddBookmark={handleAddBookmark}
                  onChangeSampling={handleChangeSampling}
                  onCreateSession={handleCreateSession}
                  onCaptureArtifact={handleCaptureArtifact}
                  onSessionReady={adoptMeasuredSession}
                />
              )}
              {activeTab === 'cpu_memory' && <CpuMemoryView session={activeSession} />}
              {activeTab === 'network' && <BatteryNetworkView session={activeSession} />}
              {activeTab === 'db_hardware' && <DatabaseHardwareView session={activeSession} />}
              {activeTab === 'traces_journeys' && <TracesJourneysView session={activeSession} />}
              {activeTab === 'perfetto' && (
                <PerfettoProfilerView
                  session={activeSession}
                  onUpdatePerfettoTrace={handleUpdatePerfettoTrace}
                />
              )}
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
              {activeTab === 'reports' && (
                <ReportsExportView
                  session={activeSession}
                  sessions={sessions}
                  encryptLocalExports={settings.encryptLocalExports}
                />
              )}
              {activeTab === 'settings' && (
                <SettingsDevicesView
                  devices={deviceMatrix}
                  session={activeSession}
                  settings={settings}
                  onSaveSettings={handleSaveSettings}
                  onApplyRetention={handleApplyRetention}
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
