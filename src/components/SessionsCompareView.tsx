import { useEffect, useState } from 'react';
import { ArrowLeftRight, CheckCircle2, Trash2 } from 'lucide-react';
import { compareSessions } from '../lib/analytics';
import type { SessionData } from '../lib/types';

interface SessionsCompareViewProps {
  sessions: SessionData[];
  activeSessionId: string;
  onSelectSession: (id: string) => void;
  onDeleteSessions: (ids: string[]) => void;
  onRenameSession: (id: string, name: string) => Promise<void>;
}

export function SessionsCompareView({
  sessions,
  activeSessionId,
  onSelectSession,
  onDeleteSessions,
  onRenameSession,
}: SessionsCompareViewProps) {
  const [baselineId, setBaselineId] = useState<string>(() => sessions[1]?.sessionId ?? sessions[0]?.sessionId ?? '');
  const [currentId, setCurrentId] = useState<string>(() => activeSessionId || sessions[0]?.sessionId || '');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);
  const [savingRename, setSavingRename] = useState(false);

  const saveRename = async (sessionId: string) => {
    const name = draftName.replace(/\s+/g, ' ').trim();
    if (!name) {
      setRenameError('Enter a session name.');
      return;
    }
    setSavingRename(true);
    setRenameError(null);
    try {
      await onRenameSession(sessionId, name);
      setEditingId(null);
    } catch (error) {
      setRenameError(error instanceof Error ? error.message : 'Could not rename the session.');
    } finally {
      setSavingRename(false);
    }
  };

  useEffect(() => {
    if (!sessions.some((session) => session.sessionId === baselineId)) {
      setBaselineId(sessions[1]?.sessionId ?? sessions[0]?.sessionId ?? '');
    }
    if (!sessions.some((session) => session.sessionId === currentId)) {
      setCurrentId(activeSessionId || sessions[0]?.sessionId || '');
    }
  }, [sessions, baselineId, currentId, activeSessionId]);

  useEffect(() => {
    const known = new Set(sessions.map((session) => session.sessionId));
    setSelectedIds((current) => current.filter((id) => known.has(id)));
  }, [sessions]);

  const baselineSession = sessions.find((s) => s.sessionId === baselineId) ?? sessions[0];
  const currentSession = sessions.find((s) => s.sessionId === currentId) ?? sessions[0];

  const comparison =
    baselineSession && currentSession ? compareSessions(baselineSession, currentSession) : null;

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4">
        <h1 className="text-xl font-bold tracking-tight text-slate-900">Historical Sessions &amp; Release Comparison</h1>
        <p className="mt-1 text-xs text-slate-500">
          Inspect locally stored monitoring sessions and compare performance regressions across app releases and devices
        </p>
      </div>

      {/* Stored Sessions Table */}
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Local Session Archive ({sessions.length})</h2>
            <p className="text-xs text-slate-500">Persisted locally under MobilePerformanceTool/sessions/</p>
          </div>
          <button
            type="button"
            disabled={selectedIds.length === 0}
            onClick={() => onDeleteSessions(selectedIds)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:border-slate-200 disabled:text-slate-400"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete selected ({selectedIds.length})
          </button>
        </div>

        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-3 font-semibold">
                  <input
                    type="checkbox"
                    aria-label="Select all sessions"
                    checked={sessions.length > 0 && selectedIds.length === sessions.length}
                    onChange={() => {
                      setSelectedIds((current) => (current.length === sessions.length ? [] : sessions.map((session) => session.sessionId)));
                    }}
                  />
                </th>
                <th className="py-2 pr-3 font-semibold">Session ID</th>
                <th className="py-2 pr-3 font-semibold">Name / Workload</th>
                <th className="py-2 pr-3 font-semibold">Device &amp; OS</th>
                <th className="py-2 pr-3 font-semibold">App Version</th>
                <th className="py-2 pr-3 font-semibold text-right">Samples</th>
                <th className="py-2 pr-3 font-semibold text-right">Status</th>
                <th className="py-2 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sessions.map((sess) => {
                const isActive = sess.sessionId === activeSessionId;
                return (
                  <tr key={sess.sessionId} className={isActive ? 'bg-blue-50/40' : 'hover:bg-slate-50'}>
                    <td className="py-2.5 pr-3">
                      <input
                        type="checkbox"
                        aria-label={`Select ${sess.sessionId}`}
                        checked={selectedIds.includes(sess.sessionId)}
                        onChange={() => {
                          setSelectedIds((current) =>
                            current.includes(sess.sessionId) ? current.filter((id) => id !== sess.sessionId) : [...current, sess.sessionId]
                          );
                        }}
                      />
                    </td>
                    <td className="py-2.5 pr-3 font-mono font-semibold text-slate-900 whitespace-nowrap">{sess.sessionId}</td>
                    <td className="py-2.5 pr-3 text-slate-800">
                      {editingId === sess.sessionId ? (
                        <form
                          className="flex min-w-[220px] flex-col gap-1"
                          onSubmit={(event) => {
                            event.preventDefault();
                            void saveRename(sess.sessionId);
                          }}
                        >
                          <input
                            aria-label={`New name for ${sess.sessionId}`}
                            value={draftName}
                            maxLength={80}
                            autoFocus
                            onChange={(event) => setDraftName(event.target.value)}
                            className="w-full rounded-lg border border-slate-300 px-2 py-1 text-xs"
                          />
                          <div className="flex items-center gap-2">
                            <button type="submit" disabled={savingRename} className="text-xs font-semibold text-blue-600 hover:text-blue-800 disabled:text-slate-400">
                              Save name
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingId(null);
                                setRenameError(null);
                              }}
                              className="text-xs text-slate-600"
                            >
                              Cancel
                            </button>
                          </div>
                          {renameError && <p className="text-[11px] text-red-700">{renameError}</p>}
                        </form>
                      ) : (
                        sess.name
                      )}
                    </td>
                    <td className="py-2.5 pr-3 text-slate-600 whitespace-nowrap">
                      {sess.device.model} ({sess.device.osName} {sess.device.osVersion})
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-slate-700 whitespace-nowrap">v{sess.application.version}</td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-700">{sess.metrics.length}</td>
                    <td className="py-2.5 pr-3 text-right capitalize text-slate-700">{sess.status}</td>
                    <td className="py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(sess.sessionId);
                            setDraftName(sess.name);
                            setRenameError(null);
                          }}
                          className="text-xs font-semibold text-blue-600 hover:text-blue-800"
                        >
                          Rename
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelectSession(sess.sessionId)}
                          className={`text-xs font-semibold ${isActive ? 'text-emerald-700' : 'text-blue-600 hover:text-blue-800'}`}
                        >
                          {isActive ? (
                            <span className="inline-flex items-center gap-1">
                              <CheckCircle2 className="h-3.5 w-3.5" /> Active
                            </span>
                          ) : (
                            'Load Session'
                          )}
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${sess.sessionId}`}
                          onClick={() => onDeleteSessions([sess.sessionId])}
                          className="text-slate-400 hover:text-red-600 p-1"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Side-by-Side Comparison */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <ArrowLeftRight className="h-4 w-4 text-blue-600" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Session &amp; Release Delta Comparison</h2>
              <p className="text-xs text-slate-500">Quantify CPU, memory, launch, FPS, API latency, and crash regressions</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label htmlFor="compare-baseline" className="text-slate-500 font-medium">Baseline:</label>
            <select
              id="compare-baseline"
              value={baselineSession?.sessionId ?? ''}
              onChange={(e) => setBaselineId(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
            >
              {sessions.map((s) => (
                <option key={s.sessionId} value={s.sessionId}>
                  {s.sessionId} (v{s.application.version})
                </option>
              ))}
            </select>

            <span className="text-slate-400">vs</span>

            <label htmlFor="compare-current" className="text-slate-500 font-medium">Target:</label>
            <select
              id="compare-current"
              value={currentSession?.sessionId ?? ''}
              onChange={(e) => setCurrentId(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
            >
              {sessions.map((s) => (
                <option key={s.sessionId} value={s.sessionId}>
                  {s.sessionId} (v{s.application.version})
                </option>
              ))}
            </select>
          </div>
        </div>

        {comparison && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-4 font-semibold">Performance Metric</th>
                  <th className="py-2 pr-4 font-semibold text-right">Baseline ({baselineSession.application.version})</th>
                  <th className="py-2 pr-4 font-semibold text-right">Target ({currentSession.application.version})</th>
                  <th className="py-2 pr-4 font-semibold text-right">Delta</th>
                  <th className="py-2 font-semibold text-right">Verdict</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {comparison.metrics.map((row) => (
                  <tr key={row.label} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-4 font-medium text-slate-900">{row.label}</td>
                    <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-slate-600">
                      {row.baselineValue} {row.unit}
                    </td>
                    <td className="py-2.5 pr-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {row.currentValue} {row.unit}
                    </td>
                    <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-slate-700">
                      {row.delta > 0 ? '+' : ''}{row.delta} {row.unit} ({row.deltaPct > 0 ? '+' : ''}{row.deltaPct}%)
                    </td>
                    <td className="py-2.5 text-right font-semibold capitalize">
                      <span
                        className={
                          row.verdict === 'improved'
                            ? 'text-emerald-600'
                            : row.verdict === 'regressed'
                              ? 'text-red-600'
                              : 'text-slate-500'
                        }
                      >
                        {row.verdict}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
