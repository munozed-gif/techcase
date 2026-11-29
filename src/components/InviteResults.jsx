// Invitaciones, phase 3: results per send (funnel), totals per role, and reminders to those who did not sign up.
import { useEffect, useMemo, useState } from "react";
import { BellRing, Loader2, RefreshCw, Settings2 } from "lucide-react";
import { supabase } from "../lib/supabase.js";
import { INVITE_ROLES } from "../lib/prospectInvites.js";

const POLICY = "prospect_invite_policy";
const card = "rounded-2xl border border-gray-200 dark:border-white/10 bg-white dark:bg-gray-900 p-4";
const inp = "w-full border border-gray-200 dark:border-white/15 rounded-lg px-2.5 py-1.5 text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-400";
const pct = (n, d) => (d > 0 ? `${Math.round((n / d) * 100)}%` : "—");
const STEPS = [
  ["sent", "Sent", "Enviados"], ["opened", "Opened", "Abrieron"], ["clicked", "Clicked", "Hicieron clic"], ["registered", "Signed up", "Se registraron"],
];

export function InviteResults({ es, settings, ssCtx, auth }) {
  const L = (en, sp) => (es ? sp : en);
  const policy = settings[POLICY] ?? {};
  const isAdmin = auth?.profile?.role === "admin";
  const [days, setDays] = useState(90);
  const [role, setRole] = useState("all");
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(null);
  const [confirmId, setConfirmId] = useState(null);
  const [msg, setMsg] = useState(null);
  const [showPolicy, setShowPolicy] = useState(false);

  async function load() {
    setErr(null);
    const { data, error } = await supabase.rpc("prospect_campaign_stats", { p_days: days });
    if (error) { setErr(error.message); setRows([]); return; }
    setRows(data ?? []);
  }
  useEffect(() => { load(); }, [days]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => (rows ?? []).filter(r => role === "all" || r.role === role), [rows, role]);
  const sum = (list, k) => list.reduce((a, r) => a + (r[k] ?? 0), 0);
  const tot = useMemo(() => Object.fromEntries(["invited", "sent", "delivered", "opened", "clicked", "registered", "unsubscribed", "bounced", "failed", "reminders_sent"].map(k => [k, sum(shown, k)])), [shown]);
  const byRole = useMemo(() => INVITE_ROLES.map(r => {
    const list = (rows ?? []).filter(x => x.role === r.id);
    return { ...r, sends: list.length, sent: sum(list, "sent"), opened: sum(list, "opened"), clicked: sum(list, "clicked"), registered: sum(list, "registered") };
  }).filter(r => r.sends), [rows]);
  const roleName = id => { const r = INVITE_ROLES.find(x => x.id === id); return r ? (es ? r.es : r.en) : id; };

  async function remind(id) {
    setBusy(id); setMsg(null); setErr(null);
    const { data, error } = await supabase.rpc("prospect_campaign_remind", { p_campaign: id });
    setBusy(null); setConfirmId(null);
    if (error) { setErr(error.message); return; }
    setMsg(L(`${data.queued} reminders queued.`, `${data.queued} recordatorios en cola.`)
      + (data.over_daily_limit ? " " + L(`${data.over_daily_limit} left for another day (daily limit).`, `${data.over_daily_limit} quedan para otro día (límite diario).`) : ""));
    load();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <select value={days} onChange={e => setDays(+e.target.value)} className={`${inp} w-auto`}>
          {[30, 90, 365].map(d => <option key={d} value={d}>{L(`Last ${d} days`, `Últimos ${d} días`)}</option>)}
        </select>
        <select value={role} onChange={e => setRole(e.target.value)} className={`${inp} w-auto`}>
          <option value="all">{L("All roles", "Todos los roles")}</option>
          {INVITE_ROLES.map(r => <option key={r.id} value={r.id}>{es ? r.es : r.en}</option>)}
        </select>
        <button type="button" onClick={load} className="text-gray-400 hover:text-blue-600 p-1"><RefreshCw size={14} /></button>
        <div className="flex-1" />
        {isAdmin && <button type="button" onClick={() => setShowPolicy(v => !v)} className="text-xs text-gray-500 hover:text-blue-600 flex items-center gap-1"><Settings2 size={12} />{L("Reminder rules", "Reglas de recordatorio")}</button>}
      </div>

      {showPolicy && isAdmin && (
        <div className={`${card} grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-gray-600 dark:text-white/60`}>
          <label>{L("Remind after (days without signing up)", "Recordar después de (días sin registrarse)")}
            <input type="number" min={1} defaultValue={policy.remind_after_days ?? 5} onBlur={e => ssCtx.setSettingEntry(POLICY, "remind_after_days", Math.max(1, +e.target.value || 5))} className={`${inp} mt-1`} /></label>
          <label>{L("Maximum reminders per person", "Máximo de recordatorios por persona")}
            <input type="number" min={0} defaultValue={policy.max_reminders ?? 1} onBlur={e => ssCtx.setSettingEntry(POLICY, "max_reminders", Math.max(0, +e.target.value || 0))} className={`${inp} mt-1`} /></label>
          <label>{L("Subject prefix (Spanish)", "Prefijo del asunto (español)")}
            <input defaultValue={policy.reminder_prefix_es ?? "Recordatorio: "} onBlur={e => ssCtx.setSettingEntry(POLICY, "reminder_prefix_es", e.target.value)} className={`${inp} mt-1`} /></label>
          <label>{L("Subject prefix (English)", "Prefijo del asunto (inglés)")}
            <input defaultValue={policy.reminder_prefix_en ?? "Reminder: "} onBlur={e => ssCtx.setSettingEntry(POLICY, "reminder_prefix_en", e.target.value)} className={`${inp} mt-1`} /></label>
          <p className="sm:col-span-2 text-[11px] text-gray-400">{L("A reminder repeats the same e-mail with the prefix, to those who did not sign up, unsubscribe or bounce. It counts toward the daily limit.", "El recordatorio repite el mismo correo con el prefijo, a quienes no se registraron, ni se dieron de baja, ni rebotaron. Cuenta para el límite diario.")}</p>
        </div>
      )}

      {rows === null ? <Loader2 size={16} className="animate-spin text-gray-400" /> : (<>
        {/* Funnel totals */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {STEPS.map(([k, en, sp], i) => (
            <div key={k} className={card}>
              <p className="text-[11px] text-gray-500 uppercase tracking-wide">{L(en, sp)}</p>
              <p className="text-2xl font-bold text-gray-900 dark:text-white tabular-nums">{tot[k]}</p>
              <p className="text-xs text-gray-400">{i === 0 ? L(`of ${tot.invited} invited`, `de ${tot.invited} invitados`) : `${pct(tot[k], tot.sent)} ${L("of sent", "de enviados")}`}</p>
            </div>
          ))}
        </div>
        <p className="text-xs text-gray-500 dark:text-white/50">
          {L("Delivered", "Entregados")}: {tot.delivered} · {L("Bounced", "Rebotaron")}: {tot.bounced} · {L("Failed", "Fallaron")}: {tot.failed} · {L("Unsubscribed", "Bajas")}: {tot.unsubscribed} · {L("Reminders", "Recordatorios")}: {tot.reminders_sent}
        </p>
        {tot.sent > 0 && tot.delivered === 0 && tot.bounced === 0 && (
          <p className="text-[11px] text-amber-600">{L("Deliveries and bounces appear once the Resend webhook is set up (Settings of Resend → Webhooks).", "Las entregas y rebotes aparecen cuando se configure el webhook de Resend (Resend → Webhooks).")}</p>
        )}
        <p className="text-[11px] text-gray-400">{L("Opens are approximate: some mail apps block images and others open them by themselves. Clicks and sign-ups are exact.", "Las aperturas son aproximadas: algunos correos bloquean las imágenes y otros las abren solos. Los clics y registros son exactos.")}</p>

        {err && <p className="text-xs text-red-600">{err}</p>}
        {msg && <p className="text-xs text-green-600">{msg}</p>}

        {/* Per send */}
        <div className={card}>
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">{L("Sends", "Envíos")}</p>
          {!shown.length ? <p className="text-xs text-gray-400">{L("No sends in this period.", "No hay envíos en este período.")}</p> : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="text-gray-500 text-left"><tr>
                  <th className="py-1 pr-2">{L("Date", "Fecha")}</th><th className="py-1 pr-2">{L("Role", "Rol")}</th><th className="py-1 pr-2">{L("Subject", "Asunto")}</th>
                  <th className="py-1 pr-2 text-right">{L("Sent", "Enviados")}</th><th className="py-1 pr-2 text-right">{L("Opened", "Abrieron")}</th>
                  <th className="py-1 pr-2 text-right">{L("Clicked", "Clic")}</th><th className="py-1 pr-2 text-right">{L("Signed up", "Registros")}</th>
                  <th className="py-1 pr-2 text-right">{L("Unsub. / bounced", "Bajas / rebotes")}</th><th className="py-1" />
                </tr></thead>
                <tbody>{shown.map(r => (
                  <tr key={r.campaign_id} className="border-t border-gray-100 dark:border-white/5 align-top">
                    <td className="py-1.5 pr-2 whitespace-nowrap text-gray-500">{new Date(r.created_at).toLocaleDateString(es ? "es" : "en")}<span className="block text-[10px] text-gray-400">{r.created_by_name}</span></td>
                    <td className="py-1.5 pr-2 text-gray-600 dark:text-white/60 whitespace-nowrap">{roleName(r.role)}</td>
                    <td className="py-1.5 pr-2 text-gray-800 dark:text-white/80 max-w-[18rem]">{r.subject}{r.skipped > 0 && <span className="block text-[10px] text-gray-400">{L(`${r.skipped} skipped`, `${r.skipped} omitidos`)}</span>}</td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">{r.sent}</td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">{r.opened} <span className="text-gray-400">{pct(r.opened, r.sent)}</span></td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">{r.clicked} <span className="text-gray-400">{pct(r.clicked, r.sent)}</span></td>
                    <td className="py-1.5 pr-2 text-right tabular-nums font-semibold text-green-700 dark:text-green-400">{r.registered} <span className="text-gray-400 font-normal">{pct(r.registered, r.sent)}</span></td>
                    <td className="py-1.5 pr-2 text-right tabular-nums text-gray-500">{r.unsubscribed} / {r.bounced}</td>
                    <td className="py-1.5 text-right whitespace-nowrap">
                      {r.reminders_sent > 0 && <span className="block text-[10px] text-gray-400">{L(`${r.reminders_sent} reminders sent`, `${r.reminders_sent} recordatorios enviados`)}</span>}
                      {r.has_html && r.remind_eligible > 0 && (confirmId === r.campaign_id ? (
                        <span className="inline-flex items-center gap-1">
                          <button type="button" disabled={!!busy} onClick={() => remind(r.campaign_id)} className="px-2 py-1 rounded-lg bg-blue-600 text-white text-[11px] font-semibold flex items-center gap-1">
                            {busy === r.campaign_id && <Loader2 size={11} className="animate-spin" />}{L(`Send ${r.remind_eligible}`, `Enviar ${r.remind_eligible}`)}</button>
                          <button type="button" onClick={() => setConfirmId(null)} className="text-[11px] text-gray-500 px-1">{L("Cancel", "Cancelar")}</button>
                        </span>
                      ) : (
                        <button type="button" onClick={() => setConfirmId(r.campaign_id)} className="px-2 py-1 rounded-lg border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 text-[11px] font-semibold inline-flex items-center gap-1">
                          <BellRing size={11} />{L(`Remind (${r.remind_eligible})`, `Recordar (${r.remind_eligible})`)}</button>
                      ))}
                    </td>
                  </tr>))}</tbody>
              </table>
            </div>
          )}
        </div>

        {/* Per role */}
        {role === "all" && byRole.length > 1 && (
          <div className={card}>
            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">{L("By role", "Por rol")}</p>
            <table className="w-full text-xs">
              <thead className="text-gray-500 text-left"><tr>
                <th className="py-1 pr-2">{L("Role", "Rol")}</th><th className="py-1 pr-2 text-right">{L("Sends", "Envíos")}</th><th className="py-1 pr-2 text-right">{L("Sent", "Enviados")}</th>
                <th className="py-1 pr-2 text-right">{L("Opened", "Abrieron")}</th><th className="py-1 pr-2 text-right">{L("Clicked", "Clic")}</th><th className="py-1 text-right">{L("Signed up", "Registros")}</th>
              </tr></thead>
              <tbody>{byRole.map(r => (
                <tr key={r.id} className="border-t border-gray-100 dark:border-white/5">
                  <td className="py-1.5 pr-2 text-gray-700 dark:text-white/70">{es ? r.es : r.en}</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">{r.sends}</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">{r.sent}</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">{pct(r.opened, r.sent)}</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">{pct(r.clicked, r.sent)}</td>
                  <td className="py-1.5 text-right tabular-nums font-semibold">{r.registered} <span className="text-gray-400 font-normal">{pct(r.registered, r.sent)}</span></td>
                </tr>))}</tbody>
            </table>
          </div>
        )}
      </>)}
    </div>
  );
}
