import express from 'express';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { DEFAULT_SETTINGS, SEED_DEVICES, SEED_SESSIONS } from './src/lib/seedSessions';
import { sanitizeTelemetryText } from './src/lib/analytics';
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

  const existing = fs.readdirSync(SESSIONS_DIR).filter((name) => !name.startsWith('.'));
  if (existing.length === 0) {
    for (const session of SEED_SESSIONS) {
      writeSessionToDisk(session);
    }
  }
}

function writeSessionToDisk(session: SessionData): void {
  const safeId = session.sessionId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const dir = path.join(SESSIONS_DIR, safeId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'session.json'), JSON.stringify(session, null, 2), 'utf-8');
}

function readAllSessionsFromDisk(): SessionData[] {
  ensureStorageReady();
  const dirs = fs.readdirSync(SESSIONS_DIR);
  const sessions: SessionData[] = [];
  for (const d of dirs) {
    const file = path.join(SESSIONS_DIR, d, 'session.json');
    if (fs.existsSync(file)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf-8')) as SessionData;
        const seedMatch = SEED_SESSIONS.find((s) => s.sessionId === parsed.sessionId);
        if (seedMatch) {
          parsed.storageSummary ??= seedMatch.storageSummary;
          parsed.dbQueries ??= seedMatch.dbQueries;
          parsed.hardwareInteractions ??= seedMatch.hardwareInteractions;
          parsed.userJourneys ??= seedMatch.userJourneys;
          parsed.distributedTraces ??= seedMatch.distributedTraces;
        }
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
    return JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf-8')) as TelemetrySettings;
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
    res.json(JSON.parse(fs.readFileSync(file, 'utf-8')));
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
