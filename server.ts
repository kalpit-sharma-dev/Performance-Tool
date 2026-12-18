import express from 'express';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { DEFAULT_SETTINGS, SEED_DEVICES, SEED_SESSIONS } from './src/lib/seedSessions';
import {
  computePercentiles,
  correlateIncidentTimeline,
  detectMemoryLeak,
  evaluateSdkBudgets,
  filterSessionsByRetention,
  sanitizeTelemetryText,
} from './src/lib/analytics';
import type { LogEntry, MetricPoint, SessionData, TelemetrySettings } from './src/lib/types';

const PORT = Number(process.env.PORT || 3000);
const DATA_ROOT = path.resolve(process.cwd(), 'data', 'MobilePerformanceTool');
const SESSIONS_DIR = path.join(DATA_ROOT, 'sessions');
const CONFIG_DIR = path.join(DATA_ROOT, 'config');
const SETTINGS_PATH = path.join(CONFIG_DIR, 'settings.json');

function ensureStorageReady(): void {
  fs.mkdirSync(SESSIONS_DIR, { recursive: true });
  fs.mkdirSync(CONFIG_DIR, { recursive: true });

  if (!fs.existsSync(SETTINGS_PATH)) {
    fs.writeFileSync(SETTINGS_PATH, JSON.stringify(DEFAULT_SETTINGS, null, 2), 'utf-8');
  }

  const seedMarker = path.join(CONFIG_DIR, '.seeded_v2');
  const existing = fs.readdirSync(SESSIONS_DIR).filter((name) => !name.startsWith('.'));
  if (existing.length === 0 || !fs.existsSync(seedMarker)) {
    for (const session of SEED_SESSIONS) {
      const targetDir = path.join(SESSIONS_DIR, session.sessionId.replace(/[^a-zA-Z0-9_-]/g, '_'));
      if (!fs.existsSync(targetDir)) {
        writeSessionToDisk(session);
      }
    }
    fs.writeFileSync(seedMarker, new Date().toISOString(), 'utf-8');
  }
}

function backfillSessionFromSeed(parsed: SessionData): SessionData {
  const seedMatch = SEED_SESSIONS.find((s) => s.sessionId === parsed.sessionId);
  if (seedMatch) {
    parsed.authorizedConsent ??= seedMatch.authorizedConsent;
    parsed.selectedCategories ??= seedMatch.selectedCategories;
    parsed.storageSummary ??= seedMatch.storageSummary;
    parsed.dbQueries ??= seedMatch.dbQueries;
    parsed.hardwareInteractions ??= seedMatch.hardwareInteractions;
    parsed.userJourneys ??= seedMatch.userJourneys;
    parsed.distributedTraces ??= seedMatch.distributedTraces;
    parsed.perfettoTrace ??= seedMatch.perfettoTrace;
    parsed.threadSamples ??= seedMatch.threadSamples;
    parsed.flameFrames ??= seedMatch.flameFrames;
    parsed.memoryByComponent ??= seedMatch.memoryByComponent;
    parsed.lifecycleEvents ??= seedMatch.lifecycleEvents;
    parsed.systemEvents ??= seedMatch.systemEvents;
    parsed.device.batteryHealthPct ??= seedMatch.device.batteryHealthPct;
    parsed.device.batteryCapacityMah ??= seedMatch.device.batteryCapacityMah;
    parsed.device.uptimeSeconds ??= seedMatch.device.uptimeSeconds;
    parsed.application.crashFreeSessionsPct ??= seedMatch.application.crashFreeSessionsPct;
    parsed.application.crashFreeUsersPct ??= seedMatch.application.crashFreeUsersPct;
    if (Array.isArray(parsed.crashes) && Array.isArray(seedMatch.crashes)) {
      parsed.crashes = parsed.crashes.map((c, idx) => ({
        ...seedMatch.crashes[idx],
        ...c,
        symbolicated: c.symbolicated ?? seedMatch.crashes[idx]?.symbolicated,
        symbolFile: c.symbolFile ?? seedMatch.crashes[idx]?.symbolFile,
      }));
    }
  }
  return parsed;
}

