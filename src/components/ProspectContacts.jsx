// Invitations → Prospects: the list of people invited or to invite (prospect_contacts), with a suggested role and
// the status of their last invitation. It grows with every send; contacts can also be added by hand (one per line,
// like the recipients) and archived. The compose screen searches this list (ProspectSearch) to add recipients.
import { useEffect, useMemo, useRef, useState } from "react";
import { Archive, ArchiveRestore, Loader2, RefreshCw, Search, UserPlus, Users } from "lucide-react";
import { supabase } from "../lib/supabase.js";
import { INVITE_ROLES, INVITE_STATUS, parseRecipients } from "../lib/prospectInvites.js";

const inp = "w-full border border-gray-200 dark:border-white/15 rounded-lg px-2.5 py-1.5 text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-400";
const card = "rounded-2xl border border-gray-200 dark:border-white/10 bg-white dark:bg-gray-900 p-4";
export const STATUS_TONE = {
  gray: "bg-gray-100 text-gray-600 dark:bg-white/10 dark:text-white/60", blue: "bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300",
  red: "bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300", amber: "bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300",
  green: "bg-green-50 text-green-700 dark:bg-green-900/30 dark:text-green-300",
};

// Status of the last invitation of a contact (null = never invited), with the same labels as the history.
export function contactStatus(c) {
  if (c.unsubscribed) return "unsubscribed";
  if (!c.last_status) return null;
  if (c.last_status === "failed" && c.last_bounced_at) return "bounced";
  if (c.last_status === "sent" && c.last_opened_at) return "opened";
  return c.last_status;
}
export const contactName = c => [c.first_name, c.last_name].filter(Boolean).join(" ");
export const roleLabel = (id, es) => { const r = INVITE_ROLES.find(x => x.id === id); return r ? (es ? r.es : r.en) : ""; };

export async function loadContacts(archived = false) {
  const { data, error } = await supabase.rpc("prospect_contacts_list", { p_archived: archived });
  if (error) throw error;
  return data ?? [];
}

// Status pill of the last invitation, or "Not invited".
export function ContactStatus({ c, es }) {
  const L = (en, sp) => (es ? sp : en);
  const k = contactStatus(c);
  if (!k) return <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${STATUS_TONE.gray}`}>{L("Not invited", "Sin invitar")}</span>;
  const [en, sp, tone] = INVITE_STATUS[k] ?? [k, k, "gray"];
  return <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${STATUS_TONE[tone]}`}>{es ? sp : en}</span>;
}

