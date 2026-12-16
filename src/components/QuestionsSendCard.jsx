// Card (inside the Questions for the customer panel) to send the questions for the customer (like the technical tests report): who receives them (the
// customer-side people of the case, checked by default, plus names / e-mails typed by hand), copy the link
// and send it by e-mail. The link is created on the first copy / send; the page opens in the language of the
// user who copies or sends it.
import { useEffect, useRef, useState } from "react";
import { Ban, Check, Copy, HelpCircle, Loader2, Mail, Plus, X } from "lucide-react";
import { supabase } from "../lib/supabase.js";
import { buildEmailHtml } from "../lib/utils.js";
import { qAreaName } from "../lib/questions.js";
import { loadCustomerDirectory, saveCustomerContacts } from "../lib/customerDirectory.js";
import { CustomerPersonBadges } from "./CustomerPersonBadges.jsx";

const CLIENT_SIDE_ROLES = ['client', 'key_user', 'final_user', 'project_manager', 'internal_consultant'];
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// target: { area, link?, count } — link: an existing pending link (else it is created by ensureLink()).
// variant (optional): the same card for another kind of link — { table, path, rpc, title, subtitle, note, Icon, buildEmail(link) → { title, html } }.
// onRevoke(link) → true when revoked: shown once the link exists; the card closes after revoking.
export function QuestionsSendCard({ target, caseData, L, lang, areas, settings, senderName, ensureLink, onClose, onDone, onRevoke = null, variant = null }) {
  const caseId = caseData.id;
  const [link, setLink] = useState(target.link ?? null);
  const [people, setPeople] = useState([]);
  const [extra, setExtra] = useState([{ name: '', email: '' }]);
  const [customerId, setCustomerId] = useState(null);
  const [busy, setBusy] = useState(null);        // 'copy' | 'send' | 'revoke'
  const [copied, setCopied] = useState(false);
  const [msg, setMsg] = useState(null);
  const [err, setErr] = useState(null);
  const sending = useRef(false);
  const areaLabel = target.area ? qAreaName(target.area, lang, areas) : null;
  const count = target.link ? (target.link.questions ?? []).length : target.count;

  useEffect(() => {
    (async () => {
      // Another kind of link (e.g. the project status) brings its own people: [{ key, name, email, role, label, checked, dir? }].
      if (variant?.loadPeople) {
        const sent = new Set((target.link?.recipients ?? []).map(r => String(r.email).toLowerCase()));
        const { people: ps, customerId: cid } = await variant.loadPeople();
        setCustomerId(cid ?? null);
        setPeople((ps ?? []).map(p => ({ ...p, sent: sent.has(String(p.email).toLowerCase()) })));
        return;
      }
      const { data: c } = await supabase.from('cases').select('client_id, manager_id, reviewer_name, reviewer_email, external_client_name, external_client_email, key_user_name, key_user_email').eq('id', caseId).maybeSingle();
      const [{ data: ku }, { data: ca }] = await Promise.all([
        supabase.from('case_key_users').select('user_id').eq('case_id', caseId),
        supabase.from('case_assignments').select('consultant_id, is_active').eq('case_id', caseId),
      ]);
      const ids = [...new Set([c?.client_id, c?.manager_id, ...(ku ?? []).map(x => x.user_id), ...(ca ?? []).filter(x => x.is_active !== false).map(x => x.consultant_id)].filter(Boolean))];
      const { data: us } = ids.length ? await supabase.from('users').select('id, full_name, email, role').in('id', ids) : { data: [] };
      const sent = new Set((target.link?.recipients ?? []).map(r => String(r.email).toLowerCase()));
      const list = [];
      const add = (key, name, email, role, label) => {
        if (!email || list.some(x => x.email.toLowerCase() === String(email).toLowerCase())) return;
        list.push({ key, name: name ?? '', email, role, label, sent: sent.has(String(email).toLowerCase()),
          checked: CLIENT_SIDE_ROLES.includes(role) || role === 'reviewer' || role === 'external' });
      };
      (us ?? []).forEach(u => add(u.id, u.full_name, u.email, u.id === c?.client_id ? 'client' : u.role,
        u.id === c?.client_id ? L('Customer', 'Cliente') : u.id === c?.manager_id ? 'Manager' : (u.role ?? '')));
      if (c?.external_client_email) add('ext', c.external_client_name, c.external_client_email, 'external', L('Customer contact', 'Contacto del cliente'));
      if (c?.key_user_email) add('ku', c.key_user_name, c.key_user_email, 'key_user', 'Key user');
      if (c?.reviewer_email) add('rev', c.reviewer_name, c.reviewer_email, 'reviewer', L('Reviewer', 'Revisor'));
      // People it was already sent to by hand: listed again so it can be re-sent.
      (target.link?.recipients ?? []).forEach(r => add(`r:${r.email}`, r.name, r.email, 'manual', L('Sent before', 'Enviado antes')));
      // The customer's directory: everyone of the customer, with or without an account (unchecked unless on the case).
      const dir = await loadCustomerDirectory(null, caseId).catch(() => ({ people: [] }));
      setCustomerId(dir.customerId ?? null);
      for (const d of dir.people ?? []) {
        const same = list.find(x => x.email.toLowerCase() === String(d.email).toLowerCase());
        if (same) { same.dir = d; if (!same.name && d.full_name) same.name = d.full_name; continue; }
        list.push({ key: `d:${d.email}`, name: d.full_name ?? '', email: d.email, role: d.role || 'key_user', label: L('Customer', 'Cliente'),
          sent: sent.has(String(d.email).toLowerCase()), checked: false, dir: d });
      }
      setPeople(list);
    })().catch(() => {});
  }, [caseId]); // eslint-disable-line react-hooks/exhaustive-deps

  // One e-mail per address (a person checked and also typed by hand gets it once).
  const recipients = [...people.filter(p => p.checked).map(p => ({ name: p.name, email: p.email, role: p.role })),
    ...extra.filter(x => EMAIL_RE.test(x.email.trim())).map(x => ({ name: x.name.trim(), email: x.email.trim(), role: 'manual' }))]
    .filter((r, i, a) => a.findIndex(y => y.email.toLowerCase() === r.email.toLowerCase()) === i);
  const badExtra = extra.some(x => x.email.trim() && !EMAIL_RE.test(x.email.trim()));

  async function getLink() {
    if (link) {
      // Shown in the language of whoever copies / sends it now.
      if (link.platform?.lang !== lang) {
        const platform = { ...(link.platform ?? {}), lang };
        await supabase.from(variant?.table ?? 'spec_question_links').update({ platform }).eq('id', link.id);
        const next = { ...link, platform }; setLink(next); return next;
      }
      return link;
    }
    const l = await ensureLink(target.area);
    setLink(l);
    return l;
  }
  const urlOf = l => `${window.location.origin}/${variant?.path ?? 'questions'}/${l.token}`;

  async function copy() {
    setBusy('copy'); setErr(null); setMsg(null);
    try {
      const l = await getLink();
      try { await navigator.clipboard.writeText(urlOf(l)); } catch (_) { /* shown below to copy by hand */ }
      setCopied(true); setTimeout(() => setCopied(false), 2500);
      onDone?.();
    } catch (e) { setErr(e?.message ?? String(e)); }
    setBusy(null);
  }

  function email(l) {
    if (variant?.buildEmail) return variant.buildEmail(l);
    const title = L(`Questions about your requirement — ${caseData.title ?? ''}`, `Preguntas sobre su requerimiento — ${caseData.title ?? ''}`);
    const until = l.expires_at ? new Date(l.expires_at).toLocaleDateString(lang === 'es' ? 'es' : 'en') : null;
    const html = buildEmailHtml({
      title, preheader: L(`${count} questions to answer`, `${count} preguntas por responder`),
      bodyHtml: `<p>${L('Hello', 'Hola')} {{name}},</p>`
        + `<p>${L(`Before we write the functional specification of the requirement <b>${esc(caseData.title)}</b> we need your answers to ${count} question(s)`,
                  `Antes de escribir la especificación funcional del requerimiento <b>${esc(caseData.title)}</b> necesitamos sus respuestas a ${count} pregunta(s)`)}${areaLabel ? ` (${L('area', 'área')}: ${esc(areaLabel)})` : ''}.</p>`
        + `<p>${L('Answer what you can: you can save a draft and come back later with the same link. Questions without an answer will use the assumption shown next to each one.',
                  'Responda lo que pueda: puede guardar un borrador y volver más tarde con el mismo enlace. Las preguntas sin respuesta usarán el supuesto indicado en cada una.')}</p>`
        + (until ? `<p style="color:#64748b;font-size:13px">${L(`The link is valid until ${until}.`, `El enlace es válido hasta el ${until}.`)}</p>` : ''),
      ctaText: L('Answer the questions', 'Responder las preguntas'), ctaUrl: '{{link_url}}',
      platformName: settings?.platform_name || 'Arena Solutions Platform',
      bottomNote: L(`Sent by ${senderName || 'the project team'} for the case "${caseData.title ?? ''}".`, `Enviado por ${senderName || 'el equipo del proyecto'} para el caso "${caseData.title ?? ''}".`),
    });
    return { title, html };
  }

  async function send() {
    if (!recipients.length) { setErr(L('Choose or type at least one recipient.', 'Elija o escriba al menos un destinatario.')); return; }
    if (badExtra) { setErr(L('Check the e-mail addresses typed.', 'Revise los correos escritos.')); return; }
    if (sending.current) return;
    sending.current = true;
    setBusy('send'); setErr(null); setMsg(null);
    try {
      const l = await getLink();
      const { title, html } = email(l);
      const { data, error } = await supabase.rpc(variant?.rpc ?? 'spec_questions_send', { p_link: l.id, p_recipients: recipients, p_subject: title, p_html: html, p_app_url: window.location.origin, p_lang: lang });
      if (error) throw error;
      setMsg(L(`E-mail queued for ${data.emails} recipient(s). It usually arrives within a minute.`, `Correo en cola para ${data.emails} destinatario(s). Suele llegar en un minuto.`)
        + (data.skipped ? L(` ${data.skipped} skipped: already sent in the last 10 minutes.`, ` ${data.skipped} omitido(s): ya se envió en los últimos 10 minutos.`) : ''));
      // Sent: uncheck them and clear the typed rows, so another click does not send the same e-mail again
      // (to re-send, check the person again). Typed people stay listed as sent.
      const typed = extra.filter(x => EMAIL_RE.test(x.email.trim()));
      // People typed by hand stay in the customer's directory for the next sends.
      if (customerId && typed.length) saveCustomerContacts(customerId, typed, caseId).catch(() => {});
      setPeople(p => [...p.map(x => (x.checked ? { ...x, sent: true, checked: false } : x)),
        ...typed.filter(x => !p.some(y => y.email.toLowerCase() === x.email.trim().toLowerCase()))
          .map(x => ({ key: `m:${x.email.trim()}`, name: x.name.trim(), email: x.email.trim(), role: 'manual', label: L('Typed', 'Escrito'), sent: true, checked: false }))]);
      setExtra([{ name: '', email: '' }]);
      onDone?.();
    } catch (e) { setErr(e?.message ?? String(e)); }
    sending.current = false;
    setBusy(null);
  }

  const inp = "min-w-0 rounded-lg border border-gray-200 dark:border-white/15 bg-white dark:bg-gray-900 px-2 py-1.5 text-xs";
  return (
    <div className="rounded-xl border border-blue-200 dark:border-blue-500/30 bg-blue-50/40 dark:bg-blue-500/[0.06] p-3 space-y-3">
        <div className="flex items-start gap-2">
          <span className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-500/15 text-blue-600 dark:text-blue-300 flex items-center justify-center flex-shrink-0">{variant?.Icon ? <variant.Icon size={16} /> : <HelpCircle size={16} />}</span>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-gray-800 dark:text-white">{variant?.title ?? L('Send the questions', 'Enviar las preguntas')}</p>
            <p className="text-[11px] text-gray-500 dark:text-white/50">
              {variant?.subtitle ?? <>{count} {L('unanswered questions', 'preguntas sin responder')}</>}{variant ? '' : areaLabel ? ` · ${areaLabel}` : ` · ${L('all areas', 'todas las áreas')}`}
              {link ? ` · ${L('link created', 'enlace creado')} ${new Date(link.created_at).toLocaleDateString()}` : ''}
            </p>
          </div>
          <button onClick={onClose} className="p-1 text-gray-400 hover:text-gray-600"><X size={16} /></button>
        </div>

        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-white/50 mb-1">{L('Recipients', 'Destinatarios')}</p>
          {people.some(p => p.sent) && <p className="text-[10px] text-gray-400 mb-1">{L('Already sent: check the person again to re-send.', 'Ya enviados: marque de nuevo a la persona para reenviar.')}</p>}
          {people.length > 0 ? (
            <div className="space-y-1">
              {people.map(p => (
                <label key={p.key} className="flex items-center gap-2 text-xs rounded-lg border border-gray-100 dark:border-white/10 px-2 py-1.5 cursor-pointer">
                  <input type="checkbox" checked={p.checked} onChange={() => setPeople(list => list.map(x => (x.key === p.key ? { ...x, checked: !x.checked } : x)))} />
                  <span className="flex-1 min-w-0 truncate text-gray-700 dark:text-white/85">{p.name || p.email} <span className="text-gray-400">· {p.email}</span></span>
                  {p.dir && <CustomerPersonBadges p={p.dir} L={L} />}
                  {p.sent && <span className="text-[10px] text-emerald-600 dark:text-emerald-300 inline-flex items-center gap-0.5"><Check size={10} />{L('sent', 'enviado')}</span>}
                  <span className="text-[10px] text-gray-400">{p.label}</span>
                </label>
              ))}
            </div>
          ) : <p className="text-[11px] text-gray-400">{L('The case has no customer contacts: type the name and e-mail below.', 'El caso no tiene contactos del cliente: escriba el nombre y correo abajo.')}</p>}
          <div className="space-y-1 mt-2">
            {extra.map((x, i) => (
              <div key={i} className="flex gap-1.5">
                <input value={x.name} onChange={e => setExtra(a => a.map((y, k) => (k === i ? { ...y, name: e.target.value } : y)))} placeholder={L('Name', 'Nombre')} className={`${inp} flex-1`} />
                <input value={x.email} type="email" onChange={e => setExtra(a => a.map((y, k) => (k === i ? { ...y, email: e.target.value } : y)))} placeholder={L('E-mail', 'Correo')}
                  className={`${inp} flex-[1.4] ${x.email.trim() && !EMAIL_RE.test(x.email.trim()) ? 'border-red-400' : ''}`} />
                {extra.length > 1 && <button onClick={() => setExtra(a => a.filter((_, k) => k !== i))} className="px-1 text-gray-400 hover:text-red-500"><X size={13} /></button>}
              </div>
            ))}
            <button onClick={() => setExtra(a => [...a, { name: '', email: '' }])} className="text-[11px] text-blue-600 dark:text-blue-300 inline-flex items-center gap-1"><Plus size={11} />{L('Add a person', 'Agregar una persona')}</button>
            {customerId && <p className="text-[10px] text-gray-400">{L("People typed here are saved in the customer's contacts for next time.", 'Las personas escritas aquí se guardan en los contactos del cliente para la próxima vez.')}</p>}
          </div>
        </div>

        {link && (
          <div className="flex items-center gap-1.5 rounded-lg bg-gray-50 dark:bg-white/5 border border-gray-100 dark:border-white/10 px-2 py-1.5">
            <input readOnly value={urlOf(link)} onFocus={e => e.target.select()} className="flex-1 min-w-0 bg-transparent text-[11px] text-gray-600 dark:text-white/70 outline-none" />
          </div>
        )}
        <p className="text-[11px] text-gray-400">{variant?.note ?? L('The page opens in your language. The customer users of the case also see the questions in My reviews.', 'La página se abre en su idioma. Los usuarios del cliente en el caso también ven las preguntas en Mis revisiones.')}</p>
        {err && <p className="text-xs text-red-500">{err}</p>}
        {msg && <p className="text-xs text-emerald-600 dark:text-emerald-300">{msg}</p>}

        <div className="flex flex-wrap justify-end gap-2 pt-1">
          {link && onRevoke && link.status !== 'revoked' && (
            <button onClick={async () => { setBusy('revoke'); try { if (await onRevoke(link)) onClose?.(); } finally { setBusy(null); } }} disabled={!!busy}
              className="mr-auto inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-red-200 dark:border-red-500/30 text-red-600 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-500/10 disabled:opacity-50">
              {busy === 'revoke' ? <Loader2 size={13} className="animate-spin" /> : <Ban size={13} />}{L('Revoke link', 'Revocar enlace')}
            </button>
          )}
          <button onClick={copy} disabled={!!busy} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-gray-200 dark:border-white/15 text-gray-700 dark:text-white/85 hover:bg-gray-50 dark:hover:bg-white/5 disabled:opacity-50">
            {busy === 'copy' ? <Loader2 size={13} className="animate-spin" /> : copied ? <Check size={13} /> : <Copy size={13} />}{copied ? L('Copied', 'Copiado') : L('Copy link', 'Copiar enlace')}
          </button>
          <button onClick={send} disabled={!!busy || !recipients.length || badExtra} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-white bg-[#4F6EF7] hover:bg-[#3d5bea] disabled:opacity-50">
            {busy === 'send' ? <Loader2 size={13} className="animate-spin" /> : <Mail size={13} />}{L(`Send by e-mail${recipients.length ? ` (${recipients.length})` : ''}`, `Enviar por correo${recipients.length ? ` (${recipients.length})` : ''}`)}
          </button>
        </div>
    </div>
  );
}
export default QuestionsSendCard;
