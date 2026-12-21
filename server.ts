import express from 'express';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { DEFAULT_SETTINGS } from './src/lib/seedSessions';
import { indexSession } from './src/lib/sessionIndex';
import {
  computePercentiles,
  correlateIncidentTimeline,
  detectMemoryLeak,
  evaluatePointAlerts,
  evaluateSdkBudgets,
  filterSessionsByRetention,
  sanitizeTelemetryText,
} from './src/lib/analytics';
import type { ApiTraceRecord, DeviceInfo, LogEntry, MetricPoint, SessionAttachment, SessionData, TelemetrySettings } from './src/lib/types';
import { postedDbQuery, postedHardware, postedJourney, postedSdk, postedSpan } from './src/lib/ingestRecords';
import { sanitizeEndpoint } from './src/lib/collectors/httpCalls';
import { parseStackshot, stacksToHotspots, threadSamplesFromStacks } from './src/lib/collectors/stackSample';
import {
  captureAndroidCpuProfile,
  captureAndroidHeapProfile,
  captureAndroidTrace,
  parseTraceDurationSec,
} from './src/lib/collectors/perfettoCapture';
import { summarizePerfettoTrace } from './src/lib/perfettoSummary';
import {
  attachProfileStore,
  captureAndroidScreenshot,
  captureIosScreenshot,
  captureIosStackshot,
  listIosApps,
  isProfiling,
  listAndroidPackages,
  pauseProfile,
  resetCollectorBaselines,
  resumeProfile,
  scanHostDevices,
  selfTestProfile,
  startAndroidProfile,
  startIosProfile,
  setCaptureMode,
  stopProfile,
  withCollectorLock,
} from './src/lib/collectors/profileLoop';

const PORT = Number(process.env.PORT || 3000);
const DATA_ROOT = path.resolve(process.cwd(), 'data', 'MobilePerformanceTool');
const SESSIONS_DIR = path.join(DATA_ROOT, 'sessions');
const CONFIG_DIR = path.join(DATA_ROOT, 'config');
const SETTINGS_PATH = path.join(CONFIG_DIR, 'settings.json');
const INDEX_PATH = path.join(DATA_ROOT, 'index.sqlite');

function ensureStorageReady(): void {
  fs.mkdirSync(SESSIONS_DIR, { recursive: true });
  fs.mkdirSync(CONFIG_DIR, { recursive: true });

  if (!fs.existsSync(SETTINGS_PATH)) {
    fs.writeFileSync(SETTINGS_PATH, JSON.stringify(DEFAULT_SETTINGS, null, 2), 'utf-8');
  }
}

function writeSessionToDisk(session: SessionData): void {
  const safeId = session.sessionId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const dir = path.join(SESSIONS_DIR, safeId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'session.json'), JSON.stringify(session, null, 2), 'utf-8');
  try {
    indexSession(INDEX_PATH, session);
  } catch (error) {
    console.error('SQLite index update failed', error instanceof Error ? error.message : error);
  }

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
        const parsed = JSON.parse(fs.readFileSync(file, 'utf-8')) as SessionData;
        if (typeof parsed.startTime !== 'string' || !parsed.startTime) continue;
        sessions.push(parsed);
      } catch {
        // Ignore malformed file
      }
    }
  }
  sessions.sort((a, b) => b.startTime.localeCompare(a.startTime));
  return sessions;
}

function readSessionFile(sessionId: string): SessionData | null {
  const safeId = sessionId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const file = path.join(SESSIONS_DIR, safeId, 'session.json');
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf-8')) as SessionData;
}

function mergeById<T extends { id: string }>(current: T[], incoming: T[]): T[] {
  const merged = new Map<string, T>();
  for (const item of [...current, ...incoming]) merged.set(item.id, item);
  return [...merged.values()];
}

function mergeBySpanId<T extends { spanId: string }>(current: T[] | undefined, incoming: T[] | undefined): T[] {
  const merged = new Map<string, T>();
  for (const item of [...(current ?? []), ...(incoming ?? [])]) merged.set(item.spanId, item);
  return [...merged.values()];
}

