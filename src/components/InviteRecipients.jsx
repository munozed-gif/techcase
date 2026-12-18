// Invitaciones, phase 2: recipients (paste or CSV), test e-mail, sending, and the history of a role.
import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, FileUp, Loader2, RefreshCw, Send, Settings2, Trash2, Users, X } from "lucide-react";
import { supabase } from "../lib/supabase.js";
import { ProspectSearch } from "./ProspectContacts.jsx";
import { buildEmailHtml } from "../lib/utils.js";
import { BRAND_MARK_HTML } from "../lib/brand.js";
import { INVITE_ROLES, INVITE_STATUS, SKIP_REASONS, parseRecipients, inviteBodyHtml, inviteAfterCtaHtml, inviteUtm, signupOnly } from "../lib/prospectInvites.js";

const POLICY = "prospect_invite_policy";
const inp = "w-full border border-gray-200 dark:border-white/15 rounded-lg px-2.5 py-1.5 text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-400";
const card = "rounded-2xl border border-gray-200 dark:border-white/10 bg-white dark:bg-gray-900 p-4";
const TONE = {
  gray: "bg-gray-100 text-gray-600 dark:bg-white/10 dark:text-white/60", blue: "bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300",
  red: "bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300", amber: "bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300",
  green: "bg-green-50 text-green-700 dark:bg-green-900/30 dark:text-green-300",
};

// The complete e-mail with the placeholders the database fills per recipient.
export function buildInviteEmail(tplIn, role, es) {
  const tpl = signupOnly(tplIn, role);
  const r = INVITE_ROLES.find(x => x.id === role);
  const L = (en, sp) => (es ? sp : en);
  return buildEmailHtml({
    title: tpl.subject || "",
    preheader: tpl.preheader || "",
    bodyHtml: inviteBodyHtml({ ...tpl, role }, es),
    ctaText: tpl.ctaText || (es ? r?.ctaEs : r?.ctaEn),
    ctaUrl: "{{invite_url}}",
    afterCtaHtml: inviteAfterCtaHtml(tpl),
    footerNote: L("You receive this invitation because we think the platform can help you.", "Recibes esta invitación porque creemos que la plataforma te puede ayudar.")
      + ` <a href="{{unsubscribe_url}}" style="color:#64748b;text-decoration:underline">${L("Do not send me more invitations", "No quiero recibir más invitaciones")}</a>`,
    // Logo and name link to the landing page; the site address under them ({{site_url}} / {{site_host}} are filled when sending).
    brandUrl: `{{site_url}}/landing${inviteUtm(role, "logo")}`, logoSrc: "{{site_url}}/pwa-192x192.png", websiteLabel: "{{site_host}}",
    bottomNote: L(`Invitation from <span style=\"color:#4F6EF7\">Arena Solutions Platform${BRAND_MARK_HTML}</span>.`, `Invitación de <span style=\"color:#4F6EF7\">Arena Solutions Platform${BRAND_MARK_HTML}</span>.`),
  });
}

