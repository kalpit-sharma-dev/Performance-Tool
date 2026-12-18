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
  Monitor,
  Menu,
  Settings,
  Terminal,
  X,
} from 'lucide-react';
import { BatteryNetworkView } from './components/BatteryNetworkView';
import { CpuMemoryView } from './components/CpuMemoryView';
import { DatabaseHardwareView } from './components/DatabaseHardwareView';
import { DeviceConnectPanel } from './components/DeviceConnectPanel';
import { LiveProfilerView } from './components/LiveProfilerView';
import { DashboardsView } from './components/DashboardsView';
import { OverviewView } from './components/OverviewView';
import { PerfettoProfilerView } from './components/PerfettoProfilerView';
import { ReportsExportView } from './components/ReportsExportView';
import { SessionsCompareView } from './components/SessionsCompareView';
import { SettingsDevicesView } from './components/SettingsDevicesView';
import { TracesJourneysView } from './components/TracesJourneysView';
import { isSafeTourControl } from './lib/collectors/uiExplore';
import { TimeSeriesChart } from './components/TimeSeriesChart';
import type { AutoTourStep } from './lib/types';
import { UiLogsCrashesView } from './components/UiLogsCrashesView';
import { evaluatePointAlerts, filterSessionsByRetention, sanitizeTelemetryText } from './lib/analytics';
import { DEFAULT_SETTINGS, SEED_DEVICES } from './lib/seedSessions';
import type { DeviceInfo, MetricPoint, PerfettoTraceData, SessionAttachment, SessionData, TelemetrySettings } from './lib/types';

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
  | 'dashboards'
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
  { id: 'dashboards', label: 'Dashboards', icon: Monitor },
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
  const [sessions, setSessions] = useState<SessionData[]>([]);
  const [devices, setDevices] = useState<DeviceInfo[]>([]);
  const [deviceNotes, setDeviceNotes] = useState<string[]>([]);
  const [streamNotice, setStreamNotice] = useState<string | null>(null);
  const [settings, setSettings] = useState<TelemetrySettings>(DEFAULT_SETTINGS);
  const [activeSessionId, setActiveSessionId] = useState<string>('');
  const [isStreaming, setIsStreaming] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [captureMode, setCaptureMode] = useState<'manual' | 'auto'>(() => {
    try {
      return localStorage.getItem('mpidp.live.captureMode') === 'auto' ? 'auto' : 'manual';
    } catch {
      return 'manual';
    }
  });
  const tourForSession = useRef<string | null>(null);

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
          if (!cancelled && Array.isArray(data.sessions)) {
            const captured = data.sessions.filter((session) => session.collectionSource !== 'recorded-example');
            setSessions(captured);
            setDevices(data.devices || []);
            setDeviceNotes(Array.isArray((data as { deviceNotes?: string[] }).deviceNotes) ? (data as { deviceNotes?: string[] }).deviceNotes ?? [] : []);
            setSettings(data.settings || DEFAULT_SETTINGS);
            setActiveSessionId(captured[0]?.sessionId ?? '');
            localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(captured));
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
            if (Array.isArray(parsed)) {
              const captured = parsed.filter((session) => session.collectionSource !== 'recorded-example');
              setSessions(captured);
              setActiveSessionId(captured[0]?.sessionId ?? '');
            }
          }
        } catch {
          // Leave the dashboard empty until the API is reachable.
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

  useEffect(() => {
    try {
      localStorage.setItem('mpidp.live.captureMode', captureMode);
    } catch {
      // The mode still applies for this page even if storage is blocked.
    }
    if (!activeSessionId || !isStreaming) return;
    void fetch('/api/profile/mode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: activeSessionId, captureMode }),
    });
  }, [captureMode, activeSessionId, isStreaming]);

  useEffect(() => {
    if (!isStreaming || captureMode !== 'auto' || !activeSessionId) return;
    if (tourForSession.current === activeSessionId) return;
    tourForSession.current = activeSessionId;
    let cancelled = false;
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const run = async () => {
      const steps: AutoTourStep[] = [];
      try {
      for (let wait = 0; wait < 40 && !cancelled; wait += 1) {
        const current = sessionsRef.current.find((session) => session.sessionId === activeSessionId);
        if ((current?.metrics.length ?? 0) >= 3) break;
        await sleep(250);
      }
      for (const item of NAV_ITEMS) {
        if (cancelled) return;
        if (item.id === 'live') continue;
        const started = performance.now();
        setActiveTab(item.id);
        let page: Element | null = null;
        for (let attempt = 0; attempt < 40; attempt += 1) {
          await sleep(50);
          page = document.querySelector(`[data-page="${item.id}"]`);
          if (page && (page.textContent?.trim().length ?? 0) > 20) break;
        }
        const renderMs = Math.round(performance.now() - started);
        steps.push({
          screen: item.label,
          action: `open ${item.label}`,
          durationMs: renderMs,
          ok: Boolean(page),
          detail: page ? `Shown in ${renderMs} ms.` : 'The screen did not render.',
        });
        const buttons = page ? [...page.querySelectorAll('button')].filter((button) => button.closest('[data-page]') === page) : [];
        const tabs = buttons.filter((button) => button.getAttribute('role') === 'tab' && isSafeTourControl(button.textContent ?? '') && !button.disabled);
        const controls = buttons.filter((button) => button.getAttribute('role') !== 'tab' && isSafeTourControl(button.textContent ?? '') && !button.disabled);
        let clicked = 0;
        for (const button of [...tabs, ...controls.slice(0, 8)]) {
          if (cancelled) return;
          const label = (button.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
          const clickStarted = performance.now();
          try {
            button.click();
          } catch {
            steps.push({
              screen: item.label,
              action: `click ${label}`,
              durationMs: Math.round(performance.now() - clickStarted),
              ok: false,
              detail: `${label} threw while the tour clicked it.`,
            });
            continue;
          }
          const clickMs = Math.round(performance.now() - clickStarted);
          clicked += 1;
          await sleep(button.getAttribute('role') === 'tab' ? 180 : 120);
          steps.push({
            screen: item.label,
            action: button.getAttribute('role') === 'tab' ? `section ${label}` : `click ${label}`,
            durationMs: clickMs,
            ok: true,
            detail: `${label} responded in ${clickMs} ms.`,
          });
        }
        const openStep = steps.find((step) => step.screen === item.label && step.action === `open ${item.label}`);
        if (openStep && page) openStep.detail = `Shown in ${renderMs} ms. Exercised ${clicked} control${clicked === 1 ? '' : 's'}.`;
      }
      } finally {
        if (!cancelled) setActiveTab('live');
      }
      if (cancelled) return;
      try {
        const res = await fetch(`/api/sessions/${activeSessionId}/auto-tour`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ steps }),
        });
        const body = (await res.json()) as SessionData & { error?: string };
        if (res.ok) {
          setSessions((prev) =>
            prev.map((session) => (session.sessionId === body.sessionId ? { ...session, autoTour: body.autoTour } : session))
          );
        }
      } catch {
        setStreamNotice('The screen tour finished, but the results were not saved.');
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [isStreaming, captureMode, activeSessionId]);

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

  const handleAcknowledgeAlert = (alertId: string) => {
    updateActiveSession(
      (curr) => ({
        ...curr,
        alerts: curr.alerts.map((a) => (a.id === alertId ? { ...a, acknowledged: true } : a)),
      }),
      true
    );
  };

  const handleDeleteSessions = async (ids: string[]) => {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return;
    const removingActive = unique.includes(activeSessionId);
    for (const id of unique) {
      const target = sessionsRef.current.find((session) => session.sessionId === id);
      if (!target?.collector) continue;
      try {
        await fetch('/api/profile/stop', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: id }),
        });
      } catch {
        // The delete still removes the saved files.
      }
    }
    if (removingActive) setIsStreaming(false);
    const remaining = sessionsRef.current.filter((session) => !unique.includes(session.sessionId));
    if (removingActive) setActiveSessionId(remaining[0]?.sessionId ?? '');
    setSessions(remaining);
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(remaining));
    } catch {
      // ignore quota
    }
    for (const id of unique) {
      try {
        await fetch(`/api/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
      } catch {
        // ignore offline
      }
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
          captureMode,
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

    const transport = activeSession.collector?.transport;
    if ((transport !== 'adb' && transport !== 'ios') || !activeSession.collector?.serial) {
      return {
        ok: false,
        message:
          kind === 'screenshot'
            ? 'Screenshots are taken from a connected Android or iPhone session. This session has no device collector, so nothing was saved.'
            : 'A system trace is captured from a connected Android or iPhone session. This session has no device collector, so nothing was generated.',
      };
    }

    try {
      const res = await fetch(kind === 'screenshot' ? '/api/profile/screenshot' : '/api/profile/trace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: activeSession.sessionId }),
      });
      const body = (await res.json()) as { error?: string; bytes?: number; file?: string; attachment?: SessionAttachment };
      if (!res.ok) return { ok: false, message: body.error || 'Device capture failed' };
      if (body.attachment) {
        const attachment = body.attachment;
        updateActiveSession(
          (curr) => ({
            ...curr,
            attachments: [...(curr.attachments ?? []).filter((item) => item.file !== attachment.file), attachment],
          }),
          false
        );
      }
      const label = kind === 'screenshot' ? 'screenshot' : 'Perfetto trace';
      return {
        ok: true,
        message: `Saved ${label} ${body.file} (${body.bytes} bytes) from ${activeSession.collector.serial}.`,
      };
    } catch {
      return { ok: false, message: 'Profiler API is unreachable.' };
    }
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
        <div className="px-5 py-4 border-b border-slate-200">
          <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-blue-700">MPIDP</div>
          <div className="mt-0.5 text-sm font-bold leading-snug tracking-tight text-slate-900">
            Mobile Performance Intelligence
          </div>
          <div className="text-[11px] text-slate-500">Diagnostics Platform</div>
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
              <span className="font-semibold text-slate-900 whitespace-nowrap" title="Mobile Performance Intelligence & Diagnostics Platform">MPIDP</span>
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
            <div className="px-3 pb-2">
              <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-blue-700">MPIDP</div>
              <div className="text-sm font-bold text-slate-900">Mobile Performance Intelligence</div>
            </div>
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

        {isStreaming && captureMode === 'auto' && activeTab !== 'live' && activeSession && (
          <div className="border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
            <div className="mx-auto max-w-[1440px]">
              <p className="text-xs font-semibold text-slate-900">
                Live capture is running · {activeSession.metrics.length} sample{activeSession.metrics.length === 1 ? '' : 's'}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500">The automatic tour is visiting the other screens. The graph keeps the samples that have arrived.</p>
              <div className="mt-2">
                <TimeSeriesChart
                  title="Live capture"
                  unit="mixed"
                  independentScale
                  offsets={activeSession.metrics.map((point) => point.offsetMs)}
                  series={[
                    { label: 'App CPU', color: '#2563EB', values: activeSession.metrics.map((point) => point.appCpuPercent) },
                    { label: 'Memory', color: '#7C3AED', values: activeSession.metrics.map((point) => point.appMemoryMb) },
                    { label: 'FPS', color: '#059669', values: activeSession.metrics.map((point) => point.fps) },
                  ]}
                />
              </div>
            </div>
          </div>
        )}

        {/* Viewport Content */}
        <main data-page={activeTab} className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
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
            activeTab === 'live' ? (
              <DeviceConnectPanel samplingMode={settings.samplingMode} captureMode={captureMode} onCaptureMode={setCaptureMode} onSessionReady={adoptMeasuredSession} />
            ) : (
              <div className="rounded-xl border border-slate-200 bg-white p-8 text-sm text-slate-600 space-y-3">
                <p>No sessions yet. The phone can already be connected. Start the profile from Live Monitor.</p>
                <button
                  type="button"
                  onClick={() => setActiveTab('live')}
                  className="inline-flex items-center rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                >
                  Open Live Monitor
                </button>
              </div>
            )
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
              {activeTab === 'dashboards' && <DashboardsView session={activeSession} />}
              {activeTab === 'live' && (
                <LiveProfilerView
                  session={activeSession}
                  devices={deviceMatrix}
                  deviceNotes={deviceNotes}
                  streamNotice={streamNotice}
                  disableScreenshots={settings.disableScreenshots}
                  isStreaming={isStreaming}
                  samplingMode={settings.samplingMode}
                  captureMode={captureMode}
                  onCaptureMode={setCaptureMode}
                  onStartStream={handleStartStream}
                  onPauseStream={handlePauseStream}
                  onStopAndSave={handleStopAndSave}
                  onClearSession={handleClearSession}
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
                  onDeleteSessions={(ids) => void handleDeleteSessions(ids)}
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