async function captureAndroidProfileFile(
  req: express.Request,
  res: express.Response,
  kind: 'heap' | 'cpu'
): Promise<void> {
  const session = readSessionFile(String(req.body?.sessionId ?? ''));
  if (!session?.collector?.serial || session.collector.transport !== 'adb') {
    res.status(400).json({ error: 'Heap and CPU profiles are captured from a connected Android session.' });
    return;
  }
  try {
    const durationSec = parseTraceDurationSec(req.body?.durationSec);
    const dir = path.join(SESSIONS_DIR, session.sessionId.replace(/[^a-zA-Z0-9_-]/g, '_'), 'attachments');
    fs.mkdirSync(dir, { recursive: true });
    const dest = path.join(dir, `${kind === 'heap' ? 'heap' : 'cpu'}_${Date.now()}.pftrace`);
    const pulled = kind === 'heap'
      ? await captureAndroidHeapProfile(session.collector.serial, dest, session.application.packageName, durationSec)
      : await captureAndroidCpuProfile(session.collector.serial, dest, session.application.packageName, durationSec);
    const attachment = await withCollectorLock(session.sessionId, async () => {
      const current = readSessionFile(session.sessionId) ?? session;
      return rememberAttachment(current, kind === 'heap' ? 'heap-profile' : 'cpu-profile', dest, pulled.bytes);
    });
    res.json({ ok: true, bytes: pulled.bytes, file: path.basename(dest), attachment, session: readSessionFile(session.sessionId) });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Profile capture failed' });
  }
}

function rememberAttachment(session: SessionData, kind: SessionAttachment['kind'], file: string, bytes: number): SessionAttachment {
  const attachment: SessionAttachment = {
    id: `ATT_${Date.now()}`,
    kind,
    file: path.basename(file),
    bytes,
    capturedAt: new Date().toISOString(),
  };
  session.attachments = [...(session.attachments ?? []).filter((item) => item.file !== attachment.file), attachment].slice(-40);
  writeSessionToDisk(session);
  return attachment;
}

