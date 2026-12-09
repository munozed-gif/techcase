// Progress per phase of one case with the detail of its activities (hours logged / estimated, % and bar) — the same
// as the "Overall progress" card of the case's Status tab. Used inside the project / customer status (in the app and
// on the customer link), where each case opens to show it. Previous-plan activities with billable hours come first in
// their phase; tests the customer runs show their result instead of hours.
import { useEffect, useState } from "react";
import { ChevronRight, Loader2 } from "lucide-react";
import { supabase } from "../lib/supabase.js";
import { phaseProgress } from "../lib/caseStatus.js";
import { DEFAULT_ACTIVITY_PHASES } from "../lib/businessConstants.js";

const PHASE_ES = { design: "Diseño", development: "Desarrollo", technical_test: "Prueba Técnica", technical_adjustment: "Ajuste Técnico",
  functional_test: "Prueba Funcional", functional_adjustment: "Ajuste Funcional", user_test: "Prueba de Usuario", user_adjustment: "Ajuste de Usuario" };

/** Rows { id, no, title, phase, status, est_hours, progress, customer_run, test_outcome, billable, logged } → progress per phase. */
export function progressFromRows(rows, es) {
  const all = (rows ?? []).map(r => ({ id: r.id, task_no: r.no, title: r.title, phase: r.phase, status: r.status, est_hours: r.est_hours,
    progress_pct: r.progress, customer_run: !!r.customer_run, test_outcome: r.test_outcome }));
  const entries = (rows ?? []).flatMap(r => {
    const b = Number(r.billable) || 0, nb = Math.max(0, (Number(r.logged) || 0) - b);
    return [b ? { activity_id: r.id, hours: b, is_billable: true } : null, nb ? { activity_id: r.id, hours: nb, is_billable: false } : null].filter(Boolean);
  });
  const phases = [...DEFAULT_ACTIVITY_PHASES];
  for (const a of all) if (a.phase && !phases.some(p => p.key === a.phase)) phases.push({ key: a.phase, label: a.phase, color: "#64748b" });
  return phaseProgress({ activities: all.filter(a => a.status !== "superseded" && a.status !== "cancelled"), allActivities: all, timeEntries: entries,
    phases, labelOf: p => (es ? PHASE_ES[p.key] : null) ?? p.label });
}

/** In the app: the rows of a case read with the user's access. */
export async function loadCaseActivityRows(caseId) {
  const [{ data: acts }, { data: tes }] = await Promise.all([
    supabase.from("case_activities").select("id, task_no, title, phase, status, est_hours, progress_pct, customer_run, test_outcome").eq("case_id", caseId),
    supabase.from("time_entries").select("activity_id, hours, is_billable").eq("case_id", caseId),
  ]);
  const sum = (id, billOnly) => (tes ?? []).filter(t => t.activity_id === id && (!billOnly || t.is_billable !== false)).reduce((s, t) => s + (Number(t.hours) || 0), 0);
  return (acts ?? []).map(a => ({ id: a.id, no: a.task_no, title: a.title, phase: a.phase, status: a.status,
    est_hours: a.customer_run ? null : a.est_hours, progress: a.progress_pct, customer_run: a.customer_run, test_outcome: a.test_outcome,
    billable: sum(a.id, true), logged: sum(a.id, false) }))
    .filter(r => !["superseded", "cancelled"].includes(r.status) || (!r.customer_run && r.billable > 0))
    .sort((x, y) => (Number(x.no) || 0) - (Number(y.no) || 0));
}

const THEMES = {
  app: { text: "text-gray-600 dark:text-gray-300", muted: "text-gray-400", strong: "text-gray-700 dark:text-gray-200", track: "bg-gray-200 dark:bg-gray-700",
    hover: "hover:bg-gray-100 dark:hover:bg-white/5", tag: "bg-gray-200 dark:bg-white/10 text-gray-500" },
  public: { text: "text-slate-200", muted: "text-slate-500", strong: "text-slate-100", track: "bg-slate-800/60", hover: "hover:bg-white/5", tag: "text-amber-300" },
};

/** Loads the case's activities (loader) and shows the progress per phase with the activity detail. */
export function CasePhaseBreakdown({ load, es, theme = "app" }) {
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
        <b className={c.strong}>{progress.overall}%</b><span className={c.muted}>{progress.hours} / {progress.estHours} h</span>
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
                <span className={`ml-2 ${c.muted}`}>{p.customer ? `${p.done}/${p.count} · ${L("customer", "cliente")}` : `${p.done}/${p.count} · ${p.hours}/${p.estHours} h`}</span></span>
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
                        : it.estHours != null ? `${it.hours}/${it.estHours} h` : `${it.hours} h`}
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