function writeSessionToDisk(session: SessionData): void {
  const safeId = session.sessionId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const dir = path.join(SESSIONS_DIR, safeId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'session.json'), JSON.stringify(session, null, 2), 'utf-8');

  // Section 9 local structured JSON artifacts
  fs.writeFileSync(path.join(dir, 'device_info.json'), JSON.stringify(session.device, null, 2), 'utf-8');
  fs.writeFileSync(path.join(dir, 'app_info.json'), JSON.stringify(session.application, null, 2), 'utf-8');
  fs.writeFileSync(
    path.join(dir, 'cpu_metrics.json'),
    JSON.stringify(
      {
        samples: session.metrics.map((m) => ({
          timestamp: m.timestamp,
          offsetMs: m.offsetMs,
          appCpuPercent: m.appCpuPercent,
          deviceCpuPercent: m.deviceCpuPercent,
          threads: m.threads,
        })),
        hotspots: session.cpuHotspots,
        threadSamples: session.threadSamples ?? [],
        flameFrames: session.flameFrames ?? [],
      },
      null,
      2
    ),
    'utf-8'
  );
  fs.writeFileSync(
    path.join(dir, 'memory_metrics.json'),
    JSON.stringify(
      {
        samples: session.metrics.map((m) => ({
          timestamp: m.timestamp,
          offsetMs: m.offsetMs,
          appMemoryMb: m.appMemoryMb,
          deviceMemoryMb: m.deviceMemoryMb,
          dalvikMemoryMb: m.dalvikMemoryMb,
          nativeMemoryMb: m.nativeMemoryMb,
          heapUsedMb: m.heapUsedMb,
          heapAllocatedMb: m.heapAllocatedMb,
          gcCount: m.gcCount,
          gcPauseMs: m.gcPauseMs,
        })),
        memoryByComponent: session.memoryByComponent ?? [],
      },
      null,
      2
    ),
    'utf-8'
  );
  fs.writeFileSync(
    path.join(dir, 'battery_metrics.json'),
    JSON.stringify(
      session.metrics.map((m) => ({
        timestamp: m.timestamp,
        offsetMs: m.offsetMs,
        batteryPercent: m.batteryPercent,
        batteryTempC: m.batteryTempC,
        thermalState: m.thermalState,
        chargingState: m.chargingState,
        energyScore: m.energyScore,
      })),
      null,
      2
    ),
    'utf-8'
  );
  fs.writeFileSync(
    path.join(dir, 'network_metrics.json'),
    JSON.stringify(
      {
        throughput: session.metrics.map((m) => ({
          timestamp: m.timestamp,
          offsetMs: m.offsetMs,
          networkType: m.networkType,
          networkSpeedMbps: m.networkSpeedMbps,
          networkUploadKb: m.networkUploadKb,
          networkDownloadKb: m.networkDownloadKb,
        })),
        apis: session.apis,
      },
      null,
      2
    ),
    'utf-8'
  );
  fs.writeFileSync(
    path.join(dir, 'ui_metrics.json'),
    JSON.stringify(
      {
        frames: session.metrics.map((m) => ({
          timestamp: m.timestamp,
          offsetMs: m.offsetMs,
          fps: m.fps,
          renderJanks: m.renderJanks,
          layoutMeasureMs: m.layoutMeasureMs,
          drawTimeMs: m.drawTimeMs,
          inputEventsMs: m.inputEventsMs,
          animationsMs: m.animationsMs,
          activeScreen: m.activeScreen,
        })),
        screens: session.screens,
      },
      null,
      2
    ),
    'utf-8'
  );
  fs.writeFileSync(
    path.join(dir, 'storage_metrics.json'),
    JSON.stringify({ summary: session.storageSummary ?? null, dbQueries: session.dbQueries ?? [] }, null, 2),
    'utf-8'
  );
  fs.writeFileSync(path.join(dir, 'logs.json'), JSON.stringify(session.logs, null, 2), 'utf-8');
  fs.writeFileSync(path.join(dir, 'errors.json'), JSON.stringify(session.alerts, null, 2), 'utf-8');
  fs.writeFileSync(path.join(dir, 'crashes.json'), JSON.stringify(session.crashes, null, 2), 'utf-8');
  fs.writeFileSync(
    path.join(dir, 'traces.json'),
    JSON.stringify(
      { userJourneys: session.userJourneys ?? [], distributedTraces: session.distributedTraces ?? [], perfettoTrace: session.perfettoTrace ?? null },
      null,
      2
    ),
    'utf-8'
  );
  fs.writeFileSync(
    path.join(dir, 'events.json'),
    JSON.stringify(
      {
        marks: session.marks,
        lifecycleEvents: session.lifecycleEvents ?? [],
        systemEvents: session.systemEvents ?? [],
        hardwareInteractions: session.hardwareInteractions ?? [],
      },
      null,
      2
    ),
    'utf-8'
  );
  fs.writeFileSync(
    path.join(dir, 'diagnostics.json'),
    JSON.stringify(
      {
        memoryLeak: detectMemoryLeak(session.metrics),
        incident: correlateIncidentTimeline(session.metrics, session.apis, session.logs, session.marks),
        sdkBudgets: evaluateSdkBudgets(session.sdks),
        apiPercentiles: computePercentiles(session.apis.map((a) => a.durationMs)),
      },
      null,
      2
    ),
    'utf-8'
  );
}

