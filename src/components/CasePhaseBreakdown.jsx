// Progress per phase of one case with the detail of its activities (billable hours logged, % and bar). The estimate is
// only the case total the customer sees (the approved proposal's hours, `est`); the plan's estimate per phase or
// activity is internal and is not shown. Used inside the project / customer status (in the app and
// on the customer link), where each case opens to show it. Previous-plan activities with billable hours come first in
// their phase; tests the customer runs show their result instead of hours.
import { useEffect, useState } from "react";
import { ChevronRight, Loader2 } from "lucide-react";
import { progressFromRows, loadCaseActivityRows } from "../lib/caseStatus.js";
export { progressFromRows, loadCaseActivityRows };

const THEMES = {
  app: { text: "text-gray-600 dark:text-gray-300", muted: "text-gray-400", strong: "text-gray-700 dark:text-gray-200", track: "bg-gray-200 dark:bg-gray-700",
    hover: "hover:bg-gray-100 dark:hover:bg-white/5", tag: "bg-gray-200 dark:bg-white/10 text-gray-500" },
  public: { text: "text-slate-200", muted: "text-slate-500", strong: "text-slate-100", track: "bg-slate-800/60", hover: "hover:bg-white/5", tag: "text-amber-300" },
};

/** Loads the case's activities (loader) and shows the progress per phase with the activity detail. */
export function CasePhaseBreakdown({ load, es, theme = "app", est = null }) {
  const [progress, setProgress] = useState(null);
  const [err, setErr] = useState(false);
  const [open, setOpen] = useState({});
  useEffect(() => {
    let alive = true;
    load().then(rows => { if (alive) setProgress(progressFromRows(rows ?? [], es)); }).catch(() => alive && setErr(true));
    return () => { alive = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const c = THEMES[theme];
  const L = (en, sp) => (es ? sp : en);
  if (err) return <p className={`text-xs ${c.muted}`}>{L("Could not read the activities.", "No se pudieron leer las actividades.")}</p>;
  if (!progress) return <p className={`text-xs ${c.muted} flex items-center gap-1`}><Loader2 size={12} className="animate-spin" />{L("Loading…", "Cargando…")}</p>;
  if (!progress.phases.length) return <p className={`text-xs ${c.muted}`}>{L("No activity plan yet.", "Aún no tiene plan de actividades.")}</p>;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2 text-xs">
        <span className={`font-semibold ${c.strong}`}>{L("Overall progress", "Progreso general")}</span>
        <span className={`flex-1 h-2 rounded-full overflow-hidden ${c.track}`}><span className="block h-full rounded-full bg-blue-500" style={{ width: `${progress.overall}%` }} /></span>
        <b className={c.strong}>{progress.overall}%</b><span className={c.muted}>{progress.hours} / {Number(est) > 0 ? Math.round(Number(est) * 10) / 10 : progress.estHours} h</span>
      </div>
      {progress.phases.map(p => {
        const isOpen = open[p.key] ?? p.key === "development";
        return (
          <div key={p.key}>
            <button type="button" onClick={() => setOpen(o => ({ ...o, [p.key]: !isOpen }))}
              className={`w-full grid grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-2 text-left rounded-md -mx-1 px-1 py-0.5 text-xs ${c.hover}`}>
              <span className={`flex items-center gap-1.5 font-semibold min-w-0 ${c.text}`}>
                <ChevronRight size={12} className={`flex-shrink-0 ${c.muted} transition-transform ${isOpen ? "rotate-90" : ""}`} />
                <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: p.color }} /><span className="truncate">{p.label}</span>
              </span>
              <span className={`h-2 rounded-full overflow-hidden ${c.track}`}><span className="block h-full rounded-full" style={{ width: `${p.pct}%`, background: p.color }} /></span>
              <span className="text-right whitespace-nowrap"><b style={{ color: p.color }}>{p.pct}%</b>
                <span className={`ml-2 ${c.muted}`}>{p.customer ? `${p.done}/${p.count} · ${L("customer", "cliente")}` : `${p.done}/${p.count} · ${p.hours} h`}</span></span>
            </button>
            {isOpen && (p.items?.length ?? 0) > 0 && (
              <div className="mt-1 mb-1.5 ml-4 pl-3 border-l-2 space-y-1" style={{ borderColor: p.color }}>
                {p.items.map(it => (
                  <div key={it.id} className="grid grid-cols-[minmax(0,1fr)_4.5rem_auto] items-center gap-2 text-[11px]">
                    <span className={`min-w-0 truncate ${it.previous ? c.muted : c.text}`} title={it.title}>
                      {it.no != null && <span className={`${c.muted} mr-1`}>{it.no}.</span>}{it.title}
                      {it.previous && <span className={`ml-1.5 text-[10px] px-1.5 py-0.5 rounded ${c.tag}`}>{L("previous plan", "plan anterior")}</span>}
                    </span>
                    {it.pct != null
                      ? <span className={`h-1.5 rounded-full overflow-hidden ${c.track}`}><span className="block h-full rounded-full" style={{ width: `${it.pct}%`, background: p.color, opacity: 0.85 }} /></span>
                      : <span />}
                    <span className={`text-right whitespace-nowrap ${c.muted}`}>
                      {it.pct != null && <b className={`${c.strong} mr-1.5`}>{it.pct}%</b>}
                      {it.customer ? (it.outcome === "passed" ? L("Passed", "Satisfactoria") : it.outcome === "needs_adjustment" ? L("Needs adjustment", "Requiere ajuste") : L("Pending", "Pendiente"))
                        : `${it.hours ?? 0} h`}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
export default CasePhaseBreakdown;
