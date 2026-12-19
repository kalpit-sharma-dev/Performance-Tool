import { useEffect, useState } from 'react';
import { Archive, CheckCircle2, Download, FileCode2, FileSpreadsheet, FileText, Lock, Printer } from 'lucide-react';
import { computePercentiles, correlateIncidentTimeline, detectMemoryLeak, evaluateSdkBudgets } from '../lib/analytics';
import { buildUiFixBrief } from '../lib/uiFixBrief';
import {
  buildCsvBundle,
  csvHasRows,
  buildStandaloneHtmlReport,
  buildZipDiagnosticBundle,
  encryptSessionJson,
  triggerDownload,
} from '../lib/exporters';
import type { SessionData } from '../lib/types';
import { DashboardsView } from './DashboardsView';

interface ReportsExportViewProps {
  session: SessionData;
  sessions: SessionData[];
  encryptLocalExports: boolean;
}

export function ReportsExportView({ session, sessions, encryptLocalExports }: ReportsExportViewProps) {
  const [compareId, setCompareId] = useState<string>(sessions.find((s) => s.sessionId !== session.sessionId)?.sessionId ?? '');

  useEffect(() => {
    if (compareId === session.sessionId || !sessions.some((item) => item.sessionId === compareId)) {
      setCompareId(sessions.find((item) => item.sessionId !== session.sessionId)?.sessionId ?? '');
    }
  }, [session.sessionId, sessions, compareId]);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [showPdfPreview, setShowPdfPreview] = useState(false);
  const [passphrase, setPassphrase] = useState('mpidp-local-vault-2026');

  const compareTarget = sessions.find((s) => s.sessionId === compareId) ?? null;
  const csvBundle = buildCsvBundle(session);
  const leak = detectMemoryLeak(session.metrics);
  const incident = correlateIncidentTimeline(session.metrics, session.apis, session.logs, session.marks);
  const apiStats = computePercentiles(session.apis.map((a) => a.durationMs));
  const sdkBudgets = evaluateSdkBudgets(session.sdks);

  const handleJsonExport = async () => {
    const raw = JSON.stringify(session, null, 2);
    if (encryptLocalExports) {
      const encrypted = await encryptSessionJson(raw, passphrase || 'mpidp-local-vault-2026');
      triggerDownload(`${session.sessionId}.enc.json`, encrypted, 'application/json;charset=utf-8');
      setExportStatus(`Exported AES-GCM encrypted archive ${session.sessionId}.enc.json.`);
    } else {
      triggerDownload(`${session.sessionId}.json`, raw, 'application/json;charset=utf-8');
      setExportStatus(`Exported ${session.sessionId}.json (${session.metrics.length} telemetry samples).`);
    }
  };

  const handleEncryptedExport = async () => {
    const encrypted = await encryptSessionJson(JSON.stringify(session, null, 2), passphrase || 'mpidp-local-vault-2026');
    triggerDownload(`${session.sessionId}.enc.json`, encrypted, 'application/json;charset=utf-8');
    setExportStatus(`Exported PBKDF2 + AES-GCM encrypted diagnostic file (${session.sessionId}.enc.json).`);
  };

  const handleCsvExport = (filename: string) => {
    const csv = csvBundle[filename];
    if (!csv || !csvHasRows(csv)) return;
    triggerDownload(`${session.sessionId}_${filename}`, csv, 'text/csv;charset=utf-8');
    setExportStatus(`Exported ${session.sessionId}_${filename}.`);
  };

  const handleHtmlExport = () => {
    const html = buildStandaloneHtmlReport(session, compareTarget);
    triggerDownload(`${session.sessionId}_report.html`, html, 'text/html;charset=utf-8');
    setExportStatus(`Exported standalone offline interactive HTML report (${session.sessionId}_report.html).`);
  };

  const handleZipExport = async () => {
    setExportStatus('Building ZIP diagnostic bundle...');
    const blob = await buildZipDiagnosticBundle(session, compareTarget);
    triggerDownload(`${session.sessionId}_diagnostic_bundle.zip`, blob, 'application/zip');
    setExportStatus(`Exported complete diagnostic bundle (${session.sessionId}_diagnostic_bundle.zip).`);
  };

  const handlePrintPdf = () => {
    setShowPdfPreview(true);
    setTimeout(() => {
      window.print();
    }, 150);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4 no-print">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">Diagnostic Reports &amp; Multi-Format Export</h1>
          <p className="mt-1 text-xs text-slate-500">
            Generate portable JSON, CSV datasets, standalone offline interactive HTML, printable PDF executive reports, and full ZIP bundles
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <label htmlFor="export-compare-select" className="text-slate-600 font-medium">Include comparison vs:</label>
          <select
            id="export-compare-select"
            value={compareId}
            onChange={(e) => setCompareId(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
          >
            <option value="">None (single session)</option>
            {sessions
              .filter((s) => s.sessionId !== session.sessionId)
              .map((s) => (
                <option key={s.sessionId} value={s.sessionId}>
                  {s.sessionId} (v{s.application.version})
                </option>
              ))}
          </select>
        </div>
      </div>

      {exportStatus && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800 no-print">
          {exportStatus}
        </div>
      )}

      {/* Primary Format Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4 no-print">
        <div className="rounded-xl border border-slate-200 bg-white p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Archive className="h-4 w-4 text-blue-600" />
              Complete ZIP Bundle
            </div>
            <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
              Packages the session JSON, every CSV dataset, the standalone HTML report, diagnostics summary, and plain-text logs.
            </p>
          </div>
          <button
            type="button"
            onClick={handleZipExport}
            className="mt-4 inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Download ZIP Bundle
          </button>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <FileCode2 className="h-4 w-4 text-violet-600" />
              Standalone Interactive HTML
            </div>
            <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
              One offline file with the OS fact sheet, a chart section for every dashboard, components, threads, alerts, crashes, and logs.
            </p>
          </div>
          <button
            type="button"
            onClick={handleHtmlExport}
            className="mt-4 inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Download HTML Report
          </button>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Printer className="h-4 w-4 text-slate-700" />
              Executive &amp; Technical PDF
            </div>
            <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
              Print view with the OS fact sheet, every dashboard, the incident, and the SDK audit.
            </p>
          </div>
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={() => setShowPdfPreview((p) => !p)}
              className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              {showPdfPreview ? 'Hide Preview' : 'Preview'}
            </button>
            <button
              type="button"
              onClick={handlePrintPdf}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
            >
              <Printer className="h-3.5 w-3.5" />
              Print / PDF
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <FileText className="h-4 w-4 text-emerald-600" />
              Versioned Session JSON
            </div>
            <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
              Schema v{session.schemaVersion} portable archive with explicit units &amp; AES-GCM password encryption option.
            </p>
            <div className="mt-2.5 flex items-center gap-1.5">
              <Lock className="h-3.5 w-3.5 text-slate-400 shrink-0" />
              <label htmlFor="export-passphrase" className="sr-only">Encryption passphrase</label>
              <input
                id="export-passphrase"
                type="password"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder="AES-GCM passphrase"
                className="w-full rounded border border-slate-300 px-2 py-1 text-[11px] font-mono"
              />
            </div>
          </div>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={handleJsonExport}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              {encryptLocalExports ? 'Encrypted JSON' : 'JSON'}
            </button>
            {!encryptLocalExports && (
              <button
                type="button"
                onClick={handleEncryptedExport}
                className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap"
              >
                <Lock className="h-3.5 w-3.5 text-slate-600" />
                AES
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Individual CSV Datasets */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 no-print">
        <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
          <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Tabular CSV Datasets</h2>
            <p className="text-xs text-slate-500">A green check means the file has rows after the header. Only those files can be downloaded.</p>
          </div>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {Object.keys(csvBundle).map((filename) => {
            const ready = csvHasRows(csvBundle[filename]);
            return (
              <button
                key={filename}
                type="button"
                disabled={!ready}
                aria-label={ready ? `Download ${filename}` : `${filename} has no data rows`}
                onClick={() => handleCsvExport(filename)}
                className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs font-mono ${
                  ready
                    ? 'border-emerald-300 bg-emerald-50 text-slate-800 hover:bg-emerald-100'
                    : 'cursor-not-allowed border-slate-200 bg-slate-50 text-slate-400'
                }`}
              >
                <span className="truncate">{filename}</span>
                {ready ? (
                  <span className="ml-2 inline-flex shrink-0 items-center gap-1 text-emerald-600">
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                ) : (
                  <span className="ml-2 shrink-0 text-[10px] font-sans font-semibold uppercase tracking-wide text-slate-400">No rows</span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Printable PDF Executive Summary Preview */}
      {showPdfPreview && (
        <div className="rounded-xl border border-slate-200 bg-white p-8 space-y-6 print-only">
          <div className="border-b border-slate-200 pb-4">
            <h2 className="text-lg font-bold text-slate-900">MPIDP Executive &amp; Technical Diagnostic Report</h2>
            <p className="mt-1 text-xs font-mono text-slate-600">
              {session.sessionId} · {session.application.appName} v{session.application.version} · {session.device.manufacturer} {session.device.model} ({session.device.osName} {session.device.osVersion})
            </p>
          </div>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 text-xs">
            <div>
              <div className="text-slate-500">Cold Start</div>
              <div className="font-mono font-bold text-slate-900">{session.application.coldStartMs == null ? 'N/A' : `${session.application.coldStartMs} ms`}</div>
            </div>
            <div>
              <div className="text-slate-500">Memory Leak Check</div>
              <div className="font-mono font-bold text-slate-900">{leak.suspected ? `Suspected (+${leak.growthPercent}%)` : 'Nominal'}</div>
            </div>
            <div>
              <div className="text-slate-500">API P95 Latency</div>
              <div className="font-mono font-bold text-slate-900">{session.apis.length === 0 ? 'N/A' : `${apiStats.p95} ms`}</div>
            </div>
            <div>
              <div className="text-slate-500">Crashes / ANRs</div>
              <div className="font-mono font-bold text-slate-900">{session.crashes.length}</div>
            </div>
          </div>

          <DashboardsView session={session} showAll />

          <div className="space-y-2 text-xs">
            <h3 className="font-semibold text-slate-900">UI fixes by screen</h3>
            {buildUiFixBrief(session).length === 0 ? (
              <p className="text-slate-500">No UI fix items were stored.</p>
            ) : (
              buildUiFixBrief(session).map((item) => (
                <p key={item.id} className="text-slate-700">
                  <strong>{item.screen}</strong> · {item.what} Where: {item.where} How: {item.how.join(' ')}
                </p>
              ))
            )}
          </div>

          {incident && (
            <div className="space-y-2 text-xs">
              <h3 className="font-semibold text-slate-900">Root-Cause Findings &amp; Recommendations</h3>
              <p className="text-slate-700">{incident.suspectedCause}</p>
              <p className="text-slate-700"><strong>Action:</strong> {incident.recommendation}</p>
            </div>
          )}

          <div className="text-xs">
            <h3 className="font-semibold text-slate-900 mb-2">SDK Budget Audit</h3>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {sdkBudgets.map(({ sdk, overallStatus }) => (
                <div key={sdk.id} className="rounded border border-slate-200 p-2">
                  <div className="font-semibold">{sdk.sdkName}</div>
                  <div className="font-mono text-slate-600">{sdk.initDurationMs}ms init · {sdk.cpuPercent}% CPU</div>
                  <div className={overallStatus === 'Pass' ? 'text-emerald-700 font-semibold' : 'text-red-700 font-semibold'}>
                    {overallStatus}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