function readAllSessionsFromDisk(): SessionData[] {
  ensureStorageReady();
  const dirs = fs.readdirSync(SESSIONS_DIR);
  const sessions: SessionData[] = [];
  for (const d of dirs) {
    const file = path.join(SESSIONS_DIR, d, 'session.json');
    if (fs.existsSync(file)) {
      try {
        const parsed = backfillSessionFromSeed(JSON.parse(fs.readFileSync(file, 'utf-8')) as SessionData);
        sessions.push(parsed);
      } catch {
        // Ignore malformed file
      }
    }
  }
  sessions.sort((a, b) => b.startTime.localeCompare(a.startTime));
  return sessions;
}

function readSettingsFromDisk(): TelemetrySettings {
  ensureStorageReady();
  try {
    const parsed = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf-8')) as TelemetrySettings;
    parsed.scoreWeights ??= DEFAULT_SETTINGS.scoreWeights;
    return parsed;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function writeSettingsToDisk(settings: TelemetrySettings): void {
  ensureStorageReady();
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(settings, null, 2), 'utf-8');
}

async function startServer(): Promise<void> {
  ensureStorageReady();
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      storageRoot: DATA_ROOT,
      sessionsCount: readAllSessionsFromDisk().length,
    });
  });

  app.get('/api/sessions', (_req, res) => {
    res.json({
      sessions: readAllSessionsFromDisk(),
      devices: SEED_DEVICES,
      settings: readSettingsFromDisk(),
    });
  });

  app.get('/api/sessions/:id', (req, res) => {
    const safeId = req.params.id.replace(/[^a-zA-Z0-9_-]/g, '_');
    const file = path.join(SESSIONS_DIR, safeId, 'session.json');
    if (!fs.existsSync(file)) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }
    res.json(backfillSessionFromSeed(JSON.parse(fs.readFileSync(file, 'utf-8')) as SessionData));
  });

  app.post('/api/sessions', (req, res) => {
    const body = req.body as SessionData;
    if (!body || typeof body.sessionId !== 'string' || !body.application) {
      res.status(400).json({ error: 'Invalid session payload' });
      return;
    }
    writeSessionToDisk(body);
    res.json({ saved: true, sessionId: body.sessionId });
  });

  app.delete('/api/sessions/:id', (req, res) => {
    const safeId = req.params.id.replace(/[^a-zA-Z0-9_-]/g, '_');
    const dir = path.join(SESSIONS_DIR, safeId);
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    const settings = readSettingsFromDisk();
    settings.auditLog.unshift({
      id: `AUD_${Date.now()}`,
      timestamp: new Date().toISOString(),
      action: 'SESSION_DELETED',
      actor: 'developer@local',
      detail: `Deleted local session ${safeId}`,
    });
    settings.auditLog = settings.auditLog.slice(0, 50);
    writeSettingsToDisk(settings);
    res.json({ deleted: true, sessionId: safeId });
  });

  app.post('/api/retention/purge', (_req, res) => {
    const settings = readSettingsFromDisk();
    const all = readAllSessionsFromDisk();
    const { kept, purgedIds } = filterSessionsByRetention(all, settings.retentionDays);
    for (const id of purgedIds) {
      const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '_');
      const dir = path.join(SESSIONS_DIR, safeId);
      if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
    settings.auditLog.unshift({
      id: `AUD_${Date.now()}`,
      timestamp: new Date().toISOString(),
      action: 'RETENTION_PURGE',
      actor: 'developer@local',
      detail:
        purgedIds.length > 0
          ? `Purged ${purgedIds.length} session(s) older than ${settings.retentionDays} days: ${purgedIds.join(', ')}`
          : `Checked ${all.length} session(s) against ${settings.retentionDays}-day retention policy; 0 expired.`,
    });
    settings.auditLog = settings.auditLog.slice(0, 50);
    writeSettingsToDisk(settings);
    res.json({ purgedIds, keptCount: kept.length, auditLog: settings.auditLog });
  });

  app.get('/api/settings', (_req, res) => {
    res.json(readSettingsFromDisk());
  });

  app.put('/api/settings', (req, res) => {
    const next = req.body as TelemetrySettings;
    if (!next || !next.thresholds) {
      res.status(400).json({ error: 'Invalid settings payload' });
      return;
    }
    writeSettingsToDisk(next);
    res.json(next);
  });

  // Live SDK / Device Telemetry Ingestion Endpoint
  app.post('/api/ingest', (req, res) => {
    const payload = req.body as {
      sessionId?: string;
      metric?: Partial<MetricPoint>;
      log?: Partial<LogEntry>;
    };

    const sessions = readAllSessionsFromDisk();
    const targetId = payload.sessionId || sessions[0]?.sessionId;
    const target = sessions.find((s) => s.sessionId === targetId);
    if (!target) {
      res.status(404).json({ error: 'Target session not found' });
      return;
    }

    const settings = readSettingsFromDisk();
    let totalMasked = 0;

    if (payload.metric) {
      const last = target.metrics[target.metrics.length - 1];
      const nextOffset = (last?.offsetMs ?? 0) + target.samplingIntervalMs;
      const point: MetricPoint = {
        timestamp: new Date().toISOString(),
        offsetMs: payload.metric.offsetMs ?? nextOffset,
        appCpuPercent: Number(payload.metric.appCpuPercent ?? last?.appCpuPercent ?? 24),
        deviceCpuPercent: payload.metric.deviceCpuPercent ?? last?.deviceCpuPercent ?? 110,
        threads: Number(payload.metric.threads ?? last?.threads ?? 130),
        appMemoryMb: Number(payload.metric.appMemoryMb ?? last?.appMemoryMb ?? 380),
        deviceMemoryMb: payload.metric.deviceMemoryMb ?? last?.deviceMemoryMb ?? 4800,
        dalvikMemoryMb: payload.metric.dalvikMemoryMb ?? last?.dalvikMemoryMb ?? 210,
        nativeMemoryMb: payload.metric.nativeMemoryMb ?? last?.nativeMemoryMb ?? 170,
        heapUsedMb: Number(payload.metric.heapUsedMb ?? last?.heapUsedMb ?? 160),
        heapAllocatedMb: Number(payload.metric.heapAllocatedMb ?? last?.heapAllocatedMb ?? 240),
        gcCount: Number(payload.metric.gcCount ?? 0),
        gcPauseMs: Number(payload.metric.gcPauseMs ?? 0),
        fps: Number(payload.metric.fps ?? last?.fps ?? 58),
        renderJanks: Number(payload.metric.renderJanks ?? 0),
        layoutMeasureMs: Number(payload.metric.layoutMeasureMs ?? 8),
        drawTimeMs: Number(payload.metric.drawTimeMs ?? 4),
        inputEventsMs: Number(payload.metric.inputEventsMs ?? 2),
        animationsMs: Number(payload.metric.animationsMs ?? 9),
        networkUploadKb: Number(payload.metric.networkUploadKb ?? 12),
        networkDownloadKb: Number(payload.metric.networkDownloadKb ?? 48),
        energyScore: Number(payload.metric.energyScore ?? last?.energyScore ?? 85),
        batteryPercent: Number(payload.metric.batteryPercent ?? last?.batteryPercent ?? 84),
        batteryTempC: Number(payload.metric.batteryTempC ?? last?.batteryTempC ?? 32.1),
        thermalState: payload.metric.thermalState ?? last?.thermalState ?? 'nominal',
        chargingState: payload.metric.chargingState ?? last?.chargingState ?? 'discharging',
        networkType: payload.metric.networkType ?? last?.networkType ?? '5G',
        networkSpeedMbps: Number(payload.metric.networkSpeedMbps ?? last?.networkSpeedMbps ?? 95),
        activeScreen: payload.metric.activeScreen ?? last?.activeScreen ?? 'Dashboard',
      };
      target.metrics.push(point);
    }

    if (payload.log && payload.log.message) {
      const rawMsg = String(payload.log.message);
      const { sanitized, maskedCount } = settings.maskSensitiveData
        ? sanitizeTelemetryText(rawMsg)
        : { sanitized: rawMsg, maskedCount: 0 };
      totalMasked += maskedCount;
      const last = target.metrics[target.metrics.length - 1];
      target.logs.push({
        id: `LOG_${Date.now()}`,
        timestamp: new Date().toISOString(),
        offsetMs: last?.offsetMs ?? 0,
        level: payload.log.level ?? 'INFO',
        module: payload.log.module ?? 'RemoteAgent',
        message: sanitized,
        threadId: payload.log.threadId ?? 'agent-1',
        traceId: payload.log.traceId ?? `tr_ing_${Date.now()}`,
        sessionId: target.sessionId,
        masked: maskedCount > 0,
      });
    }

    writeSessionToDisk(target);
    res.json({
      accepted: true,
      sessionId: target.sessionId,
      maskedFieldsCount: totalMasked,
      metricsCount: target.metrics.length,
      logsCount: target.logs.length,
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MPIDP server listening on http://localhost:${PORT}`);
  });
}

startServer();
