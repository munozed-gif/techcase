// Time tab of a case: the hours logged on the case (time_entries — the same hours the tab counter, the progress and
// the customer reports use), with their activity, consultant and whether they are billable. Hours can be added here
// too (optionally against an activity of the plan); the activities the customer runs take no hours. Entries kept in the
// older time_logs table, if any, are listed below so nothing is hidden.
import { useState, useEffect, useMemo } from "react";
import { Clock } from "lucide-react";
import { supabase } from "../lib/supabase.js";
import { useT } from "../i18n/index.jsx";
import { usePermissions } from "../hooks/useSystemSettings.jsx";
import { logEvent } from "../lib/utils.js";
import { TimeRangeFields, fmtTimeRange } from "./ui.jsx";

const r1 = n => Math.round((Number(n) || 0) * 10) / 10;

function TimeLogPanel({ caseId, auth, entries = [], activities = [], onAdd, onChanged }) {
  const perms = usePermissions(auth);
  const { t, lang } = useT();
  const es = lang === "es";
  const L = (en, sp) => (es ? sp : en);
  const today = () => new Date().toISOString().slice(0, 10);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ date: today(), hours: 1, description: "", activity_id: "", is_billable: true });
  const [saving, setSaving] = useState(false);
  const [legacy, setLegacy] = useState([]);

  useEffect(() => {
    if (!caseId) return;
    supabase.from("time_logs").select("*").eq("case_id", caseId).order("log_date", { ascending: false })
      .then(({ data }) => setLegacy(data ?? []));
  }, [caseId]);

  const actById = useMemo(() => Object.fromEntries(activities.map(a => [a.id, a])), [activities]);
  const loggable = activities.filter(a => !a.customer_run && a.status !== "cancelled" && a.status !== "superseded")
    .sort((x, y) => (Number(x.task_no) || 0) - (Number(y.task_no) || 0));
  const rows = [...entries].sort((x, y) => String(y.date).localeCompare(String(x.date)) || String(y.created_at).localeCompare(String(x.created_at)));
  const total = r1(rows.reduce((s, e) => s + (Number(e.hours) || 0), 0));
  const billable = r1(rows.filter(e => e.is_billable !== false).reduce((s, e) => s + (Number(e.hours) || 0), 0));

  async function handleAdd() {
    const hrs = parseFloat(form.hours);
    if (!hrs || hrs <= 0) return;
    setSaving(true);
    try {
      await onAdd({ case_id: caseId, date: form.date, hours: hrs, description: form.description.trim() || null,
        activity_id: form.activity_id || null, is_billable: !!form.is_billable,
        start_time: form.start_time || null, end_time: form.end_time || null });
      logEvent("time.logged", { entityType: "case", entityId: caseId, metadata: { hours: hrs, description: form.description } });
      setForm({ date: today(), hours: 1, description: "", activity_id: "", is_billable: true });
      setShowForm(false);
    } catch (e) { alert(e.message); }
    setSaving(false);
  }

  async function handleDelete(e) {
    if (!window.confirm(L("Delete this time entry?", "¿Eliminar este registro de horas?"))) return;
    const { error } = await supabase.from("time_entries").delete().eq("id", e.id);
    if (error) { alert(error.message); return; }
    onChanged?.();
  }

  const th = "pb-2 pr-4 text-xs font-semibold text-gray-400 uppercase tracking-wide";
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="text-sm font-semibold text-gray-700 dark:text-gray-200">
          {t("time.total_hours")}: <span className="text-blue-600 font-bold">{total.toFixed(1)}h</span>
          {billable !== total && <span className="ml-2 text-xs font-normal text-gray-400">{L(`${billable} h billable`, `${billable} h facturables`)}</span>}
        </div>
        {onAdd && (
          <button onClick={() => setShowForm(p => !p)} className="px-3 py-1.5 bg-blue-600 text-white text-xs font-semibold rounded-lg hover:bg-blue-700">
            {t("time.add_entry")}
          </button>
        )}
      </div>

      {showForm && (
        <div className="bg-gray-50 dark:bg-gray-800/60 rounded-xl p-4 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">{t("time.date")}</label>
              <input type="date" value={form.date} onChange={e => setForm(p => ({ ...p, date: e.target.value }))}
                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">{t("time.hours")}</label>
              <input type="number" min="0.5" max="24" step="0.5" value={form.hours} onChange={e => setForm(p => ({ ...p, hours: e.target.value }))}
                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">{L("Activity", "Actividad")}</label>
            <select value={form.activity_id} onChange={e => setForm(p => ({ ...p, activity_id: e.target.value }))}
              className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm bg-white dark:bg-gray-900">
              <option value="">{L("— No activity —", "— Sin actividad —")}</option>
              {loggable.map(a => <option key={a.id} value={a.id}>{a.task_no != null ? `${a.task_no}. ` : ""}{a.title}</option>)}
            </select>
          </div>
          <TimeRangeFields lang={lang} start={form.start_time} end={form.end_time}
            onChange={r => setForm(p => ({ ...p, start_time: r.start_time, end_time: r.end_time, ...(r.hours ? { hours: r.hours } : {}) }))} />
          <div>
            <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">{t("time.description")}</label>
            <textarea rows={2} value={form.description} onChange={e => setForm(p => ({ ...p, description: e.target.value }))}
              placeholder={L("What did you work on?", "¿En qué trabajaste?")}
              className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none" />
          </div>
          <label className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
            <input type="checkbox" checked={form.is_billable} onChange={e => setForm(p => ({ ...p, is_billable: e.target.checked }))} />
            {L("Billable", "Facturable")}
          </label>
          <div className="flex gap-2 justify-end">
            <button onClick={() => setShowForm(false)} className="px-3 py-1.5 text-sm text-gray-500 hover:text-gray-700">{t("time.cancel")}</button>
            <button onClick={handleAdd} disabled={saving}
              className="px-4 py-1.5 bg-blue-600 text-white text-sm font-semibold rounded-lg hover:bg-blue-700 disabled:opacity-50">
              {saving ? t("time.saving") : t("time.log_time")}
            </button>
          </div>
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-100 dark:border-white/10 text-left">
              <th className={th}>{t("time.date")}</th>
              <th className={th}>{t("time.hours")}</th>
              <th className={th}>{L("Activity", "Actividad")}</th>
              <th className={th}>{t("time.description")}</th>
              <th className={th}>{t("time.logged_by")}</th>
              <th className="pb-2"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-50 dark:divide-white/5">
            {rows.map(e => {
              const a = actById[e.activity_id];
              const prev = a && (a.status === "superseded" || a.status === "cancelled");
              return (
                <tr key={e.id} className="hover:bg-gray-50 dark:hover:bg-white/5 align-top">
                  <td className="py-2 pr-4 text-gray-600 dark:text-gray-300 tabular-nums whitespace-nowrap">{e.date}{e.start_time && <span className="block text-[11px] text-gray-400">{fmtTimeRange(e.start_time, e.end_time)}</span>}</td>
                  <td className="py-2 pr-4 font-semibold text-blue-700 dark:text-blue-300 tabular-nums whitespace-nowrap">{r1(e.hours).toFixed(1)}h
                    {e.is_billable === false && <span className="block text-[10px] font-semibold text-gray-400">{L("non-billable", "no facturable")}</span>}</td>
                  <td className="py-2 pr-4 text-gray-700 dark:text-gray-200 max-w-xs">
                    {a ? <>{a.task_no != null && <span className="text-gray-400 mr-1">{a.task_no}.</span>}{a.title}</> : <span className="text-gray-400">—</span>}
                    {prev && <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-gray-200 dark:bg-white/10 text-gray-500">{L("previous plan", "plan anterior")}</span>}
                  </td>
                  <td className="py-2 pr-4 text-gray-500 max-w-xs">{e.description || "—"}</td>
                  <td className="py-2 pr-4 text-gray-700 dark:text-gray-200 whitespace-nowrap">{e.consultant?.full_name ?? "—"}</td>
                  <td className="py-2">
                    {(e.consultant_id === auth.user?.id || perms.can("delete_time_entries")) && (
                      <button onClick={() => handleDelete(e)} className="text-xs text-red-400 hover:text-red-600 px-2 py-0.5 rounded border border-red-100 hover:bg-red-50">
                        {t("action.delete")}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr className="border-t-2 border-gray-200 dark:border-white/10">
                <td className="pt-2 pr-4 text-xs font-semibold text-gray-500 uppercase tracking-wide">{t("time.total_hours")}</td>
                <td className="pt-2 font-bold text-blue-700 dark:text-blue-300 tabular-nums">{total.toFixed(1)}h</td>
                <td colSpan={4}></td>
              </tr>
            </tfoot>
          )}
        </table>
        {rows.length === 0 && (
          <div className="text-center py-10 text-gray-400">
            <div className="mb-2 flex justify-center"><Clock className="w-8 h-8 text-gray-300" /></div>
            <p className="text-sm">{t("time.no_entries")}</p>
          </div>
        )}
      </div>

      {legacy.length > 0 && (
        <div className="pt-2">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">{L("Earlier time log", "Registro de tiempo anterior")}</p>
          <table className="w-full text-sm">
            <tbody className="divide-y divide-gray-50 dark:divide-white/5">
              {legacy.map(l => (
                <tr key={l.id}><td className="py-1.5 pr-4 text-gray-600 tabular-nums">{l.log_date}</td><td className="py-1.5 pr-4 font-semibold text-blue-700">{r1(l.hours).toFixed(1)}h</td><td className="py-1.5 text-gray-500">{l.description || "—"}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export { TimeLogPanel };
