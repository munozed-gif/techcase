// Plan versions of a case (case_activities.plan_version = the spec version the activity was planned from).
// When the plan of a new approved spec version is confirmed, the activities of the previous version are closed
// as 'superseded' (ClosePlanModal): the consultant records the real hours still missing and decides, entry by
// entry, whether they are billable. Superseded activities keep their hours and leave the progress of the current
// plan; PlanVersionsCard shows planned / logged / billable per version.
import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { History, Loader2, X } from "lucide-react";
import { supabase } from "../lib/supabase.js";

const r1 = n => Math.round((Number(n) || 0) * 10) / 10;
const inp = "border border-gray-200 rounded-lg px-2 py-1 text-xs bg-white text-gray-800";

// Spec version in force: 1 + the number of times the spec was reopened.
export function specVersionOf(spec) {
  try { const n = typeof spec?.notes === "string" ? JSON.parse(spec.notes) : (spec?.notes ?? {}); return (n?.reopenHistory?.length ?? 0) + 1; }
  catch { return 1; }
}

// Activities of an earlier plan version that are still open (activities without a version are manual: untouched).
export const previousPlanActivities = (activities, version) =>
  (activities ?? []).filter(a => a.status !== "superseded" && a.plan_version != null && a.plan_version < version);

export function ClosePlanModal({ previous, timeEntries, auth, caseId, newVersion, es, onDone, onCancel }) {
  const L = (en, sp) => (es ? sp : en);
  const oldVersions = [...new Set(previous.map(a => a.plan_version))].sort().join(", ");
  const [reason, setReason] = useState(L(`Superseded by the plan of spec v${newVersion} (approved new solution).`, `Reemplazada por el plan de la spec v${newVersion} (nueva solución aprobada).`));
  const [add, setAdd] = useState({});          // activity id → { hours, billable, description }
  const [bill, setBill] = useState({});        // time entry id → billable
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const entriesOf = id => (timeEntries ?? []).filter(e => e.activity_id === id);
  const canApprove = auth?.isAdmin || auth?.profile?.role === "manager";

  async function save() {
    setBusy(true); setErr(null);
    try {
      const today = new Date().toISOString().slice(0, 10);
      const rows = previous.map(a => ({ a, x: add[a.id] })).filter(({ x }) => Number(x?.hours) > 0).map(({ a, x }) => ({
        case_id: caseId, activity_id: a.id, consultant_id: auth.user.id, date: today, hours: Number(x.hours),
        description: x.description?.trim() || L(`Real hours of "${a.title}" (plan v${a.plan_version}, recorded on closing it)`, `Horas reales de "${a.title}" (plan v${a.plan_version}, registradas al cerrarlo)`),
        is_billable: x.billable !== false,
      }));
      if (rows.length) { const { error } = await supabase.from("time_entries").insert(rows); if (error) throw error; }
      for (const [id, v] of Object.entries(bill)) {
        const { error } = await supabase.from("time_entries").update({ is_billable: v }).eq("id", id);
        if (error) throw new Error(L(`Could not change the billable mark of an entry: ${error.message}`, `No se pudo cambiar la marca facturable de un registro: ${error.message}`));
      }
      const { error } = await supabase.from("case_activities").update({ status: "superseded", superseded_at: new Date().toISOString(), superseded_reason: reason.trim() || null, superseded_by: auth.user.id })
        .in("id", previous.map(a => a.id));
      if (error) throw error;
      await onDone?.();
    } catch (e) { setErr(e?.message ?? String(e)); }
    setBusy(false);
  }

  const planned = previous.reduce((s, a) => s + (Number(a.est_hours) || 0), 0);
  const logged = previous.reduce((s, a) => s + entriesOf(a.id).reduce((t, e) => t + (Number(e.hours) || 0), 0), 0);
  const adding = Object.values(add).reduce((s, x) => s + (Number(x?.hours) || 0), 0);
  // Rendered on document.body: inside the case panels (transformed containers) a fixed overlay is clipped.
  return createPortal(
    <div className="fixed inset-0 z-[1000] bg-black/50 flex items-center justify-center p-3 sm:p-6">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-4xl max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden">
        <div className="flex items-start gap-2 px-5 py-4 border-b border-gray-100 shrink-0">
          <History size={18} className="text-violet-600 mt-0.5" />
          <div className="flex-1">
            <p className="font-semibold text-gray-900">{L(`Close the previous plan (v${oldVersions})`, `Cerrar el plan anterior (v${oldVersions})`)}</p>
            <p className="text-xs text-gray-500">{L(`Before adding the plan of spec v${newVersion}: record the real hours still missing in the previous plan and decide which ones are billable. Its activities stay in the case as "Superseded", with their hours, and leave the progress of the new plan.`,
              `Antes de agregar el plan de la spec v${newVersion}: registra las horas reales que falten en el plan anterior y decide cuáles son facturables. Sus actividades quedan en el caso como "Reemplazada", con sus horas, y salen del avance del plan nuevo.`)}</p>
          </div>
          <button onClick={onCancel} className="text-gray-400 hover:text-gray-700"><X size={16} /></button>
        </div>
        <div className="overflow-auto flex-1 min-h-0 px-5 py-3 space-y-3">
          <table className="w-full text-xs">
            <thead className="text-gray-500"><tr className="text-left border-b border-gray-100">
              <th className="py-1 pr-2">{L("Activity", "Actividad")}</th><th className="py-1 pr-2 text-right">{L("Planned", "Plan.")}</th>
              <th className="py-1 pr-2">{L("Logged (billable?)", "Registradas (¿facturable?)")}</th><th className="py-1">{L("Real hours to add", "Horas reales a agregar")}</th>
            </tr></thead>
            <tbody>{previous.map(a => {
              const es_ = entriesOf(a.id); const x = add[a.id] ?? {};
              return (
                <tr key={a.id} className="border-b border-gray-50 align-top">
                  <td className="py-1.5 pr-2 text-gray-800">{a.task_no}. {a.title}<span className="block text-[10px] text-gray-400">{a.status} · v{a.plan_version}</span></td>
                  <td className="py-1.5 pr-2 text-right text-gray-600">{r1(a.est_hours)} h</td>
                  <td className="py-1.5 pr-2">
                    {!es_.length ? <span className="text-gray-400">—</span> : es_.map(e => {
                      const own = e.consultant_id === auth?.user?.id;
                      const v = bill[e.id] ?? (e.is_billable !== false);
                      return (
                        <label key={e.id} className="flex items-center gap-1 text-gray-600">
                          <input type="checkbox" checked={v} disabled={!(own || canApprove) || e.is_approved} onChange={ev => setBill(b => ({ ...b, [e.id]: ev.target.checked }))} />
                          {r1(e.hours)} h · {e.date}{e.consultant?.full_name ? ` · ${e.consultant.full_name}` : ""}{e.is_approved ? L(" (approved)", " (aprobada)") : ""}
                        </label>);
                    })}
                  </td>
                  <td className="py-1.5">
                    <div className="flex flex-wrap items-center gap-1">
                      <input type="number" min="0" step="0.5" value={x.hours ?? ""} placeholder="0" onChange={ev => setAdd(p => ({ ...p, [a.id]: { ...x, hours: ev.target.value } }))} className={`${inp} w-16 text-right`} />
                      <label className="flex items-center gap-1 text-gray-600"><input type="checkbox" checked={x.billable !== false} onChange={ev => setAdd(p => ({ ...p, [a.id]: { ...x, billable: ev.target.checked } }))} />{L("billable", "facturable")}</label>
                    </div>
                    {Number(x.hours) > 0 && <input value={x.description ?? ""} onChange={ev => setAdd(p => ({ ...p, [a.id]: { ...x, description: ev.target.value } }))}
                      placeholder={L("What was done (optional)", "Qué se hizo (opcional)")} className={`${inp} w-full mt-1`} />}
                  </td>
                </tr>);
            })}</tbody>
          </table>
          <p className="text-xs text-gray-600">{L("Planned", "Planificadas")}: <b>{r1(planned)} h</b> · {L("logged", "registradas")}: <b>{r1(logged)} h</b>{adding > 0 && <> · {L("to add", "a agregar")}: <b>{r1(adding)} h</b></>}</p>
          <label className="block text-xs font-semibold text-gray-600">{L("Reason (kept on every superseded activity)", "Motivo (queda en cada actividad reemplazada)")}
            <textarea rows={2} value={reason} onChange={e => setReason(e.target.value)} className={`${inp} w-full mt-1`} /></label>
          <p className="text-[11px] text-gray-400">{L("The hours are added as your time entries, dated today. Approved entries keep their billable mark.", "Las horas se agregan como registros tuyos con fecha de hoy. Los registros ya aprobados mantienen su marca de facturable.")}</p>
          {err && <p className="text-xs text-red-600">{err}</p>}
        </div>
        <div className="flex justify-end gap-2 px-5 py-3 border-t border-gray-100 shrink-0 bg-white">
          <button onClick={onCancel} className="px-3 py-1.5 text-xs text-gray-600">{L("Cancel", "Cancelar")}</button>
          <button disabled={busy} onClick={save} className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-violet-600 text-white disabled:opacity-50 flex items-center gap-1">
            {busy && <Loader2 size={12} className="animate-spin" />}{L(`Close plan v${oldVersions} and add the new plan`, `Cerrar el plan v${oldVersions} y agregar el plan nuevo`)}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// Planned / logged / billable hours per plan version, with the superseded activities.
export function PlanVersionsCard({ allActivities, timeEntries, es }) {
  const L = (en, sp) => (es ? sp : en);
  const [open, setOpen] = useState(false);
  const rows = useMemo(() => {
    const byV = new Map();
    for (const a of allActivities ?? []) {
      const v = a.plan_version ?? 0;
      const r = byV.get(v) ?? { v, planned: 0, logged: 0, billable: 0, acts: [], superseded: 0, reason: null, at: null };
      r.planned += Number(a.est_hours) || 0;
      for (const e of (timeEntries ?? []).filter(e => e.activity_id === a.id)) { r.logged += Number(e.hours) || 0; if (e.is_billable !== false) r.billable += Number(e.hours) || 0; }
      r.acts.push(a);
      if (a.status === "superseded") { r.superseded++; r.reason = r.reason ?? a.superseded_reason; r.at = r.at ?? a.superseded_at; }
      byV.set(v, r);
    }
    return [...byV.values()].sort((a, b) => a.v - b.v);
  }, [allActivities, timeEntries]);
  if (!rows.some(r => r.superseded)) return null;
  const tot = rows.reduce((s, r) => ({ planned: s.planned + r.planned, logged: s.logged + r.logged, billable: s.billable + r.billable }), { planned: 0, logged: 0, billable: 0 });
  return (
    <div className="rounded-xl border border-violet-200 bg-violet-50/40 p-3">
      <p className="text-xs font-semibold text-gray-700 flex items-center gap-1.5 mb-2"><History size={13} className="text-violet-600" />{L("Plan versions", "Versiones del plan")}</p>
      <table className="w-full text-xs">
        <thead className="text-gray-500"><tr className="text-left">
          <th className="py-1 pr-2">{L("Version", "Versión")}</th><th className="py-1 pr-2">{L("Status", "Estado")}</th>
          <th className="py-1 pr-2 text-right">{L("Planned", "Planificadas")}</th><th className="py-1 pr-2 text-right">{L("Logged", "Registradas")}</th><th className="py-1 text-right">{L("Billable", "Facturables")}</th>
        </tr></thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.v} className="border-t border-violet-100 align-top">
              <td className="py-1 pr-2 font-semibold text-gray-800">{r.v ? `v${r.v}` : L("Manual", "Manuales")}</td>
              <td className="py-1 pr-2 text-gray-600">{r.superseded === r.acts.length && r.acts.length
                ? <>{L("Superseded", "Reemplazado")}{r.at ? ` · ${new Date(r.at).toLocaleDateString(es ? "es" : "en")}` : ""}{r.reason && <span className="block text-[10px] text-gray-400">{r.reason}</span>}</>
                : L("Current", "Vigente")}</td>
              <td className="py-1 pr-2 text-right">{r1(r.planned)} h</td>
              <td className="py-1 pr-2 text-right">{r1(r.logged)} h</td>
              <td className="py-1 text-right">{r1(r.billable)} h</td>
            </tr>
          ))}
          <tr className="border-t border-violet-200 font-semibold text-gray-800">
            <td className="py-1 pr-2" colSpan={2}>{L("Total invested", "Total invertido")}</td>
            <td className="py-1 pr-2 text-right">{r1(tot.planned)} h</td><td className="py-1 pr-2 text-right">{r1(tot.logged)} h</td><td className="py-1 text-right">{r1(tot.billable)} h</td>
          </tr>
        </tbody>
      </table>
      <button onClick={() => setOpen(o => !o)} className="mt-2 text-[11px] text-violet-700 font-semibold">{open ? L("Hide superseded activities", "Ocultar actividades reemplazadas") : L("Show superseded activities", "Ver actividades reemplazadas")}</button>
      {open && (
        <ul className="mt-1 space-y-0.5">
          {(allActivities ?? []).filter(a => a.status === "superseded").map(a => {
            const lg = (timeEntries ?? []).filter(e => e.activity_id === a.id).reduce((s, e) => s + (Number(e.hours) || 0), 0);
            return <li key={a.id} className="text-[11px] text-gray-500 line-through decoration-gray-300"><span className="no-underline">v{a.plan_version} · {a.task_no}. {a.title} — {r1(a.est_hours)} h {L("planned", "plan.")}, {r1(lg)} h {L("logged", "registradas")}</span></li>;
          })}
        </ul>
      )}
    </div>
  );
}
