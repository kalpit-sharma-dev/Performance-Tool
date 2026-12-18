import React, { useEffect, useState } from 'react';
import { Check, Copy, Send, Shield, Smartphone, Sliders } from 'lucide-react';
import { DEFAULT_SCORE_WEIGHTS } from '../lib/analytics';
import type { DeviceInfo, SessionData, TelemetrySettings } from '../lib/types';

interface SettingsDevicesViewProps {
  devices: DeviceInfo[];
  session: SessionData;
  settings: TelemetrySettings;
  onSaveSettings: (next: TelemetrySettings) => void;
  onApplyRetention: (retentionDays: number) => Promise<{ purgedIds: string[]; keptCount: number }>;
  onIngestTestMetric: (payload: { appCpuPercent: number; appMemoryMb: number; fps: number; logMessage: string }) => Promise<{ maskedFieldsCount: number }>;
}

export function SettingsDevicesView({
  devices,
  session,
  settings,
  onSaveSettings,
  onApplyRetention,
  onIngestTestMetric,
}: SettingsDevicesViewProps) {
  const [draft, setDraft] = useState<TelemetrySettings>(settings);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);
  const [savedFlag, setSavedFlag] = useState(false);
  const [retentionNotice, setRetentionNotice] = useState<string | null>(null);

  const [testCpu, setTestCpu] = useState('72');
  const [testMem, setTestMem] = useState('540');
  const [testFps, setTestFps] = useState('38');
  const [testLog, setTestLog] = useState('hashuserid=usr_hash_9f83c2a1d7 Authorization: Bearer secret_jwt_token_123 otp=994120');
  const [ingestResult, setIngestResult] = useState<string | null>(null);
  const [copiedCurl, setCopiedCurl] = useState(false);

  const weights = draft.scoreWeights ?? DEFAULT_SCORE_WEIGHTS;

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveSettings(draft);
    setSavedFlag(true);
    setTimeout(() => setSavedFlag(false), 2500);
  };

  const handleTestIngest = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await onIngestTestMetric({
      appCpuPercent: Number(testCpu) || 40,
      appMemoryMb: Number(testMem) || 420,
      fps: Number(testFps) || 55,
      logMessage: testLog,
    });
    setIngestResult(`Telemetry accepted into ${session.sessionId} (${res.maskedFieldsCount} sensitive tokens redacted before disk write).`);
  };

  const curlExample = `curl -X POST http://localhost:3000/api/ingest \\
  -H "Content-Type: application/json" \\
  -d '{"sessionId":"${session.sessionId}","metric":{"appCpuPercent":64.2,"appMemoryMb":512,"fps":45},"log":{"level":"WARN","module":"LookoutSDK","message":"hashuserid=${session.application.hashUserId} callback latency 92ms"}}'`;

  const copyCurl = () => {
    navigator.clipboard?.writeText(curlExample);
    setCopiedCurl(true);
    setTimeout(() => setCopiedCurl(false), 2000);
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4">
        <h1 className="text-xl font-bold tracking-tight text-slate-900">Devices, Thresholds &amp; Telemetry Configuration</h1>
        <p className="mt-1 text-xs text-slate-500">
          Platform capability matrix, configurable alert thresholds, SDK batch flush rules (10 KB / 60s), live REST ingestion, and privacy audit trail
        </p>
      </div>

      {/* Connected & Historical Devices Matrix */}
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
          <Smartphone className="h-4 w-4 text-blue-600" />
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Authorized Mobile Devices &amp; Platform Capabilities</h2>
            <p className="text-xs text-slate-500">Unavailable or OS-restricted metrics are flagged honestly rather than fabricated</p>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-4 lg:grid-cols-3">
          {devices.map((dev) => (
            <div key={dev.deviceId} className="rounded-lg border border-slate-200 p-4 text-xs space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-semibold text-slate-900">{dev.manufacturer} {dev.model}</div>
                  <div className="text-slate-500 font-mono">{dev.osName} {dev.osVersion} · {dev.connectionMode}</div>
                </div>
                <span className={`font-semibold ${dev.connected ? 'text-emerald-600' : 'text-slate-500'}`}>
                  {dev.connected ? 'Connected' : 'Historical'}
                </span>
              </div>

              <div className="font-mono tabular-nums text-slate-600">
                {dev.cpuArchitecture} ({dev.cpuCores} cores) · RAM {dev.availableRamMb}/{dev.totalRamMb} MB · Storage {dev.usedStorageGb}/{dev.totalStorageGb} GB
              </div>
              <div className="font-mono tabular-nums text-slate-500 text-[11px]">
                Battery Health {dev.batteryHealthPct ?? '—'}% ({dev.batteryCapacityMah ?? '—'} mAh) · Uptime {dev.uptimeSeconds ? `${Math.floor(dev.uptimeSeconds / 3600)}h` : 'N/A'}
              </div>

              <div className="border-t border-slate-100 pt-2 grid grid-cols-2 gap-1 text-[11px] font-mono">
                <div>Device CPU: <span className={dev.capabilities.deviceCpu === 'available' ? 'text-emerald-700' : 'text-amber-700'}>{dev.capabilities.deviceCpu}</span></div>
                <div>App CPU: <span className="text-emerald-700">{dev.capabilities.appCpu}</span></div>
                <div>Dalvik Heap: <span className={dev.capabilities.dalvikHeap === 'available' ? 'text-emerald-700' : 'text-slate-500'}>{dev.capabilities.dalvikHeap}</span></div>
                <div>App Battery: <span className="text-amber-700">{dev.capabilities.batteryDrainApp}</span></div>
                <div>ANR Trace: <span className={dev.capabilities.anrDiagnostics === 'available' ? 'text-emerald-700' : 'text-amber-700'}>{dev.capabilities.anrDiagnostics}</span></div>
                <div>Frame Jank: <span className="text-emerald-700">{dev.capabilities.frameJank}</span></div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Live Telemetry Ingestion & Privacy Masking Test */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Live Agent Telemetry Ingestion Endpoint (POST /api/ingest)</h2>
            <p className="text-xs text-slate-500">Push real telemetry from Android/iOS agents or test automatic PII/Token masking before local persistence</p>
          </div>
          <button
            type="button"
            onClick={copyCurl}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            {copiedCurl ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
            {copiedCurl ? 'Copied cURL' : 'Copy cURL'}
          </button>
        </div>

        <pre className="overflow-x-auto rounded-lg bg-slate-900 p-3 text-[11px] font-mono text-slate-100">
          {curlExample}
        </pre>

        <form onSubmit={handleTestIngest} className="grid grid-cols-1 gap-3 sm:grid-cols-12 items-end">
          <div className="sm:col-span-2">
            <label htmlFor="ingest-cpu" className="block text-xs font-medium text-slate-700 mb-1">App CPU (%)</label>
            <input id="ingest-cpu" type="number" value={testCpu} onChange={(e) => setTestCpu(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono" />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="ingest-mem" className="block text-xs font-medium text-slate-700 mb-1">Memory (MB)</label>
            <input id="ingest-mem" type="number" value={testMem} onChange={(e) => setTestMem(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono" />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="ingest-fps" className="block text-xs font-medium text-slate-700 mb-1">FPS</label>
            <input id="ingest-fps" type="number" value={testFps} onChange={(e) => setTestFps(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono" />
          </div>
          <div className="sm:col-span-4">
            <label htmlFor="ingest-log" className="block text-xs font-medium text-slate-700 mb-1">Log Payload (tests PII masking)</label>
            <input id="ingest-log" type="text" value={testLog} onChange={(e) => setTestLog(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono" />
          </div>
          <div className="sm:col-span-2">
            <button type="submit" className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap">
              <Send className="h-3.5 w-3.5" />
              Push Sample
            </button>
          </div>
        </form>

        {ingestResult && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 font-medium">
            {ingestResult}
          </div>
        )}
      </div>

      {/* Configurable Alert Thresholds, Push Config & Privacy */}
      <form onSubmit={handleSave} className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <Sliders className="h-4 w-4 text-slate-700" />
              <h2 className="text-sm font-semibold text-slate-900">Configurable Resource Alert Thresholds</h2>
            </div>
            {savedFlag && <span className="text-xs font-semibold text-emerald-600">Saved locally</span>}
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 text-xs">
            <div>
              <label htmlFor="th-cpu-warn" className="block text-slate-600 mb-1">App CPU Warning (%)</label>
              <input
                id="th-cpu-warn"
                type="number"
                value={draft.thresholds.appCpuWarn}
                onChange={(e) => setDraft({ ...draft, thresholds: { ...draft.thresholds, appCpuWarn: Number(e.target.value) } })}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono"
              />
            </div>
            <div>
              <label htmlFor="th-cpu-crit" className="block text-slate-600 mb-1">App CPU Critical (%)</label>
              <input
                id="th-cpu-crit"
                type="number"
                value={draft.thresholds.appCpuCrit}
                onChange={(e) => setDraft({ ...draft, thresholds: { ...draft.thresholds, appCpuCrit: Number(e.target.value) } })}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono"
              />
            </div>
            <div>
              <label htmlFor="th-mem-warn" className="block text-slate-600 mb-1">App Memory Warn (MB)</label>
              <input
                id="th-mem-warn"
                type="number"
                value={draft.thresholds.appMemoryWarnMb}
                onChange={(e) => setDraft({ ...draft, thresholds: { ...draft.thresholds, appMemoryWarnMb: Number(e.target.value) } })}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono"
              />
            </div>
            <div>
              <label htmlFor="th-mem-crit" className="block text-slate-600 mb-1">App Memory Crit (MB)</label>
              <input
                id="th-mem-crit"
                type="number"
                value={draft.thresholds.appMemoryCritMb}
                onChange={(e) => setDraft({ ...draft, thresholds: { ...draft.thresholds, appMemoryCritMb: Number(e.target.value) } })}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono"
              />
            </div>
            <div>
              <label htmlFor="th-fps-warn" className="block text-slate-600 mb-1">FPS Warning (&lt;)</label>
              <input
                id="th-fps-warn"
                type="number"
                value={draft.thresholds.fpsWarn}
                onChange={(e) => setDraft({ ...draft, thresholds: { ...draft.thresholds, fpsWarn: Number(e.target.value) } })}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono"
              />
            </div>
            <div>
              <label htmlFor="th-fps-crit" className="block text-slate-600 mb-1">FPS Critical (&lt;)</label>
              <input
                id="th-fps-crit"
                type="number"
                value={draft.thresholds.fpsCrit}
                onChange={(e) => setDraft({ ...draft, thresholds: { ...draft.thresholds, fpsCrit: Number(e.target.value) } })}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 border-t border-slate-100 pt-3 text-xs">
            <div>
              <label htmlFor="cfg-batch-kb" className="block text-slate-600 mb-1">SDK Push Batch Size (KB)</label>
              <input
                id="cfg-batch-kb"
                type="number"
                value={draft.pushBatchSizeKb}
                onChange={(e) => setDraft({ ...draft, pushBatchSizeKb: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono"
              />
            </div>
            <div>
              <label htmlFor="cfg-flush-sec" className="block text-slate-600 mb-1">Push Flush Interval (sec)</label>
              <input
                id="cfg-flush-sec"
                type="number"
                value={draft.pushFlushIntervalSec}
                onChange={(e) => setDraft({ ...draft, pushFlushIntervalSec: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono"
              />
            </div>
            <div>
              <label htmlFor="cfg-retention-days" className="block text-slate-600 mb-1">Retention Window (days)</label>
              <input
                id="cfg-retention-days"
                type="number"
                min={1}
                value={draft.retentionDays}
                onChange={(e) => setDraft({ ...draft, retentionDays: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono"
              />
            </div>
          </div>

          <div className="border-t border-slate-100 pt-3 text-xs space-y-2">
            <div className="font-semibold text-slate-800">Configurable App Performance Score Weights (%)</div>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
              <div>
                <label htmlFor="w-cpu" className="block text-slate-500 mb-1">CPU</label>
                <input id="w-cpu" type="number" value={weights.cpuWeight} onChange={(e) => setDraft({ ...draft, scoreWeights: { ...weights, cpuWeight: Number(e.target.value) } })} className="w-full rounded border border-slate-300 px-2 py-1 font-mono" />
              </div>
              <div>
                <label htmlFor="w-mem" className="block text-slate-500 mb-1">Memory</label>
                <input id="w-mem" type="number" value={weights.memoryWeight} onChange={(e) => setDraft({ ...draft, scoreWeights: { ...weights, memoryWeight: Number(e.target.value) } })} className="w-full rounded border border-slate-300 px-2 py-1 font-mono" />
              </div>
              <div>
                <label htmlFor="w-ren" className="block text-slate-500 mb-1">Render</label>
                <input id="w-ren" type="number" value={weights.renderWeight} onChange={(e) => setDraft({ ...draft, scoreWeights: { ...weights, renderWeight: Number(e.target.value) } })} className="w-full rounded border border-slate-300 px-2 py-1 font-mono" />
              </div>
              <div>
                <label htmlFor="w-net" className="block text-slate-500 mb-1">Network</label>
                <input id="w-net" type="number" value={weights.networkWeight} onChange={(e) => setDraft({ ...draft, scoreWeights: { ...weights, networkWeight: Number(e.target.value) } })} className="w-full rounded border border-slate-300 px-2 py-1 font-mono" />
              </div>
              <div>
                <label htmlFor="w-stb" className="block text-slate-500 mb-1">Stability</label>
                <input id="w-stb" type="number" value={weights.stabilityWeight} onChange={(e) => setDraft({ ...draft, scoreWeights: { ...weights, stabilityWeight: Number(e.target.value) } })} className="w-full rounded border border-slate-300 px-2 py-1 font-mono" />
              </div>
            </div>
          </div>

          <div className="pt-2 flex flex-wrap items-center gap-2">
            <button
              type="submit"
              className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
            >
              Save Thresholds &amp; Score Weights
            </button>
            <button
              type="button"
              onClick={async () => {
                const res = await onApplyRetention(draft.retentionDays);
                setRetentionNotice(
                  res.purgedIds.length > 0
                    ? `Purged ${res.purgedIds.length} expired session(s); ${res.keptCount} active sessions kept.`
                    : `Retention verified: all ${res.keptCount} sessions are within the ${draft.retentionDays}-day window.`
                );
              }}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
            >
              Apply {draft.retentionDays}d Retention Policy
            </button>
          </div>
          {retentionNotice && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
              {retentionNotice}
            </div>
          )}
        </div>

        {/* Security, Privacy & Audit Trail */}
        <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <Shield className="h-4 w-4 text-emerald-600" />
            <h2 className="text-sm font-semibold text-slate-900">Privacy Governance &amp; Audit Trail</h2>
          </div>

          <div className="space-y-2.5 text-xs">
            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <span className="text-slate-700">Mask tokens, PINs, OTPs &amp; PII (hashuserid only)</span>
              <input
                type="checkbox"
                checked={draft.maskSensitiveData}
                onChange={(e) => setDraft({ ...draft, maskSensitiveData: e.target.checked })}
                className="h-4 w-4 rounded border-slate-300 text-blue-600"
              />
            </label>
            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <span className="text-slate-700">Disable screenshot capture during monitoring</span>
              <input
                type="checkbox"
                checked={draft.disableScreenshots}
                onChange={(e) => setDraft({ ...draft, disableScreenshots: e.target.checked })}
                className="h-4 w-4 rounded border-slate-300 text-blue-600"
              />
            </label>
            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <span className="text-slate-700">Encrypt local session exports at rest</span>
              <input
                type="checkbox"
                checked={draft.encryptLocalExports}
                onChange={(e) => setDraft({ ...draft, encryptLocalExports: e.target.checked })}
                className="h-4 w-4 rounded border-slate-300 text-blue-600"
              />
            </label>
          </div>

          <div className="border-t border-slate-100 pt-3">
            <div className="text-xs font-semibold text-slate-800 mb-2">Recent Monitoring Audit Log</div>
            <div className="space-y-1.5 max-h-44 overflow-y-auto text-[11px] font-mono">
              {settings.auditLog.map((item) => (
                <div key={item.id} className="rounded border border-slate-100 bg-slate-50 px-2.5 py-1.5">
                  <div className="font-semibold text-slate-800">{item.action} · {item.actor}</div>
                  <div className="text-slate-500">{item.detail}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </form>
    </div>
  );
}