function readSettingsFromDisk(): TelemetrySettings {
  ensureStorageReady();
  try {
    const parsed = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf-8')) as TelemetrySettings;
    parsed.scoreWeights ??= DEFAULT_SETTINGS.scoreWeights;
    parsed.auditLog = (parsed.auditLog ?? []).filter((entry) => entry.id !== 'AUD_001' && entry.id !== 'AUD_002');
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
  attachProfileStore({
    readSession: readSessionFile,
    writeSession: writeSessionToDisk,
    readSettings: readSettingsFromDisk,
  });
  for (const session of readAllSessionsFromDisk()) {
    if (session.status !== 'running') continue;
    if (session.collectionSource !== 'adb' && session.collectionSource !== 'ios') continue;
    session.status = 'paused';
    writeSessionToDisk(session);
  }
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      storageRoot: DATA_ROOT,
      sessionsCount: readAllSessionsFromDisk().length,
    });
  });

  app.get('/api/sessions', async (_req, res) => {
    const scanned = await scanHostDevices();
    res.json({
      sessions: readAllSessionsFromDisk().filter((session) => session.collectionSource === 'adb' || session.collectionSource === 'ios' || session.collectionSource === 'sdk-ingest'),
      devices: scanned.devices,
      deviceNotes: scanned.notes,
      tools: scanned.tools,
      settings: readSettingsFromDisk(),
    });
  });

  app.get('/api/devices', async (_req, res) => {
    res.json(await scanHostDevices());
  });

  app.get('/api/devices/:serial/apps', async (req, res) => {
    try {
      const platform = String(req.query.platform ?? '');
      let osName = platform === 'ios' ? 'iOS' : platform === 'android' ? 'Android' : '';
      if (!osName) {
        const scanned = await scanHostDevices();
        osName = scanned.devices.find((item) => item.deviceId === req.params.serial)?.osName ?? 'Android';
      }
      const apps = osName === 'iOS' ? await listIosApps(req.params.serial) : await listAndroidPackages(req.params.serial);
      res.json({ apps });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to list apps' });
    }
  });

  app.get('/api/profile/self-test', (_req, res) => {
    const result = selfTestProfile();
    res.json({
      ok: result.sample.ok,
      frames: result.frames,
      warnings: result.sample.warnings,
    });
  });

  app.post('/api/profile/start', async (req, res) => {
    try {
      const body = (req.body ?? {}) as { platform?: string };
      const session = body.platform === 'ios' ? await startIosProfile(req.body) : await startAndroidProfile(req.body);
      res.json(session);
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Profile start failed' });
    }
  });

  app.post('/api/profile/pause', async (req, res) => {
    try {
      res.json(await pauseProfile(String(req.body?.sessionId ?? '')));
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Pause failed' });
    }
  });

  app.post('/api/profile/resume', async (req, res) => {
    try {
      const sessionId = String(req.body?.sessionId ?? '');
      const existing = readSessionFile(sessionId);
      if (existing?.collectionSource === 'capture-replay' || existing?.collectionSource === 'recorded-example') {
        res.status(400).json({ error: 'Connect a phone and start a device profile. Sample captures are not resumed.' });
        return;
      }
      res.json(await resumeProfile(sessionId));
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Resume failed' });
    }
  });

  app.post('/api/profile/mode', async (req, res) => {
    try {
      const mode = req.body?.captureMode === 'auto' ? 'auto' : 'manual';
      res.json(await setCaptureMode(String(req.body?.sessionId ?? ''), mode));
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Could not change capture mode' });
    }
  });

  app.post('/api/profile/stop', async (req, res) => {
    try {
      const session = await stopProfile(String(req.body?.sessionId ?? ''));
      if (!session) {
        res.status(404).json({ error: 'Session not found' });
        return;
      }
      res.json(session);
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Stop failed' });
    }
  });

  app.post('/api/profile/screenshot', async (req, res) => {
    const session = readSessionFile(String(req.body?.sessionId ?? ''));
    if (!session?.collector?.serial || (session.collector.transport !== 'adb' && session.collector.transport !== 'ios')) {
      res.status(400).json({ error: 'Screenshots are taken from a connected Android or iPhone session.' });
      return;
    }
    if (readSettingsFromDisk().disableScreenshots) {
      res.status(403).json({ error: 'Screenshot capture is disabled in Settings.' });
      return;
    }
    try {
      const dir = path.join(SESSIONS_DIR, session.sessionId.replace(/[^a-zA-Z0-9_-]/g, '_'), 'attachments');
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `screenshot_${Date.now()}.png`);
      const png = session.collector.transport === 'ios'
        ? await (async () => {
            await captureIosScreenshot(session.collector!.serial!, file);
            return fs.readFileSync(file);
          })()
        : await captureAndroidScreenshot(session.collector.serial);
      if (session.collector.transport !== 'ios') fs.writeFileSync(file, png);
      const attachment = await withCollectorLock(session.sessionId, async () => {
        const current = readSessionFile(session.sessionId) ?? session;
        return rememberAttachment(current, 'screenshot', file, png.length);
      });
      res.json({ ok: true, bytes: png.length, file: path.basename(file), attachment });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Screenshot failed' });
    }
  });

  app.post('/api/profile/trace', async (req, res) => {
    const session = readSessionFile(String(req.body?.sessionId ?? ''));
    if (!session?.collector?.serial || (session.collector.transport !== 'adb' && session.collector.transport !== 'ios')) {
      res.status(400).json({ error: 'System traces are captured from a connected Android or iPhone session.' });
      return;
    }
    try {
      const dir = path.join(SESSIONS_DIR, session.sessionId.replace(/[^a-zA-Z0-9_-]/g, '_'), 'attachments');
      fs.mkdirSync(dir, { recursive: true });
      if (session.collector.transport === 'ios') {
        const body = await captureIosStackshot(session.collector.serial, session.application.packageName);
        const dest = path.join(dir, `stackshot_${Date.now()}.${body.trim().startsWith('{') || body.trim().startsWith('[') ? 'json' : 'txt'}`);
        fs.writeFileSync(dest, body);
        const attachment = await withCollectorLock(session.sessionId, async () => {
          const current = readSessionFile(session.sessionId) ?? session;
          const stacks = parseStackshot(body, current.application.appName || current.application.packageName, current.application.pid || null);
          if (stacks.length > 0) {
            current.threadStacks = stacks.slice(0, 40);
            const mapped = stacksToHotspots(stacks);
            current.cpuHotspots = mapped.hotspots;
            current.flameFrames = mapped.flames;
            if (!(current.threadSamples ?? []).some((thread) => thread.cpuPercent > 0 || thread.cpuTimeMs > 0)) {
              current.threadSamples = threadSamplesFromStacks(stacks);
            }
            writeSessionToDisk(current);
          }
          return rememberAttachment(current, 'stackshot', dest, Buffer.byteLength(body));
        });
        res.json({ ok: true, bytes: Buffer.byteLength(body), file: path.basename(dest), attachment });
        return;
      }
      const durationSec = parseTraceDurationSec(req.body?.durationSec);
      const dest = path.join(dir, `trace_${Date.now()}.pftrace`);
      const pulled = await captureAndroidTrace(session.collector.serial, dest, session.application.packageName, durationSec);
      const summary = await summarizePerfettoTrace(dest, session.application.packageName, path.basename(dest));
      if (!pulled.usedFrameTimelineConfig) {
        summary.note = `${summary.note} The phone rejected the FrameTimeline config, so this file was recorded with the light Perfetto categories.`;
      }
      const attachment = await withCollectorLock(session.sessionId, async () => {
        const current = readSessionFile(session.sessionId) ?? session;
        current.perfettoSummaries = [...(current.perfettoSummaries ?? []).filter((item) => item.file !== summary.file), summary].slice(-8);
        writeSessionToDisk(current);
        return rememberAttachment(current, 'perfetto', dest, pulled.bytes);
      });
      res.json({ ok: true, bytes: pulled.bytes, file: path.basename(dest), attachment, summary, session: readSessionFile(session.sessionId) });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Perfetto capture failed' });
    }
  });

  app.post('/api/profile/heap', async (req, res) => {
    await captureAndroidProfileFile(req, res, 'heap');
  });

  app.post('/api/profile/cpu-profile', async (req, res) => {
    await captureAndroidProfileFile(req, res, 'cpu');
  });

  app.get('/api/sessions/:id/attachments/:file', (req, res) => {
    const safeId = req.params.id.replace(/[^a-zA-Z0-9_-]/g, '_');
    const file = path.basename(req.params.file);
    if (!/^[\w.-]+$/.test(file)) {
      res.status(400).json({ error: 'Invalid file name' });
      return;
    }
    const full = path.join(SESSIONS_DIR, safeId, 'attachments', file);
    if (!fs.existsSync(full)) {
      res.status(404).json({ error: 'Attachment not found' });
      return;
    }
    res.sendFile(full);
  });

  app.post('/api/sessions/:id/auto-tour', async (req, res) => {
    const safeId = req.params.id.replace(/[^a-zA-Z0-9_-]/g, '_');
    const steps = Array.isArray(req.body?.steps) ? req.body.steps : null;
    if (!steps) {
      res.status(400).json({ error: 'Auto tour steps are required' });
      return;
    }
    try {
      await withCollectorLock(safeId, async () => {
        const session = readSessionFile(safeId);
        if (!session) {
          res.status(404).json({ error: 'Session not found' });
          return;
        }
        const cleaned = steps.slice(0, 240).map((step: { screen?: string; action?: string; durationMs?: number; ok?: boolean; detail?: string }) => ({
          screen: String(step.screen ?? '').slice(0, 80),
          action: String(step.action ?? '').slice(0, 120),
          durationMs: Number.isFinite(Number(step.durationMs)) ? Math.max(0, Math.round(Number(step.durationMs))) : 0,
          ok: step.ok === true,
          detail: String(step.detail ?? '').slice(0, 240),
        }));
        const deviceSteps = (session.autoTour ?? []).filter((step) => step.action.startsWith('tap ') || step.action === 'scroll');
        session.autoTour = [...deviceSteps, ...cleaned].slice(-240);
        writeSessionToDisk(session);
        res.json(session);
      });
    } catch (error) {
      if (!res.headersSent) res.status(400).json({ error: error instanceof Error ? error.message : 'Could not save the auto tour' });
    }
  });

  app.get('/api/sessions/:id', (req, res) => {
    const safeId = req.params.id.replace(/[^a-zA-Z0-9_-]/g, '_');
    const file = path.join(SESSIONS_DIR, safeId, 'session.json');
    if (!fs.existsSync(file)) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }
    const session = JSON.parse(fs.readFileSync(file, 'utf-8')) as SessionData;
    if (session.collectionSource !== 'adb' && session.collectionSource !== 'ios' && session.collectionSource !== 'sdk-ingest') {
      res.status(404).json({ error: 'Session not found' });
      return;
    }
    res.json(session);
  });

  app.post('/api/sessions/:id/rename', async (req, res) => {
    const safeId = req.params.id.replace(/[^a-zA-Z0-9_-]/g, '_');
    const raw = typeof req.body?.name === 'string' ? req.body.name : '';
    const name = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!name) {
      res.status(400).json({ error: 'Enter a session name.' });
      return;
    }
    if (name.length > 80) {
      res.status(400).json({ error: 'A session name can be at most 80 characters.' });
      return;
    }
    try {
      const session = await withCollectorLock(safeId, async () => {
        const current = readSessionFile(safeId);
        if (!current || (current.collectionSource !== 'adb' && current.collectionSource !== 'ios' && current.collectionSource !== 'sdk-ingest')) {
          return null;
        }
        current.name = name;
        writeSessionToDisk(current);
        return current;
      });
      if (!session) {
        res.status(404).json({ error: 'Session not found' });
        return;
      }
      res.json(session);
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Could not rename the session' });
    }
  });

  app.post('/api/sessions', async (req, res) => {
    const body = req.body as SessionData;
    if (!body || typeof body.sessionId !== 'string' || !body.application || !body.device || typeof body.startTime !== 'string' || !body.startTime) {
      res.status(400).json({ error: 'Invalid session payload' });
      return;
    }
    if (!Array.isArray(body.metrics)) body.metrics = [];
    if (!Array.isArray(body.alerts)) body.alerts = [];
    if (!Array.isArray(body.logs)) body.logs = [];
    if (!Array.isArray(body.marks)) body.marks = [];
    if (!Array.isArray(body.apis)) body.apis = [];
    if (!Array.isArray(body.crashes)) body.crashes = [];
    if (!Array.isArray(body.cpuHotspots)) body.cpuHotspots = [];
    try {
      await withCollectorLock(body.sessionId, async () => {
        const disk = readSessionFile(body.sessionId);
        if (!disk && (body.collectionSource === 'adb' || body.collectionSource === 'ios')) {
          throw new Error('Device sessions are created by starting a profile.');
        }
        if (disk && (disk.collectionSource === 'adb' || disk.collectionSource === 'ios')) {
          const clearing = Array.isArray(body.metrics) && body.metrics.length === 0 && !isProfiling(body.sessionId);
          body.collectionSource = disk.collectionSource;
          body.collector = disk.collector;
          if (clearing) resetCollectorBaselines(body.sessionId);
          else body.metrics = disk.metrics;
        }
        if (disk) {
          body.attachments = mergeById(disk.attachments ?? [], body.attachments ?? []);
          body.apis = mergeById(disk.apis ?? [], body.apis ?? []);
          body.crashes = mergeById(disk.crashes ?? [], body.crashes ?? []);
          body.systemEvents = mergeById(disk.systemEvents ?? [], body.systemEvents ?? []);
          body.dbQueries = mergeById(disk.dbQueries ?? [], body.dbQueries ?? []);
          body.hardwareInteractions = mergeById(disk.hardwareInteractions ?? [], body.hardwareInteractions ?? []);
          body.userJourneys = mergeById(disk.userJourneys ?? [], body.userJourneys ?? []);
          body.distributedTraces = mergeBySpanId(disk.distributedTraces, body.distributedTraces);
          body.sdks = mergeById(disk.sdks ?? [], body.sdks ?? []);
          if (!body.perfettoSummaries && disk.perfettoSummaries) body.perfettoSummaries = disk.perfettoSummaries;
          if (isProfiling(body.sessionId) && (disk.componentReadings?.length ?? 0) > (body.componentReadings?.length ?? 0)) {
            body.componentReadings = disk.componentReadings;
          }
          if (isProfiling(body.sessionId)) {
            if (body.metrics.length < disk.metrics.length) body.metrics = disk.metrics;
            body.logs = mergeById(disk.logs, body.logs);
            body.marks = mergeById(disk.marks, body.marks);
            if (body.alerts.length < disk.alerts.length) body.alerts = disk.alerts;
            body.status = disk.status;
            body.endTime = disk.endTime;
            body.collector = disk.collector ?? body.collector;
            if ((disk.screens?.length ?? 0) > (body.screens?.length ?? 0)) body.screens = disk.screens;
            body.storageSummary = disk.storageSummary ?? body.storageSummary;
          }
        }
        writeSessionToDisk(body);
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not save session';
      res.status(message === 'Device sessions are created by starting a profile.' ? 400 : 500).json({ error: message });
      return;
    }
    res.json({ saved: true, sessionId: body.sessionId });
  });

  app.delete('/api/sessions/:id', async (req, res) => {
    await stopProfile(req.params.id);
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

  app.post('/api/retention/purge', async (req, res) => {
    const settings = readSettingsFromDisk();
    const requestedDays = Number(req.body?.retentionDays);
    if (Number.isFinite(requestedDays) && requestedDays >= 1) {
      settings.retentionDays = Math.round(requestedDays);
    }
    const all = readAllSessionsFromDisk();
    const { kept, purgedIds } = filterSessionsByRetention(all, settings.retentionDays);
    for (const id of purgedIds) {
      await stopProfile(id);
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
  app.post('/api/ingest', async (req, res) => {
    const payload = req.body as {
      sessionId?: string;
      metric?: Partial<MetricPoint>;
      log?: Partial<LogEntry>;
      api?: Partial<ApiTraceRecord>;
      dbQuery?: Record<string, unknown>;
      journey?: Record<string, unknown>;
      sdk?: Record<string, unknown>;
      hardware?: Record<string, unknown>;
      span?: Record<string, unknown>;
    };

    if (!payload.sessionId || typeof payload.sessionId !== 'string') {
      res.status(400).json({ error: 'sessionId is required' });
      return;
    }

    const settings = readSettingsFromDisk();

    const sentNumber = (value: number | null | undefined): number | null => {
      if (value !== undefined && value !== null && Number.isFinite(Number(value))) return Number(value);
      return null;
    };

    const outcome = await withCollectorLock(payload.sessionId, async () => {
      const target = readSessionFile(payload.sessionId as string);
      if (!target) {
        return { ok: false as const, code: 404, error: 'Target session not found' };
      }

      if (payload.metric) {
        if (target.collectionSource === 'adb' || target.collectionSource === 'ios' || target.collectionSource === 'capture-replay' || target.collectionSource === 'recorded-example') {
          return { ok: false as const, code: 400, error: 'Device sessions store only samples read from the phone.' };
        }
        const last = target.metrics[target.metrics.length - 1];
        const metric = payload.metric;
        const nextOffset = (last?.offsetMs ?? 0) + target.samplingIntervalMs;
        const point: MetricPoint = {
          timestamp: new Date().toISOString(),
          offsetMs: metric.offsetMs ?? nextOffset,
          appCpuPercent: sentNumber(metric.appCpuPercent),
          deviceCpuPercent: sentNumber(metric.deviceCpuPercent),
          threads: sentNumber(metric.threads),
          appMemoryMb: sentNumber(metric.appMemoryMb),
          deviceMemoryMb: sentNumber(metric.deviceMemoryMb),
          dalvikMemoryMb: sentNumber(metric.dalvikMemoryMb),
          nativeMemoryMb: sentNumber(metric.nativeMemoryMb),
          heapUsedMb: sentNumber(metric.heapUsedMb),
          heapAllocatedMb: sentNumber(metric.heapAllocatedMb),
          gcCount: sentNumber(metric.gcCount),
          gcPauseMs: sentNumber(metric.gcPauseMs),
          fps: sentNumber(metric.fps),
          renderJanks: sentNumber(metric.renderJanks),
          layoutMeasureMs: sentNumber(metric.layoutMeasureMs),
          drawTimeMs: sentNumber(metric.drawTimeMs),
          inputEventsMs: sentNumber(metric.inputEventsMs),
          animationsMs: sentNumber(metric.animationsMs),
          networkUploadKb: sentNumber(metric.networkUploadKb),
          networkDownloadKb: sentNumber(metric.networkDownloadKb),
          energyScore: sentNumber(metric.energyScore),
          batteryPercent: sentNumber(metric.batteryPercent),
          batteryTempC: sentNumber(metric.batteryTempC),
          thermalState: metric.thermalState ?? null,
          chargingState: metric.chargingState ?? null,
          networkType: metric.networkType ?? null,
          networkSpeedMbps: sentNumber(metric.networkSpeedMbps),
          activeScreen: metric.activeScreen ?? '',
        };
        target.metrics.push(point);
        target.collectionSource = target.collectionSource ?? 'sdk-ingest';
        const baseline = target.metrics[0]?.appMemoryMb ?? point.appMemoryMb ?? 0;
        const freshAlerts = evaluatePointAlerts(point, baseline, settings.thresholds).filter(
          (alert) => !target.alerts.some((existing) => existing.category === alert.category && Math.abs(existing.offsetMs - alert.offsetMs) < 5000)
        );
        target.alerts = [...freshAlerts, ...target.alerts].slice(0, 50);
      }

      let maskedFieldsCount = 0;
      if (payload.log && payload.log.message) {
        const rawMsg = String(payload.log.message);
        const { sanitized, maskedCount } = settings.maskSensitiveData
          ? sanitizeTelemetryText(rawMsg)
          : { sanitized: rawMsg, maskedCount: 0 };
        maskedFieldsCount += maskedCount;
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

      if (payload.api && payload.api.endpoint && payload.api.durationMs != null && Number.isFinite(Number(payload.api.durationMs))) {
        const endpoint = sanitizeEndpoint(String(payload.api.endpoint));
        const method = payload.api.method ?? 'UNKNOWN';
        const status = payload.api.status == null ? null : Number(payload.api.status);
        const last = target.metrics[target.metrics.length - 1];
        target.apis.push({
          id: `API_ING_${Date.now()}`,
          timestamp: new Date().toISOString(),
          offsetMs: payload.api.offsetMs ?? last?.offsetMs ?? 0,
          endpoint,
          method,
          category: payload.api.category ?? (/\/(login|auth|oauth|token)\b/.test(endpoint.toLowerCase()) ? 'Auth / Login' : 'Backend API'),
          durationMs: Number(payload.api.durationMs),
          dnsMs: payload.api.dnsMs == null ? null : Number(payload.api.dnsMs),
          tlsMs: payload.api.tlsMs == null ? null : Number(payload.api.tlsMs),
          ttfbMs: payload.api.ttfbMs == null ? null : Number(payload.api.ttfbMs),
          status: status != null && Number.isFinite(status) ? status : null,
          reqBytes: payload.api.reqBytes == null ? null : Number(payload.api.reqBytes),
          resBytes: payload.api.resBytes == null ? null : Number(payload.api.resBytes),
          screen: payload.api.screen ?? last?.activeScreen ?? '',
          traceId: '',
          retryCount: payload.api.retryCount ?? 0,
          failureReason: status != null && status >= 400 ? `HTTP ${status}` : payload.api.failureReason ?? null,
          networkType: payload.api.networkType ?? last?.networkType ?? null,
        });
        target.apis = target.apis.slice(-400);
      }

      const offsetMs = target.metrics[target.metrics.length - 1]?.offsetMs ?? 0;
      if (payload.dbQuery) {
        const record = postedDbQuery(payload.dbQuery, offsetMs);
        if (typeof record === 'string') return { ok: false as const, code: 400, error: record };
        target.dbQueries = [...(target.dbQueries ?? []), record].slice(-200);
      }
      if (payload.journey) {
        const record = postedJourney(payload.journey, offsetMs);
        if (typeof record === 'string') return { ok: false as const, code: 400, error: record };
        target.userJourneys = [...(target.userJourneys ?? []), record].slice(-200);
      }
      if (payload.sdk) {
        const record = postedSdk(payload.sdk);
        if (typeof record === 'string') return { ok: false as const, code: 400, error: record };
        target.sdks = [...target.sdks.filter((item) => item.sdkName !== record.sdkName), record].slice(-40);
      }
      if (payload.hardware) {
        const record = postedHardware(payload.hardware, offsetMs);
        if (typeof record === 'string') return { ok: false as const, code: 400, error: record };
        target.hardwareInteractions = [...(target.hardwareInteractions ?? []), record].slice(-200);
      }
      if (payload.span) {
        const record = postedSpan(payload.span);
        if (typeof record === 'string') return { ok: false as const, code: 400, error: record };
        target.distributedTraces = [...(target.distributedTraces ?? []), record].slice(-200);
      }

      writeSessionToDisk(target);
      return {
        ok: true as const,
        sessionId: target.sessionId,
        metricsCount: target.metrics.length,
        logsCount: target.logs.length,
        maskedFieldsCount,
      };
    });

    if (!outcome.ok) {
      res.status(outcome.code).json({ error: outcome.error });
      return;
    }
    res.json({
      accepted: true,
      sessionId: outcome.sessionId,
      maskedFieldsCount: outcome.maskedFieldsCount,
      metricsCount: outcome.metricsCount,
      logsCount: outcome.logsCount,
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
