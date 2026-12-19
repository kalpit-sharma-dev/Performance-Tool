import { buildUiFixBrief, groupUiFixesByScreen } from '../lib/uiFixBrief';
import type { SessionData } from '../lib/types';

export function UiFixBriefPanel({ session, title = 'What the UI team should fix' }: { session: SessionData; title?: string }) {
  const groups = groupUiFixesByScreen(buildUiFixBrief(session));
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
      <p className="mt-1 text-xs text-slate-500">
        Each item names the screen, the measured problem, the views and threads that were captured, and the change those measurements point to. A method or view id is listed only when that dump was saved.
      </p>
      {groups.length === 0 ? (
        <p className="mt-3 text-xs text-slate-500">No jank, slow screen, slow call, crash, or failed tour step was stored in this session.</p>
      ) : (
        <div className="mt-4 space-y-4">
          {groups.map((group) => (
            <div key={group.screen}>
              <h3 className="text-xs font-semibold text-slate-900">{group.screen === 'N/A' ? 'Screen N/A' : group.screen}</h3>
              <div className="mt-2 space-y-2">
                {group.items.map((item) => (
                  <article key={item.id} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">{item.what}</span>
                      <span className={`font-semibold ${item.severity === 'critical' ? 'text-red-700' : 'text-amber-700'}`}>
                        {item.severity} · {item.timeLabel}
                      </span>
                    </div>
                    <p className="mt-1 text-slate-700"><span className="font-semibold text-slate-900">Where: </span>{item.where}</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4 text-slate-600">
                      {item.evidence.map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                    <p className="mt-2 font-semibold text-slate-900">How to fix</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4 text-slate-700">
                      {item.how.map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                    {item.missing.length > 0 ? (
                      <p className="mt-2 text-slate-500">{item.missing.join(' ')}</p>
                    ) : null}
                  </article>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