export function InviteRecipients({ role, tpl, dirty, es, settings, ssCtx, auth }) {
  const L = (en, sp) => (es ? sp : en);
  const policy = settings[POLICY] ?? {};
  const isAdmin = auth?.profile?.role === "admin";
  const [text, setText] = useState("");
  const [list, setList] = useState([]);
  const [busy, setBusy] = useState(null); // 'send' | 'test'
  const [err, setErr] = useState(null);
  const [result, setResult] = useState(null);
  const [testMsg, setTestMsg] = useState(null);
  const [confirm, setConfirm] = useState(false);
  const [history, setHistory] = useState(null);
  const [showPolicy, setShowPolicy] = useState(false);
  const fileRef = useRef(null);

  useEffect(() => { setResult(null); setErr(null); setTestMsg(null); setConfirm(false); loadHistory(); }, [role]); // eslint-disable-line react-hooks/exhaustive-deps

  async function loadHistory() {
    const { data, error } = await supabase.from("prospect_invites")
      .select("id, email, first_name, last_name, company, status, created_at, sent_at, clicked_at, registered_at, campaign_id, opened_at, bounced_at, reminder_count")
      .eq("role", role).order("created_at", { ascending: false }).limit(300);
    if (!error) setHistory(data ?? []);
  }

  function addFromText(t) {
    const parsed = parseRecipients(t);
    setList(prev => {
      const seen = new Set(prev.map(x => x.email));
      return [...prev, ...parsed.filter(x => x.email && !seen.has(x.email) && seen.add(x.email))];
    });
  }
  async function onFile(e) {
    const f = e.target.files?.[0];
    if (!f) return;
    addFromText(await f.text());
    e.target.value = "";
  }

  const valid = useMemo(() => list.filter(x => x.valid), [list]);
  const ready = (tpl.sections?.length ?? 0) > 0 && !!tpl.subject;
  const daily = policy.daily_limit ?? 200;
  const sentToday = (history ?? []).filter(x => Date.now() - new Date(x.created_at).getTime() < 864e5).length;

  async function sendTest() {
    setBusy("test"); setTestMsg(null); setErr(null);
    try {
      const me = auth?.user?.email ?? auth?.profile?.email;
      if (!me) throw new Error(L("Your account has no e-mail.", "Tu cuenta no tiene correo."));
      const first = (auth?.profile?.full_name ?? "").split(" ")[0] ?? "";
      const html = buildInviteEmail(tpl, role, tpl.lang !== "en")
        .replace(/ \{nombre\}/g, first ? ` ${first}` : "").replace(/\{nombre\}/g, first)
        .replace(/\{empresa\}/g, L("your company", "tu empresa"))
        .replace(/\{\{invite_url\}\}/g, window.location.origin).replace(/\{\{unsubscribe_url\}\}/g, window.location.origin)
        .replace(/\{\{site_url\}\}/g, window.location.origin).replace(/\{\{site_host\}\}/g, window.location.host);
      const subject = "[" + L("Test", "Prueba") + "] " + (tpl.subject || "").replace(/ \{nombre\}/g, first ? ` ${first}` : "").replace(/\{nombre\}/g, first).replace(/\{empresa\}/g, L("your company", "tu empresa"));
      const { data, error } = await supabase.functions.invoke("send-email", { body: { to: me, subject, html } });
      if (error || data?.error) throw new Error(data?.error ?? error?.message);
      setTestMsg(L(`Test sent to ${me}.`, `Prueba enviada a ${me}.`));
    } catch (e) { setErr(e?.message ?? String(e)); }
    setBusy(null);
  }

  async function send() {
    setBusy("send"); setErr(null); setResult(null);
    try {
      const { data, error } = await supabase.rpc("prospect_invites_send", {
        p_role: role, p_lang: tpl.lang === "en" ? "en" : "es", p_subject: tpl.subject, p_html: buildInviteEmail(tpl, role, tpl.lang !== "en"),
        p_template: { sender: tpl.sender ?? null, ctaText: tpl.ctaText ?? null, tone: tpl.tone ?? null, blocks: (tpl.blocks ?? []).filter(b => b.on).map(b => b.key), sections: tpl.sections },
        p_recipients: valid.map(({ email, first_name, last_name, company }) => ({ email, first_name, last_name, company })),
      });
      if (error) throw error;
      // The recipients join the prospects list (or complete their data there), with this role when they have none.
      try {
        await supabase.rpc("prospect_contacts_upsert", { p_contacts: valid.map(({ email, first_name, last_name, company }) => ({ email, first_name, last_name, company })),
          p_role: role, p_source: "invitation" });
      } catch { /* the list is a convenience: the send already happened */ }
      setResult(data); setList([]); setText(""); setConfirm(false);
      loadHistory();
    } catch (e) { setErr(e?.message ?? String(e)); }
    setBusy(null);
  }

  const counts = useMemo(() => {
    const c = {};
    (history ?? []).forEach(x => { const k = shownStatus(x); c[k] = (c[k] ?? 0) + 1; });
    return c;
  }, [history]);
  const savePolicy = (k, v) => ssCtx.setSettingEntry(POLICY, k, v);
  const st = s => INVITE_STATUS[s] ?? [s, s, "gray"];
  // "opened" and "bounced" come from their timestamps (the status column keeps sent / failed).
  function shownStatus(x) {
    if (x.status === "sent" && x.opened_at) return "opened";
    if (x.status === "failed" && x.bounced_at) return "bounced";
    return x.status;
  }

  return (
    <>
      <div className={card}>
        <div className="flex items-center justify-between mb-2">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide flex items-center gap-1"><Users size={12} /> {L("Recipients", "Destinatarios")}</p>
          {isAdmin && <button type="button" onClick={() => setShowPolicy(v => !v)} className="text-xs text-gray-500 hover:text-blue-600 flex items-center gap-1"><Settings2 size={12} />{L("Sending rules", "Reglas de envío")}</button>}
        </div>

        {showPolicy && isAdmin && (
          <div className="mb-3 rounded-xl border border-gray-100 dark:border-white/10 p-3 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-gray-600 dark:text-white/60">
            <label>{L("Daily limit (all roles)", "Límite diario (todos los roles)")}
              <input type="number" min={1} defaultValue={policy.daily_limit ?? 200} onBlur={e => savePolicy("daily_limit", Math.max(1, +e.target.value || 200))} className={`${inp} mt-1`} /></label>
            <label>{L("Maximum per send", "Máximo por envío")}
              <input type="number" min={1} defaultValue={policy.max_per_send ?? 500} onBlur={e => savePolicy("max_per_send", Math.max(1, +e.target.value || 500))} className={`${inp} mt-1`} /></label>
            <label>{L("Do not invite the same address again for (days)", "No volver a invitar la misma dirección durante (días)")}
              <input type="number" min={0} defaultValue={policy.resend_after_days ?? 30} onBlur={e => savePolicy("resend_after_days", Math.max(0, +e.target.value || 0))} className={`${inp} mt-1`} /></label>
            <label>{L("Base address of the links", "Dirección base de los enlaces")}
              <input defaultValue={policy.app_url ?? ""} placeholder={window.location.origin} onBlur={e => savePolicy("app_url", e.target.value.trim())} className={`${inp} mt-1`} /></label>
            <label className="flex items-center gap-2 sm:col-span-2">
              <input type="checkbox" defaultChecked={policy.skip_existing_users !== false} onChange={e => savePolicy("skip_existing_users", e.target.checked)} />
              {L("Skip addresses that already have an account", "Omitir direcciones que ya tienen cuenta")}</label>
            <p className="sm:col-span-2 text-[11px] text-gray-400">{L("Empty base address: the one of the SLA alerts is used. In preprod, set the preview address so the links open there.", "Dirección base vacía: se usa la de las alertas SLA. En preprod, pon la dirección de preview para que los enlaces abran ahí.")}</p>
          </div>
        )}

        <ProspectSearch es={es} role={role} inList={new Set(list.map(x => x.email.toLowerCase()))}
          onPick={c => setList(prev => prev.some(x => x.email.toLowerCase() === c.email.toLowerCase()) ? prev
            : [...prev, { email: c.email.toLowerCase(), first_name: c.first_name ?? "", last_name: c.last_name ?? "", company: c.company ?? "", valid: true }])} />
        <textarea value={text} onChange={e => setText(e.target.value)} rows={4} className={`${inp} font-mono text-xs`}
          placeholder={L("One per line: e-mail, first name, last name, company\nana@acme.com, Ana, Pérez, ACME", "Uno por línea: correo, nombre, apellido, empresa\nana@acme.com, Ana, Pérez, ACME")} />
        <div className="flex flex-wrap gap-2 mt-2">
          <button type="button" disabled={!text.trim()} onClick={() => { addFromText(text); setText(""); }}
            className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 text-white disabled:opacity-40">{L("Add to the list", "Agregar a la lista")}</button>
          <button type="button" onClick={() => fileRef.current?.click()} className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-gray-200 dark:border-white/15 text-gray-600 dark:text-white/70 flex items-center gap-1"><FileUp size={12} />{L("Load CSV", "Cargar CSV")}</button>
          <input ref={fileRef} type="file" accept=".csv,.txt,text/csv,text/plain" className="hidden" onChange={onFile} />
          {list.length > 0 && <button type="button" onClick={() => setList([])} className="px-3 py-1.5 text-xs rounded-lg text-gray-500 hover:text-red-600 flex items-center gap-1"><Trash2 size={12} />{L("Clear list", "Vaciar lista")}</button>}
        </div>
        <p className="text-[11px] text-gray-400 mt-1">{L("CSV with a header row (email, nombre, apellido, empresa) in any order, separated by comma, semicolon or tab.", "CSV con fila de títulos (email, nombre, apellido, empresa) en cualquier orden, separado por coma, punto y coma o tabulador.")}</p>

        {list.length > 0 && (
          <div className="mt-3 max-h-64 overflow-auto rounded-lg border border-gray-100 dark:border-white/10">
            <table className="w-full text-xs">
              <thead className="bg-gray-50 dark:bg-white/5 text-gray-500 sticky top-0"><tr>
                <th className="text-left px-2 py-1">{L("E-mail", "Correo")}</th><th className="text-left px-2 py-1">{L("First name", "Nombre")}</th>
                <th className="text-left px-2 py-1">{L("Last name", "Apellido")}</th><th className="text-left px-2 py-1">{L("Company", "Empresa")}</th><th /></tr></thead>
              <tbody>{list.map((x, i) => (
                <tr key={x.email + i} className="border-t border-gray-100 dark:border-white/5">
                  <td className={`px-2 py-1 ${x.valid ? "text-gray-800 dark:text-white/80" : "text-red-600"}`}>{x.email}{!x.valid && ` (${L("invalid", "inválido")})`}</td>
                  <td className="px-2 py-1 text-gray-600 dark:text-white/60">{x.first_name}</td>
                  <td className="px-2 py-1 text-gray-600 dark:text-white/60">{x.last_name}</td>
                  <td className="px-2 py-1 text-gray-600 dark:text-white/60">{x.company}</td>
                  <td className="px-1"><button type="button" onClick={() => setList(l => l.filter((_, k) => k !== i))} className="text-gray-400 hover:text-red-600"><X size={12} /></button></td>
                </tr>))}</tbody>
            </table>
          </div>
        )}

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-xs text-gray-500">{L(`${valid.length} valid of ${list.length}`, `${valid.length} válidos de ${list.length}`)} · {L(`today ${sentToday}/${daily}`, `hoy ${sentToday}/${daily}`)}</span>
          <div className="flex-1" />
          <button type="button" disabled={!ready || busy} onClick={sendTest}
            className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-gray-200 dark:border-white/15 text-gray-600 dark:text-white/70 disabled:opacity-40 flex items-center gap-1">
            {busy === "test" ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />}{L("Send me a test", "Enviarme una prueba")}</button>
          {!confirm ? (
            <button type="button" disabled={!ready || !valid.length || busy} onClick={() => setConfirm(true)}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-green-600 text-white disabled:opacity-40 flex items-center gap-1"><Send size={12} />{L("Send invitations", "Enviar invitaciones")}</button>
          ) : (
            <span className="flex items-center gap-1">
              <span className="text-xs text-gray-600 dark:text-white/70">{L(`Send to ${valid.length}?`, `¿Enviar a ${valid.length}?`)}</span>
              <button type="button" disabled={!!busy} onClick={send} className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-green-600 text-white flex items-center gap-1">
                {busy === "send" && <Loader2 size={12} className="animate-spin" />}{L("Yes, send", "Sí, enviar")}</button>
              <button type="button" onClick={() => setConfirm(false)} className="px-2 py-1.5 text-xs text-gray-500">{L("Cancel", "Cancelar")}</button>
            </span>
          )}
        </div>
        {!ready && <p className="text-[11px] text-amber-600 mt-1">{L("Generate the e-mail (and choose a subject) before sending.", "Genera el correo (y elige un asunto) antes de enviar.")}</p>}
        {ready && dirty && <p className="text-[11px] text-gray-400 mt-1">{L("The e-mail is sent as shown in the preview, even if the template is not saved.", "El correo se envía como se ve en la vista previa, aunque la plantilla no esté guardada.")}</p>}
        {testMsg && <p className="text-xs text-green-600 mt-2 flex items-center gap-1"><CheckCircle2 size={12} />{testMsg}</p>}
        {err && <p className="text-xs text-red-600 mt-2">{err}</p>}
        {result && (
          <div className="mt-3 rounded-lg bg-green-50 dark:bg-green-900/20 p-3 text-xs">
            <p className="font-semibold text-green-700 dark:text-green-300">{L(`${result.queued} of ${result.total} invitations queued. They go out within a few minutes.`, `${result.queued} de ${result.total} invitaciones en cola. Salen en unos minutos.`)}</p>
            {(result.skipped ?? []).length > 0 && (
              <ul className="mt-1 text-gray-600 dark:text-white/60 space-y-0.5">
                {result.skipped.map((s, i) => <li key={i}>{s.email || "—"}: {(SKIP_REASONS[s.reason] ?? [s.reason, s.reason])[es ? 1 : 0]}</li>)}
              </ul>
            )}
          </div>
        )}
      </div>

      <div className={card}>
        <div className="flex items-center justify-between mb-2">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">{L("Sent invitations", "Invitaciones enviadas")}</p>
          <button type="button" onClick={loadHistory} className="text-gray-400 hover:text-blue-600"><RefreshCw size={12} /></button>
        </div>
        {history === null ? <Loader2 size={14} className="animate-spin text-gray-400" /> : !history.length ? (
          <p className="text-xs text-gray-400">{L("No invitations for this role yet.", "Aún no hay invitaciones para este rol.")}</p>
        ) : (<>
          <div className="flex flex-wrap gap-1 mb-2">
            {Object.keys(INVITE_STATUS).filter(k => counts[k]).map(k => (
              <span key={k} className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${TONE[st(k)[2]]}`}>{st(k)[es ? 1 : 0]}: {counts[k]}</span>
            ))}
          </div>
          <div className="max-h-72 overflow-auto">
            <table className="w-full text-xs">
              <tbody>{history.map(x => (
                <tr key={x.id} className="border-t border-gray-100 dark:border-white/5">
                  <td className="py-1 pr-2 text-gray-800 dark:text-white/80">{[x.first_name, x.last_name].filter(Boolean).join(" ") || "—"}<span className="block text-gray-400">{x.email}</span></td>
                  <td className="py-1 pr-2 text-gray-500">{x.company}</td>
                  <td className="py-1 pr-2"><span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${TONE[st(shownStatus(x))[2]]}`}>{st(shownStatus(x))[es ? 1 : 0]}</span>{x.reminder_count > 0 && <span className="ml-1 text-[10px] text-gray-400">+{x.reminder_count} {L("reminder", "recordatorio")}</span>}</td>
                  <td className="py-1 text-gray-400 whitespace-nowrap">{new Date(x.created_at).toLocaleDateString(es ? "es" : "en")}</td>
                </tr>))}</tbody>
            </table>
          </div>
        </>)}
      </div>
    </>
  );
}