export function ProspectContacts({ es }) {
  const L = (en, sp) => (es ? sp : en);
  const [rows, setRows] = useState(null);
  const [archived, setArchived] = useState(false);
  const [q, setQ] = useState("");
  const [roleF, setRoleF] = useState("");
  const [statusF, setStatusF] = useState("");
  const [text, setText] = useState("");
  // One prospect in separate fields; "paste a list" keeps the bulk entry (one per line) for many at once.
  const EMPTY = { email: "", first_name: "", last_name: "", company: "" };
  const [one, setOne] = useState(EMPTY);
  const [bulk, setBulk] = useState(false);
  const emailRef = useRef(null);
  const [newRole, setNewRole] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);
  const [addErr, setAddErr] = useState(null);

  async function load() {
    setErr(null);
    try { setRows(await loadContacts(archived)); } catch (e) { setErr(e?.message ?? String(e)); setRows([]); }
  }
  useEffect(() => { setRows(null); load(); }, [archived]); // eslint-disable-line react-hooks/exhaustive-deps

  const oneEmail = one.email.trim().toLowerCase();
  const oneValid = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(oneEmail);
  async function add() {
    const list = bulk ? parseRecipients(text).filter(x => x.valid)
      : oneValid ? [{ email: oneEmail, first_name: one.first_name.trim(), last_name: one.last_name.trim(), company: one.company.trim() }] : [];
    if (!list.length) { setAddErr(bulk ? L("No valid e-mail in the text.", "No hay ningún correo válido en el texto.") : L("Write a valid e-mail.", "Escribe un correo válido.")); return; }
    setBusy(true); setAddErr(null); setMsg(null);
    const { data, error } = await supabase.rpc("prospect_contacts_upsert", {
      p_contacts: list.map(({ email, first_name, last_name, company }) => ({ email, first_name, last_name, company })), p_role: newRole || null, p_source: "manual" });
    setBusy(false);
    if (error) { setAddErr(error.message); return; }
    setMsg(L(`${data.added} added, ${data.updated} already in the list (completed).`, `${data.added} agregados, ${data.updated} ya estaban en la lista (completados).`));
    if (bulk) setText(""); else { setOne(EMPTY); emailRef.current?.focus(); }
    load();
  }
  async function update(c, patch) {
    setRows(rs => rs.map(r => (r.id === c.id ? { ...r, ...patch } : r)));
    const { error } = await supabase.from("prospect_contacts").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", c.id);
    if (error) { setErr(error.message); load(); }
    else if ("archived" in patch) setRows(rs => rs.filter(r => r.id !== c.id));
  }

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (rows ?? []).filter(c => (!t || [c.email, c.first_name, c.last_name, c.company].some(v => String(v ?? "").toLowerCase().includes(t)))
      && (!roleF || c.role === roleF)
      && (!statusF || (statusF === "none" ? !contactStatus(c) : contactStatus(c) === statusF)));
  }, [rows, q, roleF, statusF]);

  return (
    <div className="space-y-4">
      <div className={card}>
        <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide flex items-center gap-1 mb-2"><UserPlus size={12} />{L("Add prospects", "Agregar prospectos")}</p>
        {bulk ? (
          <textarea value={text} onChange={e => setText(e.target.value)} rows={4} className={`${inp} font-mono text-xs`}
            placeholder={L("One per line: e-mail, first name, last name, company\nana@acme.com, Ana, Pérez, ACME", "Uno por línea: correo, nombre, apellido, empresa\nana@acme.com, Ana, Pérez, ACME")} />
        ) : (
          <form onSubmit={e => { e.preventDefault(); if (!busy) add(); }} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
            {[["email", L("E-mail *", "Correo *"), "ana@acme.com", "email"], ["first_name", L("First name", "Nombre"), "Ana", "text"],
              ["last_name", L("Last name", "Apellido"), "Pérez", "text"], ["company", L("Company", "Empresa"), "ACME", "text"]].map(([k, label, ph, type]) => (
              <label key={k} className="block">
                <span className="block text-[11px] text-gray-500 dark:text-white/50 mb-0.5">{label}</span>
                <input ref={k === "email" ? emailRef : undefined} type={type} value={one[k]} placeholder={ph}
                  onChange={e => { setOne(o => ({ ...o, [k]: e.target.value })); setAddErr(null); }}
                  className={`${inp} ${k === "email" && one.email.trim() && !oneValid ? "border-red-400 dark:border-red-500" : ""}`} />
              </label>
            ))}
            <button type="submit" className="hidden" />
          </form>
        )}
        <div className="flex flex-wrap items-center gap-2 mt-2">
          <select value={newRole} onChange={e => setNewRole(e.target.value)} className={`${inp} w-auto`}>
            <option value="">{L("Role to invite (optional)", "Rol a invitar (opcional)")}</option>
            {INVITE_ROLES.map(r => <option key={r.id} value={r.id}>{es ? r.es : r.en}</option>)}
          </select>
          <button type="button" disabled={busy || (bulk ? !text.trim() : !oneValid)} onClick={add} className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 text-white disabled:opacity-40 flex items-center gap-1">
            {busy && <Loader2 size={12} className="animate-spin" />}{L("Add to the list", "Agregar a la lista")}</button>
          <button type="button" onClick={() => { setBulk(b => !b); setAddErr(null); setMsg(null); }} className="text-xs text-blue-600 dark:text-blue-400 hover:underline">
            {bulk ? L("Add one by one", "Agregar uno por uno") : L("Paste a list", "Pegar una lista")}</button>
          <span className="text-[11px] text-gray-400">{L("The recipients of every send are added automatically.", "Los destinatarios de cada envío se agregan solos.")}</span>
        </div>
        {msg && <p className="text-xs text-green-600 mt-2">{msg}</p>}
        {addErr && <p className="text-xs text-red-600 mt-2">{addErr}</p>}
      </div>

      <div className={card}>
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide flex items-center gap-1 mr-auto"><Users size={12} />
            {archived ? L("Archived prospects", "Prospectos archivados") : L("Prospects", "Prospectos")}{rows ? ` (${shown.length}${shown.length !== rows.length ? ` / ${rows.length}` : ""})` : ""}</p>
          <div className="relative">
            <Search size={12} className="absolute left-2 top-2.5 text-gray-400" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder={L("Name, e-mail or company", "Nombre, correo o empresa")} className={`${inp} pl-7 w-56`} />
          </div>
          <select value={roleF} onChange={e => setRoleF(e.target.value)} className={`${inp} w-auto`}>
            <option value="">{L("All roles", "Todos los roles")}</option>
            {INVITE_ROLES.map(r => <option key={r.id} value={r.id}>{es ? r.es : r.en}</option>)}
          </select>
          <select value={statusF} onChange={e => setStatusF(e.target.value)} className={`${inp} w-auto`}>
            <option value="">{L("Any status", "Cualquier estado")}</option>
            <option value="none">{L("Not invited", "Sin invitar")}</option>
            {Object.entries(INVITE_STATUS).map(([k, v]) => <option key={k} value={k}>{es ? v[1] : v[0]}</option>)}
          </select>
          <button type="button" onClick={() => setArchived(a => !a)} className="text-xs text-gray-500 hover:text-blue-600 flex items-center gap-1">
            {archived ? <ArchiveRestore size={12} /> : <Archive size={12} />}{archived ? L("Show active", "Ver activos") : L("Show archived", "Ver archivados")}</button>
          <button type="button" onClick={load} className="text-gray-400 hover:text-blue-600"><RefreshCw size={12} /></button>
        </div>
        {err && <p className="text-xs text-red-600 mb-2">{err}</p>}
        {rows === null ? <Loader2 size={14} className="animate-spin text-gray-400" /> : !shown.length ? (
          <p className="text-xs text-gray-400">{rows.length ? L("No prospect matches the filters.", "Ningún prospecto coincide con los filtros.") : L("No prospects yet: add them above or send invitations.", "Aún no hay prospectos: agrégalos arriba o envía invitaciones.")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-gray-500"><tr className="text-left">
                <th className="py-1 pr-2 font-semibold">{L("Prospect", "Prospecto")}</th>
                <th className="py-1 pr-2 font-semibold">{L("Company", "Empresa")}</th>
                <th className="py-1 pr-2 font-semibold">{L("Role to invite", "Rol a invitar")}</th>
                <th className="py-1 pr-2 font-semibold">{L("Last invitation", "Última invitación")}</th>
                <th className="py-1 font-semibold" />
              </tr></thead>
              <tbody>{shown.map(c => (
                <tr key={c.id} className="border-t border-gray-100 dark:border-white/5 align-top">
                  <td className="py-1.5 pr-2 text-gray-800 dark:text-white/80">{contactName(c) || "—"}<span className="block text-gray-400">{c.email}</span>
                    {c.has_account && <span className="text-[10px] text-green-600">{L("Has an account", "Ya tiene cuenta")}</span>}</td>
                  <td className="py-1.5 pr-2 text-gray-600 dark:text-white/60">{c.company}</td>
                  <td className="py-1.5 pr-2">
                    <select value={c.role ?? ""} onChange={e => update(c, { role: e.target.value || null })} className="border border-gray-200 dark:border-white/15 rounded-md px-1.5 py-0.5 text-xs bg-white dark:bg-gray-800 text-gray-700 dark:text-white/80">
                      <option value="">—</option>
                      {INVITE_ROLES.map(r => <option key={r.id} value={r.id}>{es ? r.es : r.en}</option>)}
                    </select></td>
                  <td className="py-1.5 pr-2"><ContactStatus c={c} es={es} />
                    {c.last_status && <span className="block text-[10px] text-gray-400 mt-0.5">{roleLabel(c.last_role, es)} · {new Date(c.last_at).toLocaleDateString(es ? "es" : "en")}{c.invites > 1 ? ` · ${c.invites} ${L("invitations", "invitaciones")}` : ""}</span>}</td>
                  <td className="py-1.5 text-right">
                    <button type="button" title={archived ? L("Restore", "Restaurar") : L("Archive", "Archivar")} onClick={() => update(c, { archived: !archived })} className="text-gray-400 hover:text-blue-600">
                      {archived ? <ArchiveRestore size={13} /> : <Archive size={13} />}</button></td>
                </tr>))}</tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

// Search box of the compose screen: finds prospects of the list and adds them to the recipients.
export function ProspectSearch({ es, role, inList, onPick }) {
  const L = (en, sp) => (es ? sp : en);
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  useEffect(() => { if (open && rows === null) loadContacts(false).then(setRows).catch(() => setRows([])); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const t = q.trim().toLowerCase();
  const hits = (rows ?? []).filter(c => !inList.has(c.email.toLowerCase())
    && (!t || [c.email, c.first_name, c.last_name, c.company].some(v => String(v ?? "").toLowerCase().includes(t))))
    // Prospects for this role first, then the rest.
    .sort((a, b) => (b.role === role) - (a.role === role)).slice(0, 8);
  return (
    <div className="relative mb-2">
      <Search size={12} className="absolute left-2 top-2.5 text-gray-400" />
      <input value={q} onChange={e => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder={L("Search the prospects list (name, e-mail, company)", "Buscar en la lista de prospectos (nombre, correo, empresa)")} className={`${inp} pl-7`} />
      {open && (
        <div className="absolute z-20 mt-1 w-full rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-gray-900 shadow-lg max-h-72 overflow-auto">
          {rows === null ? <p className="p-2"><Loader2 size={12} className="animate-spin text-gray-400" /></p>
            : !hits.length ? <p className="p-2 text-xs text-gray-400">{L("No prospect found.", "No se encontró ningún prospecto.")}</p>
            : hits.map(c => (
              <button key={c.id} type="button" onMouseDown={e => e.preventDefault()} onClick={() => { onPick(c); setQ(""); }}
                className="w-full text-left px-2.5 py-1.5 text-xs hover:bg-blue-50 dark:hover:bg-white/5 flex items-start gap-2 border-b border-gray-50 dark:border-white/5 last:border-0">
                <span className="flex-1 min-w-0">
                  <span className="text-gray-800 dark:text-white/80">{contactName(c) || c.email}</span>
                  <span className="block text-gray-400 truncate">{c.email}{c.company ? ` · ${c.company}` : ""}</span>
                </span>
                <span className="text-right shrink-0">
                  <ContactStatus c={c} es={es} />
                  <span className="block text-[10px] text-gray-400 mt-0.5">{c.role ? roleLabel(c.role, es) : L("no role", "sin rol")}{c.role && c.role !== role ? ` (${L("other role", "otro rol")})` : ""}</span>
                </span>
              </button>
            ))}
        </div>
      )}
    </div>
  );
}
