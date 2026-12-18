// Partner area: a consultant or firm asks for a Partner account (approved by an administrator),
// then manages its customers, projects, team members and plan. PartnersAdminPanel is the
// administrators' review list (Settings → Partners).
import { useEffect, useMemo, useState } from "react";
import {
  BarChart2, Building2, Check, CheckCircle2, Clock, CreditCard, Crown, Handshake, Layers, Mail, Pencil,
  Plus, RefreshCw, Rocket, Send, Server, Shield, ShieldAlert, UserPlus, Users, X, XCircle, Camera, Trash2, IdCard, ChevronDown, ChevronUp,
  Sparkles, ArrowLeft, Search, Link2,
} from "lucide-react";
import { supabase } from "../lib/supabase.js";
import { CountrySelect, EmptyState, Input, Modal, Select, Textarea } from "../components/ui.jsx";
import { SharedLinksPanel } from "../components/SharedLinks.jsx";
import { Spinner } from "../components/ProfileComponents.jsx";
import { usePartnerContext, PARTNER_LIMIT_LABELS, fmtLimit } from "../hooks/usePartnerContext.js";
import { usePlanConfig, useSystemSettings } from "../hooks/useSystemSettings.jsx";
import { SapIntegrationPanel } from "../components/SapPanels.jsx";
import { sendEmail } from "../lib/utils.js";
import { AiKeysPanel } from "../components/AiKeysPanel.jsx";
import { buildCustomerInviteEmail } from "../lib/customerInviteEmail.js";
import { COMMON_CURRENCIES } from "../lib/costs.js";
import { ValidationRulesEditor } from "../components/ValidationRulesPanel.jsx";
import { ServicePlansEditor } from "../components/ServicePlansEditor.jsx";
import { useT } from "../i18n/index.jsx";
import { SolutionsEditor } from "../components/SolutionsEditor.jsx";
import { CustomerSlaModal } from "../components/SlaPanels.jsx";
import { CustomerStatusPanel } from "../components/CustomerStatusPanel.jsx";
import { CardCarousel } from "../components/CardCarousel.jsx";
import { CustomerPersonBadges } from "../components/CustomerPersonBadges.jsx";
import { loadCustomerDirectory, saveCustomerContacts } from "../lib/customerDirectory.js";
import { DeliveryRequestsPanel, OpenTendersPanel } from "../components/SalesDelivery.jsx";
import { errText as salesErr } from "../lib/sales.js";

const OPEN_CASE_EXCLUDED = ["completed", "closed", "cancelled", "resolved", "terminated"];
const CLOSED_PROJECT = ["cancelled", "completed", "closed", "archived"];
const STATUS_STYLE = {
  pending:   "bg-amber-100 text-amber-800",
  approved:  "bg-green-100 text-green-800",
  rejected:  "bg-red-100 text-red-700",
  suspended: "bg-gray-200 text-gray-700",
};
const CUSTOMER_ROLES = [
  { value: "admin",           label: "Customer admin" },
  { value: "project_manager", label: "Project manager" },
  { value: "key_user",        label: "Key user" },
  { value: "consultant",      label: "Consultant" },
  { value: "final_user",      label: "End user" },
  { value: "viewer",          label: "Viewer" },
];

const errText = (e) => (e?.message ?? String(e ?? "")).replace(/^.*?:\s*(?=[A-Z])/, "") || "Something went wrong";

function PlanBadge({ plan }) {
  return plan === "pro"
    ? <span className="inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-full bg-violet-100 text-violet-800"><Crown size={12} />Pro</span>
    : <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-gray-100 text-gray-700">Free</span>;
}
function StatusBadge({ status }) {
  return <span className={`text-xs font-semibold px-2 py-0.5 rounded-full capitalize ${STATUS_STYLE[status] ?? "bg-gray-100"}`}>{status}</span>;
}
function Banner({ kind = "error", children, onClose }) {
  const cls = kind === "error" ? "bg-red-50 border-red-200 text-red-800" : "bg-green-50 border-green-200 text-green-800";
  return (
    <div className={`flex items-start gap-2 border rounded-xl px-4 py-3 text-sm mb-4 ${cls}`}>
      <div className="flex-1">{children}</div>
      {onClose && <button onClick={onClose} className="opacity-60 hover:opacity-100"><X size={14} /></button>}
    </div>
  );
}

async function loadUsers(ids) {
  const uniq = [...new Set(ids.filter(Boolean))];
  if (!uniq.length) return {};
  const { data } = await supabase.from("users").select("id, full_name, email, avatar_url").in("id", uniq);
  return Object.fromEntries((data ?? []).map(u => [u.id, u]));
}

// ─── Become a Partner ───────────────────────────────────────────────────────
function RequestPartnerCard({ auth, previous, onDone }) {
  const [name, setName] = useState(previous?.name ?? auth.profile?.full_name ?? "");
  const [kind, setKind] = useState("individual");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function submit() {
    setBusy(true); setError(null);
    const { error } = await supabase.rpc("request_partner", { p_name: name, p_kind: kind, p_note: note || null });
    setBusy(false);
    if (error) { setError(errText(error)); return; }
    onDone();
  }

  return (
    <div className="max-w-2xl">
      <div className="bg-white rounded-2xl border border-gray-200 p-6">
        <div className="flex items-center gap-3 mb-2">
          <div className="w-10 h-10 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center"><Handshake size={20} /></div>
          <div>
            <h2 className="text-lg font-bold text-gray-900">Become a Partner</h2>
            <p className="text-sm text-gray-500">Run your own customers, projects and cases on the platform.</p>
          </div>
        </div>
        <ul className="text-sm text-gray-600 space-y-1 my-4 pl-1">
          <li className="flex gap-2"><Check size={15} className="text-green-600 mt-0.5" />Create projects and cases for your own customers</li>
          <li className="flex gap-2"><Check size={15} className="text-green-600 mt-0.5" />Connect each customer's SAP systems</li>
          <li className="flex gap-2"><Check size={15} className="text-green-600 mt-0.5" />Invite your customer's users and your own team</li>
          <li className="flex gap-2"><Clock size={15} className="text-amber-600 mt-0.5" />An administrator reviews the request; you start on the Free plan</li>
        </ul>
        {previous?.status === "rejected" && (
          <Banner>Your previous request was not approved{previous.review_note ? `: ${previous.review_note}` : "."} You can send a new one.</Banner>
        )}
        {error && <Banner onClose={() => setError(null)}>{error}</Banner>}
        <Input label="Partner name" value={name} onChange={e => setName(e.target.value)} placeholder="Your name or your company's name" />
        <Select label="Type" value={kind} onChange={e => setKind(e.target.value)}
          options={[{ value: "individual", label: "Independent consultant" }, { value: "firm", label: "Consulting firm" }]} />
        <Textarea label="Note for the reviewer (optional)" rows={3} value={note} onChange={e => setNote(e.target.value)}
          placeholder="Who are your customers, what will you use the platform for…" />
        <button onClick={submit} disabled={busy || !name.trim()}
          className="inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold rounded-xl px-5 py-2.5 text-sm">
          <Send size={15} />{busy ? "Sending…" : "Send request"}
        </button>
      </div>
    </div>
  );
}

function PendingCard({ partner }) {
  return (
    <div className="max-w-2xl bg-white rounded-2xl border border-amber-200 p-6">
      <div className="flex items-center gap-3">
        <Clock className="text-amber-600" size={22} />
        <div>
          <h2 className="text-lg font-bold text-gray-900">Request sent — {partner.name}</h2>
          <p className="text-sm text-gray-600">An administrator will review it. You'll get a notification when it's approved.</p>
        </div>
      </div>
    </div>
  );
}

// ─── Usage ──────────────────────────────────────────────────────────────────
function usePartnerUsage(partnerId, nonce) {
  const [usage, setUsage] = useState(null);
  useEffect(() => {
    if (!partnerId) return;
    let alive = true;
    (async () => {
      const [cu, pr, ca, me] = await Promise.all([
        supabase.from("customers").select("id", { count: "exact", head: true }).eq("partner_id", partnerId).eq("archived", false),
        supabase.from("projects").select("id, status").eq("partner_id", partnerId),
        supabase.from("cases").select("id", { count: "exact", head: true }).eq("partner_id", partnerId)
          .not("status", "in", `(${OPEN_CASE_EXCLUDED.join(",")})`),
        supabase.from("partner_members").select("user_id", { count: "exact", head: true }).eq("partner_id", partnerId),
      ]);
      if (!alive) return;
      setUsage({
        maxCustomers: cu.count ?? 0,
        maxProjects: (pr.data ?? []).filter(p => !CLOSED_PROJECT.includes(p.status)).length,
        maxOpenCases: ca.count ?? 0,
        maxMembers: me.count ?? 0,
      });
    })();
    return () => { alive = false; };
  }, [partnerId, nonce]);
  return usage;
}

function UsageStrip({ limits, usage }) {
  return (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
      {["maxCustomers", "maxProjects", "maxOpenCases", "maxMembers"].map(k => {
        const meta = PARTNER_LIMIT_LABELS.find(l => l.key === k);
        const lim = limits?.[k];
        const used = usage?.[k];
        const full = lim >= 0 && used >= lim;
        return (
          <div key={k} className={`rounded-xl border p-3 bg-white ${full ? "border-amber-300" : "border-gray-200"}`}>
            <div className="text-xs text-gray-500">{meta.label}</div>
            <div className="text-lg font-bold text-gray-900">
              {used ?? "…"}<span className="text-sm font-medium text-gray-400"> / {fmtLimit(lim, "count")}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ─── Customers ──────────────────────────────────────────────────────────────
function CustomerForm({ partnerId, initial, onSaved, onCancel }) {
  const [f, setF] = useState({
    name: initial?.name ?? "", industry: initial?.industry ?? "", website: initial?.website ?? "",
    country: initial?.country ?? "", contact_name: initial?.contact_name ?? "",
    contact_email: initial?.contact_email ?? "", contact_phone: initial?.contact_phone ?? "", notes: initial?.notes ?? "",
    currency: initial?.currency ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (k) => (e) => setF(p => ({ ...p, [k]: e.target.value }));

  async function save() {
    setBusy(true); setError(null);
    const row = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, typeof v === "string" ? (v.trim() || null) : v]));
    const q = initial?.id
      ? supabase.from("customers").update(row).eq("id", initial.id)
      : supabase.from("customers").insert({ ...row, partner_id: partnerId });
    const { error } = await q;
    setBusy(false);
    if (error) { setError(errText(error)); return; }
    onSaved();
  }

  return (
    <div>
      {error && <Banner onClose={() => setError(null)}>{error}</Banner>}
      <Input label="Customer name" value={f.name} onChange={set("name")} />
      <div className="grid grid-cols-1 md:grid-cols-2 gap-x-4">
        <Input label="Industry" value={f.industry} onChange={set("industry")} />
        <CountrySelect label="Country" value={f.country} onChange={code => setF(p => ({ ...p, country: code }))} />
        <Input label="Website" value={f.website} onChange={set("website")} />
        <Input label="Contact name" value={f.contact_name} onChange={set("contact_name")} />
        <Input label="Contact email" type="email" value={f.contact_email} onChange={set("contact_email")} />
        <Input label="Contact phone" value={f.contact_phone} onChange={set("contact_phone")} />
        <Select label="Currency" value={f.currency} onChange={set("currency")}
          options={[{ value: "", label: "Platform currency (USD)" }, ...COMMON_CURRENCIES.filter(c => c !== "USD").map(c => ({ value: c, label: c }))]} />
      </div>
      <Textarea label="Notes" rows={2} value={f.notes} onChange={set("notes")} />
      <div className="flex gap-2 justify-end">
        <button onClick={onCancel} className="px-4 py-2 text-sm rounded-xl border border-gray-200">Cancel</button>
        <button onClick={save} disabled={busy || !f.name.trim()}
          className="px-4 py-2 text-sm rounded-xl bg-blue-600 text-white font-semibold disabled:opacity-50">
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
    </div>
  );
}

function CustomerUsers({ customer, canManage, partnerName }) {
  // The customer's directory: every person of the customer (name + e-mail), with or without an account or an
  // invitation — the same list offered in every send of the platform (questions, technical report, ...).
  const { lang } = useT();
  const L = (en, es) => (lang === "es" ? es : en);
  const [people, setPeople] = useState(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("key_user");
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(null);
  const [nonce, setNonce] = useState(0);
  // Invitation preview before sending: the person, the language of the e-mail and an optional personal note.
  const [preview, setPreview] = useState(null); // { to, role, name } | null
  const [inviteLang, setInviteLang] = useState(lang === "en" ? "en" : "es");
  const [note, setNote] = useState("");
  const [inviter, setInviter] = useState({ name: "", email: "" });
  useEffect(() => {
    (async () => {
      const { data: { user } = {} } = await supabase.auth.getUser();
      if (!user) return;
      const { data } = await supabase.from("users").select("full_name, email").eq("id", user.id).maybeSingle();
      setInviter({ name: data?.full_name ?? user.user_metadata?.full_name ?? "", email: data?.email ?? user.email ?? "" });
    })();
  }, []);
  const inviteEmail = preview ? buildCustomerInviteEmail({ lang: inviteLang, to: preview.to, name: preview.name, role: preview.role,
    customerName: customer.name, partnerName, inviter, note }) : null;
  const openInvite = (to, toRole, toName) => { setMsg(null); setNote(""); setInviteProjects([...(access[to.trim().toLowerCase()] ?? [])]); setPreview({ to, role: toRole, name: toName }); };
  // Projects each person may see (customer_project_access, by e-mail). The customer's admin sees them all.
  const [projects, setProjects] = useState([]);
  const [access, setAccess] = useState({}); // email → Set(project_id)
  const [projFor, setProjFor] = useState(null); // e-mail whose project list is open
  const [inviteProjects, setInviteProjects] = useState([]);
  const seesAll = r => r === "admin" || r === "account_owner";
  useEffect(() => {
    (async () => {
      const [{ data: pr }, { data: ac }] = await Promise.all([
        supabase.from("projects").select("id, name, status").eq("customer_id", customer.id).order("name"),
        supabase.from("customer_project_access").select("project_id, email").eq("customer_id", customer.id),
      ]);
      setProjects(pr ?? []);
      const by = {};
      (ac ?? []).forEach(a => { (by[a.email] ??= new Set()).add(a.project_id); });
      setAccess(by);
    })();
  }, [customer.id, nonce]);
  async function setProjectAccess(to, projectId, on) {
    const e = to.trim().toLowerCase();
    const { error } = on
      ? await supabase.from("customer_project_access").insert({ customer_id: customer.id, project_id: projectId, email: e })
      : await supabase.from("customer_project_access").delete().eq("project_id", projectId).eq("email", e);
    if (error && error.code !== "23505") { setMsg({ kind: "error", text: errText(error) }); return false; }
    setAccess(prev => { const n = { ...prev }; const set = new Set(n[e] ?? []); on ? set.add(projectId) : set.delete(projectId); n[e] = set; return n; });
    return true;
  }
  const roleLabel = r => r === "account_owner" ? L("Customer account owner", "Dueño de la cuenta del cliente") : (CUSTOMER_ROLES.find(x => x.value === r)?.label ?? r);

  useEffect(() => {
    (async () => {
      const { people: list, error } = await loadCustomerDirectory(customer.id);
      if (error) setMsg({ kind: "error", text: errText(error) });
      setPeople(list ?? []);
    })();
  }, [customer.id, nonce, customer.client_user_id]);

  async function invite(to, toRole, toName) {
    setMsg(null); setBusy(`inv:${to}`);
    try {
      if (toName) await saveCustomerContacts(customer.id, [{ name: toName, email: to, role: toRole }]).catch(() => {});
      const { data, error } = await supabase.rpc("invite_customer_member", { p_customer: customer.id, p_email: to, p_role: toRole });
      if (error) { setMsg({ kind: "error", text: errText(error) }); return; }
      if (!seesAll(toRole)) {
        const have = access[to.trim().toLowerCase()] ?? new Set();
        for (const id of inviteProjects) if (!have.has(id)) await setProjectAccess(to, id, true);
        for (const id of have) if (!inviteProjects.includes(id)) await setProjectAccess(to, id, false);
      }
      let mailed = false;
      if (data !== "linked") {
        try {
          const m = buildCustomerInviteEmail({ lang: inviteLang, to, name: toName, role: toRole, customerName: customer.name, partnerName, inviter, note });
          await sendEmail(to, m.subject, m.html);
          mailed = true;
        } catch { /* the invitation stays valid without the email */ }
      }
      setMsg({ kind: "ok", text: data === "linked"
        ? L(`${to} already has an account — they now have access to ${customer.name}.`, `${to} ya tiene cuenta — ahora tiene acceso a ${customer.name}.`)
        : L(`Invitation saved${mailed ? " and emailed" : ""}. When ${to} signs up with that email, they get access to ${customer.name}.`,
            `Invitación guardada${mailed ? " y enviada por correo" : ""}. Cuando ${to} se registre con ese correo, tendrá acceso a ${customer.name}.`) });
      setName(""); setEmail(""); setPreview(null); setNonce(n => n + 1);
    } finally { setBusy(null); }
  }
  async function addContact() {
    setMsg(null); setBusy("add");
    try {
      await saveCustomerContacts(customer.id, [{ name, email, role }]);
      setMsg({ kind: "ok", text: L(`${name || email} saved in the customer's contacts (not invited).`, `${name || email} guardado en los contactos del cliente (sin invitar).`) });
      setName(""); setEmail(""); setNonce(n => n + 1);
    } catch (e) { setMsg({ kind: "error", text: errText(e) }); }
    setBusy(null);
  }
  async function revoke(to) {
    await supabase.from("customer_invites").update({ status: "revoked" }).eq("customer_id", customer.id).eq("status", "pending").ilike("email", to);
    setNonce(n => n + 1);
  }
  async function removeContact(id) {
    if (!window.confirm(L("Remove this person from the customer's contacts?", "¿Quitar a esta persona de los contactos del cliente?"))) return;
    const { error } = await supabase.from("customer_contacts").delete().eq("id", id);
    if (error) setMsg({ kind: "error", text: errText(error) }); else setNonce(n => n + 1);
  }
  async function changeRole(p, newRole) {
    const q = p.has_access && p.user_id
      ? supabase.from("customer_members").update({ role: newRole }).eq("customer_id", customer.id).eq("user_id", p.user_id)
      : supabase.from("customer_contacts").update({ role: newRole, updated_at: new Date().toISOString() }).eq("id", p.contact_id);
    const { error } = await q;
    if (error) setMsg({ kind: "error", text: errText(error) }); else setNonce(n => n + 1);
  }

  if (!people) return <div className="text-sm text-gray-400 py-2">Loading…</div>;
  const okEmail = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim());
  return (
    <div className="space-y-3">
      {msg && <Banner kind={msg.kind} onClose={() => setMsg(null)}>{msg.text}</Banner>}
      <div className="divide-y divide-gray-100 border border-gray-100 rounded-xl">
        {people.map(p => {
          const owner = p.role === "account_owner";
          const editableRole = canManage && !owner && ((p.has_access && p.user_id) || p.contact_id);
          return (
            <div key={p.email} className="flex flex-wrap items-center justify-between px-3 py-2.5 text-sm gap-x-3 gap-y-1.5">
              <div className="min-w-0 flex-1 basis-56">
                <div className="truncate font-medium">{p.full_name || p.email}</div>
                {p.full_name && <div className="truncate text-xs text-gray-400">{p.email}</div>}
                <div className="mt-1"><CustomerPersonBadges p={p} L={L} /></div>
              </div>
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {editableRole
                  ? <select value={p.role} onChange={e => changeRole(p, e.target.value)} className="text-xs border border-gray-200 rounded-lg px-2 py-1 bg-white">
                      {CUSTOMER_ROLES.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
                    </select>
                  : <span className="text-xs text-gray-500">{roleLabel(p.role)}</span>}
                {seesAll(p.role)
                  ? <span className="text-[11px] text-gray-400">{L("Sees every project", "Ve todos los proyectos")}</span>
                  : <button type="button" onClick={() => setProjFor(projFor === p.email ? null : p.email)} disabled={!canManage && !(access[p.email.toLowerCase()]?.size)}
                      className="text-xs text-gray-600 dark:text-white/60 hover:underline disabled:no-underline">
                      {L("Projects", "Proyectos")} ({access[p.email.toLowerCase()]?.size ?? 0})</button>}
                {canManage && !p.has_access && p.invite_status !== "pending" && (
                  <button onClick={() => openInvite(p.email, p.role === "account_owner" ? "key_user" : p.role, p.full_name)} disabled={!!busy}
                    className="inline-flex items-center gap-1 text-xs text-blue-600 hover:underline disabled:opacity-50"><UserPlus size={12} />{L("Invite", "Invitar")}</button>
                )}
                {canManage && p.invite_status === "pending" && !p.has_access && (
                  <button onClick={() => revoke(p.email)} className="text-xs text-red-600 hover:underline">{L("Revoke", "Revocar")}</button>
                )}
                {p.contact_id && !p.has_access && p.invite_status !== "pending" && (
                  <button onClick={() => removeContact(p.contact_id)} title={L("Remove from contacts", "Quitar de los contactos")} className="text-gray-400 hover:text-red-500"><X size={13} /></button>
                )}
              </span>
              {projFor === p.email && !seesAll(p.role) && (
                <div className="basis-full pl-1 pt-1">
                  {projects.length
                    ? <div className="flex flex-wrap gap-x-4 gap-y-1">
                        {projects.map(pr => (
                          <label key={pr.id} className="inline-flex items-center gap-1.5 text-xs">
                            <input type="checkbox" disabled={!canManage} checked={!!access[p.email.toLowerCase()]?.has(pr.id)}
                              onChange={e => setProjectAccess(p.email, pr.id, e.target.checked)} />
                            {pr.name}
                          </label>
                        ))}
                      </div>
                    : <span className="text-xs text-gray-400">{L("This customer has no projects yet.", "Este cliente aún no tiene proyectos.")}</span>}
                  <p className="text-[11px] text-gray-400 mt-1">{p.role === "project_manager"
                    ? L("They only see these projects and all their cases.", "Solo ve estos proyectos y todos sus casos.")
                    : L("They see these projects, but only the cases they take part in (created, reviewer, key user or assigned).",
                        "Ve estos proyectos, pero solo los casos en los que participa (los que creó, revisa, o donde es usuario clave o está asignado).")}</p>
                </div>
              )}
            </div>
          );
        })}
        {!people.length && <div className="px-3 py-3 text-sm text-gray-400">{L("No customer people yet.", "Aún no hay personas del cliente.")}</div>}
      </div>
      <div className="flex flex-wrap gap-2 items-center">
        <input value={name} onChange={e => setName(e.target.value)} placeholder={L("Name", "Nombre")}
          className="flex-1 min-w-[140px] border border-gray-200 rounded-lg px-3 py-2 text-sm" />
        <input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="user@customer.com"
          className="flex-1 min-w-[180px] border border-gray-200 rounded-lg px-3 py-2 text-sm" />
        <select value={role} onChange={e => setRole(e.target.value)} className="border border-gray-200 rounded-lg px-2 py-2 text-sm bg-white">
          {CUSTOMER_ROLES.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
        </select>
        <button onClick={addContact} disabled={!okEmail || !!busy}
          className="inline-flex items-center gap-1 px-3 py-2 text-sm rounded-lg border border-gray-200 font-semibold disabled:opacity-50">
          <Plus size={14} />{L("Add contact", "Agregar contacto")}
        </button>
        {canManage && (
          <button onClick={() => openInvite(email.trim(), role, name.trim())} disabled={!okEmail || !!busy}
            className="inline-flex items-center gap-1 px-3 py-2 text-sm rounded-lg bg-blue-600 text-white font-semibold disabled:opacity-50">
            <UserPlus size={14} />{L("Invite", "Invitar")}
          </button>
        )}
      </div>
      <p className="text-[11px] text-gray-400">{L("Contacts are offered as recipients in every e-mail of the platform (questions, reports...) even without an account. Invite them when they should sign in.",
        "Los contactos se ofrecen como destinatarios en todos los correos de la plataforma (preguntas, informes...) aunque no tengan cuenta. Invítalos cuando deban entrar a la plataforma.")}</p>

      <Modal open={!!preview} onClose={() => !busy && setPreview(null)} title={L(`Invite ${preview?.name || preview?.to || ""}`, `Invitar a ${preview?.name || preview?.to || ""}`)} wide>
        {preview && inviteEmail && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span className="text-gray-500">{L("To", "Para")}: <b className="text-gray-800 dark:text-white/85">{preview.to}</b> · {roleLabel(preview.role)}</span>
              <span className="ml-auto inline-flex rounded-lg border border-gray-200 dark:border-white/15 overflow-hidden text-xs">
                {[["es", "Español"], ["en", "English"]].map(([k, lbl]) => (
                  <button key={k} type="button" onClick={() => setInviteLang(k)}
                    className={`px-3 py-1.5 font-semibold ${inviteLang === k ? "bg-blue-600 text-white" : "text-gray-600 dark:text-white/60"}`}>{lbl}</button>
                ))}
              </span>
            </div>
            <textarea value={note} onChange={e => setNote(e.target.value)} rows={2}
              placeholder={L("Personal note (optional): it goes in the e-mail, under the introduction", "Nota personal (opcional): va en el correo, debajo de la presentación")}
              className="w-full border border-gray-200 dark:border-white/15 rounded-lg px-3 py-2 text-sm bg-white dark:bg-gray-800" />
            {seesAll(preview.role)
              ? <p className="text-xs text-gray-500">{L("As the customer's admin, they will see every project of the customer.", "Como admin del cliente, verá todos los proyectos del cliente.")}</p>
              : <div className="text-xs">
                  <p className="text-gray-500 mb-1">{preview.role === "project_manager"
                    ? L("Projects they will see (only these and all their cases):", "Proyectos que verá (solo estos y todos sus casos):")
                    : L("Projects they will see (of their cases, only those they take part in):", "Proyectos que verá (de sus casos, solo aquellos en los que participe):")}</p>
                  {projects.length
                    ? <div className="flex flex-wrap gap-x-4 gap-y-1">
                        {projects.map(pr => (
                          <label key={pr.id} className="inline-flex items-center gap-1.5">
                            <input type="checkbox" checked={inviteProjects.includes(pr.id)}
                              onChange={e => setInviteProjects(v => e.target.checked ? [...v, pr.id] : v.filter(x => x !== pr.id))} />
                            {pr.name}
                          </label>
                        ))}
                      </div>
                    : <span className="text-gray-400">{L("This customer has no projects yet; assign them later from the list.", "Este cliente aún no tiene proyectos; asígnalos después desde la lista.")}</span>}
                </div>}
            <p className="text-xs text-gray-500">{L("Subject", "Asunto")}: <span className="text-gray-800 dark:text-white/85">{inviteEmail.subject}</span></p>
            <iframe title="invite-preview" srcDoc={inviteEmail.html} sandbox="" className="w-full h-[520px] rounded-xl border border-gray-200 dark:border-white/10 bg-[#0B0F1A]" />
            <p className="text-[11px] text-gray-400">{L("If this person already has an account, they get access right away and no e-mail is sent.", "Si esta persona ya tiene cuenta, obtiene acceso de inmediato y no se envía el correo.")}</p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setPreview(null)} disabled={!!busy} className="px-4 py-2 text-sm rounded-xl border border-gray-200 dark:border-white/15">{L("Cancel", "Cancelar")}</button>
              <button type="button" onClick={() => invite(preview.to, preview.role, preview.name)} disabled={!!busy}
                className="inline-flex items-center gap-1 px-4 py-2 text-sm rounded-xl bg-blue-600 text-white font-semibold disabled:opacity-50">
                <Send size={14} />{busy ? L("Sending…", "Enviando…") : L("Send invitation", "Enviar invitación")}</button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

function CustomersTab({ partner, canManage, onChanged, auth }) {
  const [rows, setRows] = useState(null);
  const [editing, setEditing] = useState(null);   // customer row or {} for new
  const { lang } = useT();
  const L = (en, es) => (lang === "es" ? es : en);
  // Customer cards and their sections (users, SAP, status, SLA) start folded; what is open is kept for the session.
  const readSet = k => { try { return new Set(JSON.parse(sessionStorage.getItem(k) ?? "[]")); } catch { return new Set(); } };
  const [openCust, setOpenCust] = useState(() => readSet("partner_customers_open"));
  const [openSec, setOpenSec] = useState(() => readSet("partner_customer_sections_open"));
  const flip = (setter, k) => id => setter(prev => {
    const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id);
    try { sessionStorage.setItem(k, JSON.stringify([...n])); } catch {}
    return n;
  });
  const toggleCust = flip(setOpenCust, "partner_customers_open");
  const toggleSec = flip(setOpenSec, "partner_customer_sections_open");
  const [nonce, setNonce] = useState(0);
  const [projectsBy, setProjectsBy] = useState({});

  useEffect(() => {
    (async () => {
      const [{ data }, { data: pr }] = await Promise.all([
        supabase.from("customers").select("*").eq("partner_id", partner.id).order("name"),
        supabase.from("projects").select("id, customer_id, status").eq("partner_id", partner.id),
      ]);
      setRows(data ?? []);
      const by = {};
      (pr ?? []).forEach(p => { if (p.customer_id) by[p.customer_id] = (by[p.customer_id] ?? 0) + 1; });
      setProjectsBy(by);
    })();
  }, [partner.id, nonce]);

  async function setArchived(c, archived) {
    await supabase.from("customers").update({ archived }).eq("id", c.id);
    setNonce(n => n + 1); onChanged();
  }

  if (!rows) return <Spinner />;
  const active = rows.filter(r => !r.archived);
  const archived = rows.filter(r => r.archived);
  return (
    <div className="space-y-4">
      {canManage && (
        <div className="flex justify-end">
          <button onClick={() => setEditing({})} className="inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-xl px-4 py-2 text-sm">
            <Plus size={15} />{L("New customer", "Nuevo cliente")}
          </button>
        </div>
      )}
      {!active.length && <EmptyState Icon={Building2} title="No customers yet" subtitle="Add the companies you work for, then create their projects." />}
      {active.map(c => {
        const open = openCust.has(c.id);
        const nProj = projectsBy[c.id] ?? 0;
        const sections = [
          { id: "users", Icon: Users, label: L("Users", "Usuarios"),
            body: () => <CustomerUsers customer={c} canManage={canManage} partnerName={partner.name} /> },
          { id: "sap", Icon: Server, label: L("SAP systems", "Sistemas SAP"),
            body: () => (
              <div>
                <p className="text-xs text-gray-500 mb-3">
                  {L(`Development / sandbox systems of this customer. Your plan allows ${fmtLimit(partner.limits?.maxSapEnvs, "count").toLowerCase()} SAP environment(s) per customer${partner.limits?.projectVpn ? "" : "; per-project VPNs need the Pro plan"}.`,
                     `Sistemas de desarrollo / sandbox de este cliente. Tu plan permite ${fmtLimit(partner.limits?.maxSapEnvs, "count").toLowerCase()} ambiente(s) SAP por cliente${partner.limits?.projectVpn ? "" : "; las VPN por proyecto requieren el plan Pro"}.`)}
                </p>
                <SapIntegrationPanel clientId={c.id} auth={auth} editable={canManage} />
              </div>
            ) },
          { id: "status", Icon: BarChart2, label: L("Status", "Estatus"),
            hint: nProj ? null : L("No projects", "Sin proyectos"),
            body: () => nProj ? <CustomerStatusPanel customer={c} partnerId={partner.id} auth={auth} />
                              : <p className="text-sm text-gray-400">{L("This customer has no projects yet.", "Este cliente aún no tiene proyectos.")}</p> },
          { id: "sla", Icon: Shield, label: "SLA", hint: c.sla ? L("Own SLA", "SLA propio") : null,
            body: () => <CustomerSlaModal inline customer={c} lang={lang} canManage={canManage} onSaved={() => setNonce(n => n + 1)} /> },
        ];
        return (
          <div key={c.id} className="bg-white rounded-2xl border border-gray-200 overflow-hidden">
            <div className="flex items-center gap-3 px-4 py-3">
              <button type="button" onClick={() => toggleCust(c.id)} className="flex-1 min-w-0 flex items-center gap-3 text-left">
                <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center flex-shrink-0"><Building2 size={18} /></div>
                <div className="flex-1 min-w-0">
                  <div className="font-semibold text-gray-900 truncate">{c.name}</div>
                  <div className="text-xs text-gray-500 truncate">
                    {[c.industry, c.country, c.contact_name, `${nProj} ${nProj === 1 ? L("project", "proyecto") : L("projects", "proyectos")}`].filter(Boolean).join(" · ")}
                  </div>
                </div>
                {open ? <ChevronUp size={18} className="text-gray-400 flex-shrink-0" /> : <ChevronDown size={18} className="text-gray-400 flex-shrink-0" />}
              </button>
            </div>
            {open && (
              <div className="border-t border-gray-100 p-3 space-y-2">
                {sections.map(sec => {
                  const key = `${c.id}:${sec.id}`;
                  const secOpen = openSec.has(key);
                  return (
                    <div key={sec.id} className="rounded-xl border border-gray-200 bg-gray-50 overflow-hidden">
                      <button type="button" onClick={() => toggleSec(key)} className="w-full flex items-center gap-2 px-4 py-2.5 text-left hover:bg-gray-100">
                        <sec.Icon size={15} className="text-blue-600" />
                        <span className="text-sm font-semibold text-gray-800 flex-1">{sec.label}</span>
                        {sec.hint && <span className="text-[11px] text-gray-400">{sec.hint}</span>}
                        {secOpen ? <ChevronUp size={16} className="text-gray-400" /> : <ChevronDown size={16} className="text-gray-400" />}
                      </button>
                      {secOpen && <div className="px-4 pb-4 pt-2 border-t border-gray-100 bg-white">{sec.body()}</div>}
                    </div>
                  );
                })}
                {canManage && (
                  <div className="flex justify-end items-center gap-4 pt-1 px-1">
                    <button onClick={() => setEditing(c)} className="inline-flex items-center gap-1 text-xs text-gray-500 hover:text-gray-800"><Pencil size={13} />{L("Edit customer", "Editar cliente")}</button>
                    <button onClick={() => setArchived(c, true)} className="text-xs text-gray-400 hover:text-red-600">{L("Archive", "Archivar")}</button>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
      {archived.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-gray-500">Archived customers ({archived.length})</summary>
          <div className="mt-2 space-y-1">
            {archived.map(c => (
              <div key={c.id} className="flex items-center justify-between px-3 py-2 bg-gray-50 rounded-lg">
                <span>{c.name}</span>
                {canManage && <button onClick={() => setArchived(c, false)} className="text-xs text-blue-600 hover:underline">Restore</button>}
              </div>
            ))}
          </div>
        </details>
      )}
      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing?.id ? "Edit customer" : "New customer"} wide>
        {editing && <CustomerForm partnerId={partner.id} initial={editing.id ? editing : null}
          onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); setNonce(n => n + 1); onChanged(); }} />}
      </Modal>
    </div>
  );
}

// ─── Projects ───────────────────────────────────────────────────────────────
// One folded card per customer with its projects inside. Which customers are open is remembered for the session,
// so coming back from a project shows the list as it was left.
const PROJ_OPEN_KEY = "partner_projects_open";
function ProjectsTab({ partner, onNavigate }) {
  const { lang } = useT();
  const L = (en, es) => (lang === "es" ? es : en);
  const [rows, setRows] = useState(null);
  const [openIds, setOpenIds] = useState(() => {
    try { return new Set(JSON.parse(sessionStorage.getItem(PROJ_OPEN_KEY) ?? "[]")); } catch { return new Set(); }
  });
  useEffect(() => {
    supabase.from("projects").select("id, name, status, customer_id, created_at, customer:customer_id(name), cases(id, status)")
      .eq("partner_id", partner.id).order("created_at", { ascending: false })
      .then(({ data }) => setRows(data ?? []));
  }, [partner.id]);
  const groups = useMemo(() => {
    const by = new Map();
    (rows ?? []).forEach(p => {
      const k = p.customer_id ?? "_internal";
      if (!by.has(k)) by.set(k, { id: k, name: p.customer?.name ?? L("Internal (no customer)", "Interno (sin cliente)"), projects: [] });
      by.get(k).projects.push(p);
    });
    return [...by.values()].sort((a, b) => (a.id === "_internal") - (b.id === "_internal") || a.name.localeCompare(b.name));
  }, [rows, lang]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = id => setOpenIds(prev => {
    const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id);
    try { sessionStorage.setItem(PROJ_OPEN_KEY, JSON.stringify([...n])); } catch {}
    return n;
  });
  const openCount = cs => (cs ?? []).filter(c => !OPEN_CASE_EXCLUDED.includes(c.status)).length;
  if (!rows) return <Spinner />;
  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <button onClick={() => onNavigate?.("projects")} className="inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-xl px-4 py-2 text-sm">
          <Plus size={15} />{L("New project", "Nuevo proyecto")}
        </button>
      </div>
      {!rows.length && <EmptyState Icon={Layers} title={L("No projects yet", "Aún no hay proyectos")} subtitle={L("Create one from Projects → New project and pick one of your customers.", "Crea uno desde Proyectos → Nuevo proyecto y elige uno de tus clientes.")} />}
      {groups.map(g => {
        const open = openIds.has(g.id);
        const openCases = g.projects.reduce((n, p) => n + openCount(p.cases), 0);
        const allCases = g.projects.reduce((n, p) => n + (p.cases ?? []).length, 0);
        return (
          <div key={g.id} className="bg-white rounded-2xl border border-gray-200 overflow-hidden">
            <button type="button" onClick={() => toggle(g.id)} className="w-full text-left flex items-center gap-3 px-4 py-3 hover:bg-gray-50">
              <Building2 size={18} className="text-blue-600 flex-shrink-0" />
              <div className="flex-1 min-w-0">
                <div className="font-bold text-gray-900 truncate">{g.name}</div>
                <div className="text-xs text-gray-500">
                  {g.projects.length} {g.projects.length === 1 ? L("project", "proyecto") : L("projects", "proyectos")} · {openCases} {L("open", "abiertos")} / {allCases} {L("cases", "casos")}
                </div>
              </div>
              {open ? <ChevronUp size={18} className="text-gray-400" /> : <ChevronDown size={18} className="text-gray-400" />}
            </button>
            {open && (
              <div className="border-t border-gray-100 p-3 grid gap-2 sm:grid-cols-2">
                {g.projects.map(p => {
                  const oc = openCount(p.cases);
                  return (
                    <button key={p.id} onClick={() => onNavigate?.("projects", { projectId: p.id })}
                      className="text-left flex items-center gap-3 bg-gray-50 rounded-xl border border-gray-200 px-4 py-3 hover:border-blue-300 hover:bg-gray-100">
                      <Layers size={16} className="text-blue-600 flex-shrink-0" />
                      <div className="flex-1 min-w-0">
                        <div className="font-semibold text-gray-900 truncate">{p.name}</div>
                        <div className="text-xs text-gray-500">{oc} {L("open", "abiertos")} / {(p.cases ?? []).length} {L("cases", "casos")}</div>
                      </div>
                      <span className="text-xs text-gray-500 capitalize">{String(p.status ?? "").replace(/_/g, " ")}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ─── Validations (Pro) ──────────────────────────────────────────────────────
function ValidationsTab({ partner, canManage }) {
  const [customers, setCustomers] = useState([]);
  const [customerId, setCustomerId] = useState("");
  useEffect(() => {
    supabase.from("customers").select("id, name").eq("partner_id", partner.id).eq("archived", false).order("name")
      .then(({ data }) => setCustomers(data ?? []));
  }, [partner.id]);
  const allowed = canManage && !!partner.limits?.validations;
  return (
    <div className="space-y-6 max-w-4xl">
      {!partner.limits?.validations && (
        <Banner>Custom validation rules are part of the Partner Pro plan. On Free, your cases follow the platform's global rules.</Banner>
      )}
      <div className="bg-white rounded-2xl border border-gray-200 p-5">
        <p className="font-bold text-gray-900 text-sm">Rules for all of {partner.name}</p>
        <p className="text-xs text-gray-500 mt-0.5 mb-4">Override the platform's global rules for every customer and project of this partner (Global → Partner → Customer → Project).</p>
        <ValidationRulesEditor level="partner" entityId={partner.id} canEdit={allowed} />
      </div>
      <div className="bg-white rounded-2xl border border-gray-200 p-5">
        <p className="font-bold text-gray-900 text-sm">Rules for one customer</p>
        <p className="text-xs text-gray-500 mt-0.5 mb-3">Projects can override these again in the project's Validations tab.</p>
        <select value={customerId} onChange={e => setCustomerId(e.target.value)} className="mb-4 w-full sm:w-80 text-sm border border-gray-200 rounded-lg px-3 py-2 bg-white">
          <option value="">— Choose a customer —</option>
          {customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        {customerId && <ValidationRulesEditor key={customerId} level="client" entityId={customerId} parentPartnerId={partner.id} canEdit={allowed} />}
      </div>
    </div>
  );
}

// ─── Members ────────────────────────────────────────────────────────────────
// Partner team roles: only inside this partner (they never change the person's platform role).
const PARTNER_ROLES = [
  { value: "admin",           en: "Partner admin",   es: "Admin del partner", hint: ["Everything of the partner", "Todo el partner"] },
  { value: "area_leader",     en: "Area leader",     es: "Líder de área",     hint: ["Assigned customers / projects, all their cases", "Clientes / proyectos asignados, todos sus casos"] },
  { value: "project_manager", en: "Project manager", es: "Project manager",   hint: ["Assigned customers / projects, all their cases", "Clientes / proyectos asignados, todos sus casos"] },
  { value: "consultant",      en: "Consultant",      es: "Consultor",         hint: ["Assigned projects, only the cases they work on", "Proyectos asignados, solo los casos donde participa"] },
  { value: "viewer",          en: "Viewer",          es: "Observador",        hint: ["Assigned customers / projects, read only", "Clientes / proyectos asignados, solo lectura"] },
];
const FULL_PARTNER_ROLES = ["owner", "admin"];

function MembersTab({ partner, canManage, isOwner, myId, onChanged }) {
  const { lang } = useT();
  const L = (en, es) => (lang === "es" ? es : en);
  const roleName = r => r === "owner" ? "Owner" : (PARTNER_ROLES.find(x => x.value === r)?.[lang === "es" ? "es" : "en"] ?? r);
  const [rows, setRows] = useState(null);
  const [users, setUsers] = useState({});
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("consultant");
  const [msg, setMsg] = useState(null);
  const [nonce, setNonce] = useState(0);
  const [sellers, setSellers] = useState({});
  // What each person may see: whole customers and / or single projects (partner_member_access).
  const [customers, setCustomers] = useState([]);
  const [projects, setProjects] = useState([]);
  const [access, setAccess] = useState({}); // user_id → { customers: Set, projects: Set }
  const [accessFor, setAccessFor] = useState(null);

  useEffect(() => {
    supabase.from("sellers").select("user_id, status, partner_id").eq("partner_id", partner.id)
      .then(({ data }) => setSellers(Object.fromEntries((data ?? []).map(s => [s.user_id, s.status]))));
  }, [partner.id, nonce]);
  async function toggleSeller(uid, on) {
    const { error } = await supabase.rpc("partner_set_seller", { p_partner: partner.id, p_user: uid, p_on: on });
    if (error) setMsg({ kind: "error", text: salesErr(error) }); else setNonce(n => n + 1);
  }

  useEffect(() => {
    (async () => {
      const [{ data }, { data: cu }, { data: pr }, { data: ac }] = await Promise.all([
        supabase.rpc("partner_people", { p_partner: partner.id }),
        supabase.from("customers").select("id, name").eq("partner_id", partner.id).eq("archived", false).order("name"),
        supabase.from("projects").select("id, name, customer_id").eq("partner_id", partner.id).order("name"),
        supabase.from("partner_member_access").select("user_id, customer_id, project_id").eq("partner_id", partner.id),
      ]);
      setRows(data ?? []);
      setUsers(Object.fromEntries((data ?? []).map(r => [r.user_id, r])));
      setCustomers(cu ?? []); setProjects(pr ?? []);
      const by = {};
      (ac ?? []).forEach(a => {
        const x = (by[a.user_id] ??= { customers: new Set(), projects: new Set() });
        if (a.customer_id) x.customers.add(a.customer_id); else x.projects.add(a.project_id);
      });
      setAccess(by);
    })();
  }, [partner.id, nonce]);

  async function add() {
    setMsg(null);
    const { error } = await supabase.rpc("add_partner_member", { p_partner: partner.id, p_email: email, p_role: role });
    if (error) { setMsg({ kind: "error", text: errText(error) }); return; }
    setMsg({ kind: "ok", text: FULL_PARTNER_ROLES.includes(role)
      ? L(`${email} added to ${partner.name}.`, `${email} agregado a ${partner.name}.`)
      : L(`${email} added to ${partner.name}. Now assign the customers / projects they may see (Access).`,
          `${email} agregado a ${partner.name}. Ahora asígnale los clientes / proyectos que puede ver (Acceso).`) });
    setEmail(""); setNonce(n => n + 1); onChanged();
  }
  async function changeRole(uid, r) {
    const { error } = await supabase.from("partner_members").update({ role: r }).eq("partner_id", partner.id).eq("user_id", uid);
    if (error) setMsg({ kind: "error", text: errText(error) }); else setNonce(n => n + 1);
  }
  async function setGrant(uid, kind, id, on) {
    const col = kind === "customer" ? "customer_id" : "project_id";
    const { error } = on
      ? await supabase.from("partner_member_access").insert({ partner_id: partner.id, user_id: uid, [col]: id })
      : await supabase.from("partner_member_access").delete().eq("partner_id", partner.id).eq("user_id", uid).eq(col, id);
    if (error && error.code !== "23505") { setMsg({ kind: "error", text: errText(error) }); return; }
    setAccess(prev => {
      const cur = prev[uid] ?? { customers: new Set(), projects: new Set() };
      const x = { customers: new Set(cur.customers), projects: new Set(cur.projects) };
      const set = kind === "customer" ? x.customers : x.projects;
      on ? set.add(id) : set.delete(id);
      return { ...prev, [uid]: x };
    });
  }

  if (!rows) return <Spinner />;
  const internal = projects.filter(p => !p.customer_id);
  return (
    <div className="space-y-4 max-w-3xl">
      {msg && <Banner kind={msg.kind} onClose={() => setMsg(null)}>{msg.text}</Banner>}
      <div className="bg-white rounded-2xl border border-gray-200 divide-y divide-gray-100">
        {rows.map(r => {
          const full = FULL_PARTNER_ROLES.includes(r.role);
          const a = access[r.user_id] ?? { customers: new Set(), projects: new Set() };
          const nAccess = a.customers.size + a.projects.size;
          const open = accessFor === r.user_id && !full;
          return (
            <div key={r.user_id} className="px-4 py-3 text-sm">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <div className="flex-1 min-w-[12rem]">
                  <div className="font-medium text-gray-900 truncate">{users[r.user_id]?.full_name || users[r.user_id]?.email || "Unknown user"}{r.user_id === myId ? L(" (you)", " (tú)") : ""}</div>
                  <div className="text-xs text-gray-500 truncate">{users[r.user_id]?.email}</div>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  {canManage
                    ? <label className="text-xs text-gray-600 flex items-center gap-1" title={L("Sellers register opportunities and sell for this partner (Sales)", "Los vendedores registran oportunidades y venden para este partner (Ventas)")}>
                        <input type="checkbox" checked={sellers[r.user_id] === "approved"} onChange={e => toggleSeller(r.user_id, e.target.checked)} />{L("Seller", "Vendedor")}
                      </label>
                    : sellers[r.user_id] === "approved" && <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-violet-100 text-violet-700">{L("Seller", "Vendedor")}</span>}
                  {canManage && r.role !== "owner" && r.user_id !== myId
                    ? <select value={r.role} onChange={e => changeRole(r.user_id, e.target.value)} className="text-xs border border-gray-200 rounded-lg px-2 py-1 bg-white">
                        {PARTNER_ROLES.map(x => <option key={x.value} value={x.value}>{lang === "es" ? x.es : x.en}</option>)}
                        {isOwner && <option value="owner">Owner</option>}
                      </select>
                    : <span className="text-xs font-semibold text-gray-600">{roleName(r.role)}</span>}
                  {full
                    ? <span className="text-[11px] text-gray-400">{L("Sees everything", "Ve todo")}</span>
                    : <button type="button" onClick={() => setAccessFor(open ? null : r.user_id)}
                        className={`text-xs font-semibold hover:underline ${nAccess ? "text-blue-600" : "text-amber-600"}`}>
                        {L("Access", "Acceso")} ({nAccess}){open ? " ▴" : " ▾"}</button>}
                </div>
              </div>
              {!full && <p className="text-[11px] text-gray-400 mt-1">{(PARTNER_ROLES.find(x => x.value === r.role)?.hint ?? ["", ""])[lang === "es" ? 1 : 0]}{!nAccess ? L(" · nothing assigned yet", " · aún sin nada asignado") : ""}</p>}
              {open && (
                <div className="mt-3 rounded-xl border border-gray-200 bg-gray-50 p-3 space-y-3">
                  {customers.map(c => {
                    const whole = a.customers.has(c.id);
                    const cps = projects.filter(p => p.customer_id === c.id);
                    return (
                      <div key={c.id}>
                        <label className="flex items-center gap-2 text-sm font-semibold text-gray-800">
                          <input type="checkbox" disabled={!canManage} checked={whole} onChange={e => setGrant(r.user_id, "customer", c.id, e.target.checked)} />
                          <Building2 size={14} className="text-blue-600" />{c.name}
                          <span className="text-[11px] font-normal text-gray-400">{L("whole customer (also future projects)", "cliente completo (también proyectos futuros)")}</span>
                        </label>
                        {cps.length > 0 && (
                          <div className="pl-7 mt-1 flex flex-wrap gap-x-4 gap-y-1">
                            {cps.map(p => (
                              <label key={p.id} className={`inline-flex items-center gap-1.5 text-xs ${whole ? "text-gray-400" : "text-gray-700"}`}>
                                <input type="checkbox" disabled={!canManage || whole} checked={whole || a.projects.has(p.id)}
                                  onChange={e => setGrant(r.user_id, "project", p.id, e.target.checked)} />{p.name}
                              </label>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {internal.length > 0 && (
                    <div>
                      <div className="text-sm font-semibold text-gray-800 flex items-center gap-2"><Layers size={14} className="text-blue-600" />{L("Internal projects (no customer)", "Proyectos internos (sin cliente)")}</div>
                      <div className="pl-7 mt-1 flex flex-wrap gap-x-4 gap-y-1">
                        {internal.map(p => (
                          <label key={p.id} className="inline-flex items-center gap-1.5 text-xs text-gray-700">
                            <input type="checkbox" disabled={!canManage} checked={a.projects.has(p.id)} onChange={e => setGrant(r.user_id, "project", p.id, e.target.checked)} />{p.name}
                          </label>
                        ))}
                      </div>
                    </div>
                  )}
                  {!customers.length && !internal.length && <p className="text-xs text-gray-400">{L("This partner has no customers or projects yet.", "Este partner aún no tiene clientes ni proyectos.")}</p>}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {canManage && (
        <div className="bg-white rounded-2xl border border-gray-200 p-4">
          <div className="text-sm font-semibold text-gray-800 mb-1">{L("Add a team member", "Agregar al equipo")}</div>
          <p className="text-xs text-gray-500 mb-3">{L("They need an approved account on the platform. Admins see and manage everything of the partner; the other roles see only the customers / projects you assign them.",
            "Necesita una cuenta aprobada en la plataforma. Los admins ven y gestionan todo el partner; los demás roles solo ven los clientes / proyectos que les asignes.")}</p>
          <div className="flex flex-wrap gap-2">
            <input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="colleague@company.com"
              className="flex-1 min-w-[200px] border border-gray-200 rounded-lg px-3 py-2 text-sm" />
            <select value={role} onChange={e => setRole(e.target.value)} className="border border-gray-200 rounded-lg px-2 py-2 text-sm bg-white">
              {PARTNER_ROLES.map(x => <option key={x.value} value={x.value}>{lang === "es" ? x.es : x.en}</option>)}
            </select>
            <button onClick={add} disabled={!email.includes("@")}
              className="inline-flex items-center gap-1 px-3 py-2 text-sm rounded-lg bg-blue-600 text-white font-semibold disabled:opacity-50">
              <UserPlus size={14} />{L("Add", "Agregar")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Plan ───────────────────────────────────────────────────────────────────
function PlanTab({ partner, auth, canManage }) {
  const planCfg = usePlanConfig();
  const ss = useSystemSettings();
  const partnerPlans = planCfg.config?.partner ?? {};
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const proPrice = (ss.settings?.plan_prices ?? {}).partner_pro?.amount ?? partnerPlans.pro?.price ?? null;
  // Online checkout only when Settings → Pricing → Payments is on and set up; otherwise a request
  // the platform administrator approves.
  const online = planCfg.payOnline("partner", "pro");
  const priceId = (ss.settings?.stripe_price_ids ?? {}).partner_pro;
  const [pendingReq, setPendingReq] = useState(null);
  const [sentMsg, setSentMsg] = useState(null);
  useEffect(() => {
    supabase.from("plan_requests").select("id, created_at").eq("partner_id", partner.id).eq("status", "pending").maybeSingle()
      .then(({ data }) => setPendingReq(data ?? null), () => {});
  }, [partner.id]);

  async function requestPro() {
    setBusy(true); setError(null);
    try {
      const id = await planCfg.requestUpgrade("partner", "pro", { partnerId: partner.id });
      setPendingReq({ id }); setSentMsg("Request sent. The platform administrator will review it and you will get a notification.");
    } catch (e) { setError(e.message); }
    setBusy(false);
  }

  async function upgrade() {
    setBusy(true); setError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch("/api/stripe-checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token ?? ""}` },
        body: JSON.stringify({ priceId, partnerId: partner.id, planKey: "pro", roleType: "partner",
          successUrl: `${window.location.origin}?stripe=success&plan=partner_pro`, cancelUrl: `${window.location.origin}?stripe=cancel` }),
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok || !out.url) throw new Error(out.error || "Checkout is not available right now");
      window.location.href = out.url;
    } catch (e) { setError(e.message); setBusy(false); }
  }

  const plans = ["free", "pro"].map(k => ({ key: k, limits: { ...(k === "pro"
    ? { maxCustomers: -1, maxProjects: -1, maxOpenCases: -1, maxMembers: 5, maxSapEnvs: -1, projectVpn: true, sapImplementation: true, validations: true, proposals: true }
    : { maxCustomers: 1, maxProjects: 1, maxOpenCases: 3, maxMembers: 1, maxSapEnvs: 1, projectVpn: false, sapImplementation: false, validations: false, proposals: true }),
    ...(partnerPlans[k] ?? {}) } }));

  return (
    <div className="max-w-3xl space-y-4">
      {error && <Banner onClose={() => setError(null)}>{error}</Banner>}
      <div className="grid md:grid-cols-2 gap-4">
        {plans.map(({ key, limits }) => {
          const current = partner.plan === key;
          return (
            <div key={key} className={`rounded-2xl border-2 p-5 bg-white ${current ? "border-blue-500" : "border-gray-200"}`}>
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2"><PlanBadge plan={key} />{current && <span className="text-xs text-blue-700 font-semibold">Current plan</span>}</div>
                {key === "pro" && proPrice ? <span className="text-sm font-bold text-gray-900">${proPrice}/mo</span> : null}
              </div>
              <ul className="space-y-1.5 text-sm">
                {PARTNER_LIMIT_LABELS.map(l => (
                  <li key={l.key} className="flex justify-between gap-3">
                    <span className="text-gray-600">{l.label}</span>
                    <span className={`font-semibold ${l.kind === "flag" && !limits[l.key] ? "text-gray-300" : "text-gray-900"}`}>{fmtLimit(limits[l.key], l.kind)}</span>
                  </li>
                ))}
              </ul>
              {key === "pro" && partner.plan !== "pro" && partner.role === "owner" && (
                online
                  ? <button onClick={upgrade} disabled={busy} className="mt-4 w-full inline-flex justify-center items-center gap-2 bg-violet-600 hover:bg-violet-700 text-white font-semibold rounded-xl px-4 py-2.5 text-sm disabled:opacity-50">
                      <Rocket size={15} />{busy ? "Opening checkout…" : "Upgrade to Pro"}
                    </button>
                  : pendingReq
                    ? <p className="mt-4 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">{sentMsg ?? "Upgrade requested — waiting for the platform administrator."}</p>
                    : <button onClick={requestPro} disabled={busy} className="mt-4 w-full inline-flex justify-center items-center gap-2 bg-violet-600 hover:bg-violet-700 text-white font-semibold rounded-xl px-4 py-2.5 text-sm disabled:opacity-50">
                        <Rocket size={15} />{busy ? "Sending…" : "Request upgrade to Pro"}
                      </button>
              )}
            </div>
          );
        })}
      </div>
      {partner.kind === "direct" && <p className="text-xs text-gray-500">This account was created from a customer company that works directly with the platform.</p>}
    </div>
  );
}

// ─── Partner area ───────────────────────────────────────────────────────────
// Each partner's own service-plan catalog (UE plans) used in its service proposals.
function PartnerServicePlansTab({ partner, canManage }) {
  const { lang } = useT();
  const [state, setState] = useState({ loading: true, value: null, fallback: null });
  useEffect(() => {
    let alive = true;
    Promise.all([
      supabase.from("partners").select("service_plans").eq("id", partner.id).maybeSingle(),
      supabase.from("system_settings").select("value").eq("key", "service_plans_default").maybeSingle(),
    ]).then(([{ data: pr }, { data: st }]) => { if (alive) setState({ loading: false, value: pr?.service_plans ?? null, fallback: st?.value ?? null }); });
    return () => { alive = false; };
  }, [partner.id]);
  if (state.loading) return <Spinner />;
  return (
    <div className="space-y-3">
      {!state.value && (
        <p className="text-xs text-gray-500">{lang === "es"
          ? "Aún usas los planes por defecto de la plataforma. Ajusta tus tarifas y guarda para tener tu propio catálogo."
          : "You are using the platform's default plans. Adjust your rates and save to have your own catalog."}</p>
      )}
      <ServicePlansEditor value={state.value} fallback={state.fallback} lang={lang}
        hint={lang === "es"
          ? "Tus planes mensuales en UE (1 UE = un consultor a tiempo completo por mes) para las propuestas de servicio de tus proyectos. El cliente elige el período al aceptar."
          : "Your monthly UE plans (1 UE = one full-time consultant month) for the service proposals of your projects. The customer chooses the term when accepting."}
        onSave={async catalog => {
          if (!canManage) throw new Error(lang === "es" ? "Solo el propietario o un administrador del partner puede cambiar los planes." : "Only the partner owner or an admin can change the plans.");
          const { error } = await supabase.from("partners").update({ service_plans: catalog }).eq("id", partner.id);
          if (error) throw error;
          setState(s => ({ ...s, value: catalog }));
        }} />
    </div>
  );
}

// ─── Packaged solutions sellers can offer ───────────────────────────────────
function PartnerSolutionsTab({ partner, canManage, auth }) {
  const { lang } = useT();
  return <SolutionsEditor lang={lang} partnerId={partner.id} canManage={canManage} userId={auth.user?.id} />;
}

// ─── Deliveries: requests from sellers + open projects to bid on ───────────
function PartnerDeliveriesTab({ auth, canManage, onNavigate }) {
  const { lang } = useT();
  if (!canManage) return <div className="text-sm text-gray-500">Only the partner's owner and admins answer delivery requests and bid on projects.</div>;
  return (
    <div className="space-y-8 max-w-5xl">
      <DeliveryRequestsPanel lang={lang} onNavigate={onNavigate} />
      <OpenTendersPanel lang={lang} userId={auth.user?.id} />
    </div>
  );
}

// ─── Profile: logo, name, website, country (owner / admin; plan, status and owner stay admin-only) ──
function PartnerAvatar({ partner, size = 44 }) {
  return partner?.logo_url
    ? <img src={partner.logo_url} alt="" style={{ width: size, height: size }} className="rounded-xl object-cover bg-white border border-gray-200 flex-shrink-0" />
    : <div style={{ width: size, height: size }} className="rounded-xl bg-blue-600 text-white flex items-center justify-center flex-shrink-0"><Handshake size={Math.round(size / 2)} /></div>;
}

function PartnerProfileTab({ partner, canManage, onChanged }) {
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);
  const [err, setErr] = useState(null);

  useEffect(() => {
    supabase.from("partners").select("id, name, logo_url, website, country, about, specialties").eq("id", partner.id).maybeSingle()
      .then(({ data, error }) => { if (error) setErr(error.message); setForm(data ?? { name: partner.name, logo_url: partner.logo_url ?? null, website: "", country: "" }); });
  }, [partner.id]);

  async function update(patch, what) {
    setBusy(what); setErr(null); setMsg(null);
    const { error } = await supabase.from("partners").update(patch).eq("id", partner.id);
    setBusy(null);
    if (error) { setErr(error.message); return false; }
    setForm(f => ({ ...f, ...patch })); setMsg("Saved."); onChanged?.();
    return true;
  }

  async function upload(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) { setErr("Choose an image file (PNG, JPG, SVG or WebP)."); return; }
    if (file.size > 2 * 1024 * 1024) { setErr("The image must be 2 MB or smaller."); return; }
    setBusy("logo"); setErr(null); setMsg(null);
    try {
      const ext = (file.name.split(".").pop() || "png").toLowerCase();
      const path = `partner-logos/${partner.id}-${Date.now()}.${ext}`;   // new name each time: no stale cached image
      const { error: upErr } = await supabase.storage.from("project-avatars").upload(path, file, { upsert: true, contentType: file.type });
      if (upErr) throw upErr;
      const { data: { publicUrl } } = supabase.storage.from("project-avatars").getPublicUrl(path);
      await update({ logo_url: publicUrl }, "logo");
    } catch (ex) { setErr(`Upload failed: ${ex.message}`); setBusy(null); }
  }

  if (!form) return <Spinner />;
  return (
    <div className="bg-white border border-gray-200 rounded-2xl p-5 max-w-2xl">
      <h3 className="font-semibold text-gray-900">Partner profile</h3>
      <p className="text-xs text-gray-500 mt-0.5 mb-5">The logo and name appear in the Partner area and on your proposals and presentations to customers.</p>
      {err && <Banner onClose={() => setErr(null)}>{err}</Banner>}
      {msg && <Banner kind="success" onClose={() => setMsg(null)}>{msg}</Banner>}

      <div className="flex items-center gap-4 mb-6">
        <PartnerAvatar partner={form} size={80} />
        {canManage ? (
          <div className="flex flex-col gap-2">
            <label className={`inline-flex items-center gap-1.5 text-sm font-semibold rounded-xl px-3 py-2 cursor-pointer ${busy === "logo" ? "bg-gray-100 text-gray-400" : "bg-blue-600 hover:bg-blue-700 text-white"}`}>
              {busy === "logo" ? <RefreshCw size={14} className="animate-spin" /> : <Camera size={14} />}
              {form.logo_url ? "Change logo" : "Upload logo"}
              <input type="file" accept="image/*" className="hidden" disabled={busy === "logo"} onChange={upload} />
            </label>
            {form.logo_url && (
              <button onClick={() => update({ logo_url: null }, "logo")} disabled={!!busy} className="inline-flex items-center gap-1.5 text-xs text-gray-500 hover:text-red-600">
                <Trash2 size={12} />Remove logo
              </button>
            )}
            <span className="text-[11px] text-gray-400">Square image, PNG / JPG / SVG, up to 2 MB.</span>
          </div>
        ) : <p className="text-sm text-gray-500">Only the partner owner or an admin can change the profile.</p>}
      </div>

      <Input label="Name" value={form.name ?? ""} disabled={!canManage} onChange={e => setForm({ ...form, name: e.target.value })} />
      <Input label="Website" placeholder="https://" value={form.website ?? ""} disabled={!canManage} onChange={e => setForm({ ...form, website: e.target.value })} />
      <CountrySelect label="Country" value={form.country ?? ""} disabled={!canManage} onChange={v => setForm({ ...form, country: typeof v === "string" ? v : v?.target?.value ?? "" })} />
      {/* Shown on the "Who we are" slide of proposal presentations */}
      <Textarea label="About us (shown in proposal presentations)" rows={4} maxLength={600} disabled={!canManage}
        value={form.about ?? ""} onChange={e => setForm({ ...form, about: e.target.value })}
        placeholder="Who you are, what you do and how you work — 2 or 3 sentences." />
      <p className="text-[11px] text-gray-400 -mt-3 mb-4 text-right">{(form.about ?? "").length}/600</p>
      <Input label="Specialties (comma separated)" disabled={!canManage}
        value={form._spec ?? (form.specialties ?? []).join(", ")} onChange={e => setForm({ ...form, _spec: e.target.value })}
        placeholder="e.g. SAP FI/CO, FSCM, MM, TM, ABAP Cloud, Fiori, Integrations" />
      {canManage && (
        <div className="flex justify-end mt-2">
          <button disabled={!!busy || !form.name?.trim()} onClick={() => update({
              name: form.name.trim(), website: form.website?.trim() || null, country: form.country || null,
              about: form.about?.trim() || null,
              specialties: (form._spec ?? (form.specialties ?? []).join(",")).split(",").map(x => x.trim()).filter(Boolean).slice(0, 12),
            }, "save")}
            className="inline-flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-xl px-4 py-2 disabled:opacity-50">
            {busy === "save" ? <RefreshCw size={14} className="animate-spin" /> : <Check size={14} />}Save profile
          </button>
        </div>
      )}
    </div>
  );
}

function PartnerView({ auth, onNavigate }) {
  const ctx = usePartnerContext(auth.user?.id);
  const { settings: _ss } = useSystemSettings() ?? {};
  const partnerProgramOpen = !Array.isArray(_ss?.signup_roles_visible) || _ss.signup_roles_visible.includes("partner") || auth.isAdmin || auth.isManager;
  // An admin opening "Ver estructura" in Settings -> Partners lands on that partner.
  const [selectedId, setSelectedId] = useState(() => { try { const v = localStorage.getItem("partner_area_selected"); localStorage.removeItem("partner_area_selected"); return v; } catch { return null; } });
  // The open tab survives leaving the view (e.g. opening a project and coming back).
  const [tab, setTab] = useState(() => { try { return localStorage.getItem("partner_area_slide") || "profile"; } catch { return "profile"; } });
  const [nonce, setNonce] = useState(0);

  // Only partners the user owns: team members work in the partner's projects but never see its
  // profile and settings here (a member can still ask for a partner of their own).
  const owned = ctx.partners.filter(p => p.role === "owner");
  const visible = owned.filter(p => p.status !== "rejected");
  // Platform admins and managers can open any partner's area (its structure: customers, projects, team, plan).
  const isStaff = auth.isAdmin || auth.isManager;
  const [allPartners, setAllPartners] = useState([]);
  const [staffLimits, setStaffLimits] = useState({});
  useEffect(() => {
    if (!isStaff) return;
    supabase.from("partners").select("id, name, kind, plan, status, review_note, logo_url").neq("status", "rejected").order("name")
      .then(({ data }) => setAllPartners(data ?? []));
  }, [isStaff, nonce]);
  const choices = [...visible, ...allPartners.filter(a => !visible.some(v => v.id === a.id))
    .map(a => ({ ...a, role: "platform", limits: staffLimits[a.id] ?? null }))];
  // Staff start on the list of all partners and open one; owners go straight to their own partner.
  const partner = isStaff
    ? (choices.find(p => p.id === selectedId) ?? null)
    : (choices.find(p => p.id === selectedId) ?? visible.find(p => p.status === "approved") ?? choices[0] ?? null);
  useEffect(() => {
    if (!partner || partner.role !== "platform" || staffLimits[partner.id]) return;
    supabase.rpc("partner_limits", { p: partner.id }).then(({ data }) => { if (data) setStaffLimits(m => ({ ...m, [partner.id]: data })); });
  }, [partner?.id, partner?.role]); // eslint-disable-line react-hooks/exhaustive-deps
  const usage = usePartnerUsage(partner?.status === "approved" ? partner.id : null, nonce);

  if (ctx.loading) return <Spinner />;

  if (isStaff && !partner) {
    return <StaffPartnerList partners={choices} nonce={nonce} onOpen={id => { setSelectedId(id); setTab("profile"); }} />;
  }

  const rejected = owned.find(p => p.status === "rejected");
  if (!partner) {
    return (
      <div>
        <h1 className="text-2xl font-bold text-gray-900 mb-6">Partner</h1>
        {partnerProgramOpen
          ? <RequestPartnerCard auth={auth} previous={rejected} onDone={() => ctx.refresh()} />
          : <EmptyState Icon={Handshake} title="Partner program closed" subtitle="New partner requests are not open right now. Contact the platform administrator." />}
      </div>
    );
  }

  const changed = () => { setNonce(n => n + 1); ctx.refresh(); };
  return (
    <PartnerArea partner={partner} auth={auth} onNavigate={onNavigate} onChanged={changed} usage={usage}
      tab={tab} setTab={setTab}
      onBack={isStaff ? () => setSelectedId(null) : null}
      selector={choices.length > 1 && (
        <select value={partner.id} onChange={e => setSelectedId(e.target.value)} className="border border-gray-200 rounded-lg px-3 py-2 text-sm bg-white max-w-[260px]">
          {choices.map(p => <option key={p.id} value={p.id}>{p.name}{p.role === "platform" ? " · (vista admin)" : ""}</option>)}
        </select>
      )} />
  );
}

// ─── Staff: every partner, to open its area ──────────────────────────────────
function StaffPartnerList({ partners, nonce, onOpen }) {
  const [counts, setCounts] = useState({});
  const [owners, setOwners] = useState({});
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("approved");
  useEffect(() => {
    (async () => {
      const [{ data: cu }, { data: pr }, { data: me }, { data: ps }] = await Promise.all([
        supabase.from("customers").select("partner_id").eq("archived", false),
        supabase.from("projects").select("partner_id"),
        supabase.from("partner_members").select("partner_id"),
        supabase.from("partners").select("id, owner_id"),
      ]);
      const c = {};
      const bump = (list, k) => (list ?? []).forEach(r => { if (!r.partner_id) return; c[r.partner_id] = c[r.partner_id] ?? { customers: 0, projects: 0, members: 0 }; c[r.partner_id][k]++; });
      bump(cu, "customers"); bump(pr, "projects"); bump(me, "members");
      setCounts(c);
      const byPartner = Object.fromEntries((ps ?? []).map(p => [p.id, p.owner_id]));
      const users = await loadUsers(Object.values(byPartner));
      setOwners(Object.fromEntries(Object.entries(byPartner).map(([pid, uid]) => [pid, users[uid]])));
    })();
  }, [nonce]);
  const statuses = ["approved", "pending", "suspended", "all"];
  const shown = partners.filter(p => (status === "all" || p.status === status)
    && (!query || `${p.name} ${owners[p.id]?.full_name ?? ""}`.toLowerCase().includes(query.toLowerCase())));
  return (
    <div>
      <h1 className="text-2xl font-bold text-gray-900 mb-1">Partners</h1>
      <p className="text-sm text-gray-500 mb-4">Vista de administrador: abre un partner para ver su estructura (clientes, proyectos, equipo y plan).</p>
      <div className="flex flex-wrap items-center gap-2 mb-4">
        {statuses.map(s => (
          <button key={s} onClick={() => setStatus(s)}
            className={`px-3 py-1.5 text-xs font-semibold rounded-full border capitalize ${status === s ? "bg-blue-600 text-white border-blue-600" : "bg-white text-gray-600 border-gray-200"}`}>
            {s} ({s === "all" ? partners.length : partners.filter(p => p.status === s).length})
          </button>
        ))}
        <div className="relative ml-auto">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Buscar…" className="border border-gray-200 rounded-lg pl-8 pr-3 py-1.5 text-sm" />
        </div>
      </div>
      {!shown.length && <EmptyState Icon={Handshake} title="No partners" />}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {shown.map(p => {
          const c = counts[p.id] ?? {};
          const o = owners[p.id];
          return (
            <button key={p.id} onClick={() => onOpen(p.id)}
              className="text-left bg-white rounded-2xl border border-gray-200 hover:border-blue-400 px-4 py-4 transition-colors">
              <div className="flex items-center gap-3">
                <PartnerAvatar partner={p} size={38} />
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-gray-900 truncate">{p.name}</div>
                  <div className="flex items-center gap-1.5 mt-0.5"><PlanBadge plan={p.plan} /><StatusBadge status={p.status} />{p.role !== "platform" && <span className="text-[10px] text-gray-500">tu rol: {p.role}</span>}</div>
                </div>
              </div>
              <div className="text-xs text-gray-500 mt-3">
                {o?.full_name ? `Owner: ${o.full_name} · ` : ""}{c.customers ?? 0} clientes · {c.projects ?? 0} proyectos · {c.members ?? 0} miembros
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ─── One partner's area (owner, or platform admin / manager looking at any partner) ──
function PartnerArea({ partner, auth, onNavigate, onChanged, usage, tab, setTab, selector, onBack }) {
  const canManage = partner.role === "owner" || partner.role === "admin" || auth.isAdmin || auth.isManager;
  const changed = onChanged;
  const TABS = [
    { id: "profile",   label: "Profile",   Icon: IdCard },
    { id: "customers", label: "Customers", Icon: Building2 },
    { id: "projects",  label: "Projects",  Icon: Layers },
    { id: "members",   label: "Team",      Icon: Users },
    { id: "validations", label: "Validations", Icon: Shield },
    { id: "plan",      label: "Plan",      Icon: CreditCard },
    { id: "service_plans", label: "Service plans", Icon: Layers },
    { id: "solutions", label: "Solutions", Icon: Rocket },
    // Deliveries are the signed-in user's own, not the partner's: hidden in the admin view of another partner.
    ...(partner.role !== "platform" ? [{ id: "deliveries", label: "Deliveries", Icon: Send }] : []),
    // Every link / report sent from the partner's projects, by customer, project and person (owner / admin).
    ...(canManage ? [{ id: "links", label: "Links", Icon: Link2 }] : []),
    ...(canManage ? [{ id: "ai", label: "AI", Icon: Sparkles }] : []),
  ];
  return (
    <div>
      {onBack && (
        <button onClick={onBack} className="inline-flex items-center gap-1.5 mb-3 text-sm font-semibold text-blue-600 hover:text-blue-800">
          <ArrowLeft size={15} />Todos los partners
        </button>
      )}
      <div className="flex flex-wrap items-center gap-3 mb-6">
        <PartnerAvatar partner={partner} size={44} />
        <div className="flex-1 min-w-0">
          <h1 className="text-2xl font-bold text-gray-900 truncate">{partner.name}</h1>
          <div className="flex items-center gap-2 mt-0.5">
            <PlanBadge plan={partner.plan} /><StatusBadge status={partner.status} />
            <span className="text-xs text-gray-500">{partner.kind === "individual" ? "Independent consultant" : partner.kind === "firm" ? "Consulting firm" : "Direct customer"} · {partner.role === "platform" ? "admin view of the platform" : `your role: ${partner.role}`}</span>
          </div>
        </div>
        {selector}
      </div>

      {partner.status === "pending" && <PendingCard partner={partner} />}
      {partner.status === "suspended" && (
        <Banner><span className="flex items-center gap-2"><ShieldAlert size={15} />This partner account is suspended{partner.review_note ? `: ${partner.review_note}` : ""}. Contact the platform administrator.</span></Banner>
      )}

      {partner.status === "approved" && (
        <>
          <UsageStrip limits={partner.limits} usage={usage} />
          <CardCarousel key={partner.id} storageKey="partner_area_slide" height={760} active={tab} onActiveChange={setTab}
            slides={TABS.filter(x => x).map(({ id, label, Icon }) => ({ id, label, Icon, content: {
              profile:       <PartnerProfileTab partner={partner} canManage={canManage} onChanged={changed} />,
              customers:     <CustomersTab partner={partner} canManage={canManage} onChanged={changed} auth={auth} />,
              projects:      <ProjectsTab partner={partner} onNavigate={onNavigate} />,
              members:       <MembersTab partner={partner} canManage={canManage} isOwner={partner.role === "owner"} myId={auth.user?.id} onChanged={changed} />,
              validations:   <ValidationsTab partner={partner} canManage={canManage} />,
              plan:          <PlanTab partner={partner} auth={auth} canManage={canManage} />,
              service_plans: <PartnerServicePlansTab partner={partner} canManage={canManage} />,
              solutions:     <PartnerSolutionsTab partner={partner} canManage={canManage} auth={auth} />,
              deliveries:    <PartnerDeliveriesTab auth={auth} canManage={canManage} onNavigate={onNavigate} />,
              links:         <div className="bg-white rounded-2xl border border-gray-200 p-5"><h3 className="font-semibold text-gray-900 mb-2">Enlaces enviados</h3>
                               <SharedLinksPanel partnerId={partner.id} maxHeight={680} onOpenProject={projectId => onNavigate?.("projects", { projectId })} /></div>,
              ai:            <div className="bg-white rounded-2xl border border-gray-200 p-5 overflow-y-auto" style={{ maxHeight: 740 }}><h3 className="font-semibold text-gray-900 mb-3">IA del partner</h3><AiKeysPanel scope="partner" partnerId={partner.id} /></div>,
            }[id] }))} />
        </>
      )}
    </div>
  );
}

// ─── Admin: review partners ─────────────────────────────────────────────────
function PartnersAdminPanel({ onOpenArea }) {
  const [rows, setRows] = useState(null);
  const [owners, setOwners] = useState({});
  const [counts, setCounts] = useState({});
  const [filter, setFilter] = useState("pending");
  const [query, setQuery] = useState("");
  const [review, setReview] = useState(null);   // { partner, status, plan, note }
  const [error, setError] = useState(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    (async () => {
      const { data, error } = await supabase.from("partners").select("*").order("created_at", { ascending: false });
      if (error) { setError(errText(error)); setRows([]); return; }
      setRows(data ?? []);
      setOwners(await loadUsers((data ?? []).map(p => p.owner_id)));
      const [{ data: cu }, { data: pr }, { data: me }] = await Promise.all([
        supabase.from("customers").select("partner_id"),
        supabase.from("projects").select("partner_id"),
        supabase.from("partner_members").select("partner_id"),
      ]);
      const c = {};
      const bump = (list, k) => (list ?? []).forEach(r => { if (!r.partner_id) return; c[r.partner_id] = c[r.partner_id] ?? { customers: 0, projects: 0, members: 0 }; c[r.partner_id][k]++; });
      bump(cu, "customers"); bump(pr, "projects"); bump(me, "members");
      setCounts(c);
    })();
  }, [nonce]);

  const shown = useMemo(() => (rows ?? []).filter(p =>
    (filter === "all" || p.status === filter) &&
    (!query || `${p.name} ${owners[p.owner_id]?.full_name ?? ""} ${owners[p.owner_id]?.email ?? ""}`.toLowerCase().includes(query.toLowerCase()))
  ), [rows, filter, query, owners]);

  async function submitReview() {
    setError(null);
    const { error } = await supabase.rpc("review_partner", {
      p_id: review.partner.id, p_status: review.status, p_plan: review.plan, p_note: review.note || null,
    });
    if (error) { setError(errText(error)); return; }
    setReview(null); setNonce(n => n + 1);
  }

  if (!rows) return <Spinner />;
  const pendingCount = rows.filter(r => r.status === "pending").length;
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-bold text-gray-900">Partners</h2>
        <p className="text-sm text-gray-500">Consultants and firms that run their own customers on the platform. Approve requests and set each partner's plan.</p>
      </div>
      {error && <Banner onClose={() => setError(null)}>{error}</Banner>}
      <div className="flex flex-wrap items-center gap-2">
        {["pending", "approved", "suspended", "rejected", "all"].map(s => (
          <button key={s} onClick={() => setFilter(s)}
            className={`px-3 py-1.5 text-xs font-semibold rounded-full border capitalize ${filter === s ? "bg-blue-600 text-white border-blue-600" : "bg-white text-gray-600 border-gray-200"}`}>
            {s}{s === "pending" && pendingCount ? ` (${pendingCount})` : ""}
          </button>
        ))}
        <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search…" className="ml-auto border border-gray-200 rounded-lg px-3 py-1.5 text-sm" />
        <button onClick={() => setNonce(n => n + 1)} className="p-2 text-gray-400 hover:text-gray-700"><RefreshCw size={14} /></button>
      </div>
      {!shown.length && <EmptyState Icon={Handshake} title={filter === "pending" ? "No pending requests" : "No partners"} />}
      <div className="space-y-2">
        {shown.map(p => {
          const o = owners[p.owner_id];
          const c = counts[p.id] ?? {};
          return (
            <div key={p.id} className="bg-white rounded-2xl border border-gray-200 px-5 py-4 flex flex-wrap items-center gap-3">
              <div className="flex-1 min-w-[220px]">
                <div className="flex items-center gap-2"><span className="font-semibold text-gray-900">{p.name}</span><PlanBadge plan={p.plan} /><StatusBadge status={p.status} /></div>
                <div className="text-xs text-gray-500 mt-0.5">
                  {p.kind} · owner {o?.full_name ?? "—"}{o?.email ? ` (${o.email})` : ""} · {c.customers ?? 0} customers · {c.projects ?? 0} projects · {c.members ?? 0} members
                </div>
                {p.request_note && <div className="text-xs text-gray-600 mt-1 italic">“{p.request_note}”</div>}
                {p.review_note && <div className="text-xs text-gray-400 mt-1">Review note: {p.review_note}</div>}
              </div>
              {p.status === "pending" ? (
                <>
                  <button onClick={() => setReview({ partner: p, status: "approved", plan: p.plan, note: "" })}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-green-600 text-white"><CheckCircle2 size={13} />Approve</button>
                  <button onClick={() => setReview({ partner: p, status: "rejected", plan: p.plan, note: "" })}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg border border-red-200 text-red-700"><XCircle size={13} />Reject</button>
                </>
              ) : (
                <>
                {onOpenArea && p.status !== "rejected" && (
                  <button onClick={() => { try { localStorage.setItem("partner_area_selected", p.id); } catch { /* ignore */ } onOpenArea(); }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg border border-blue-200 text-blue-700"><Layers size={13} />Ver estructura</button>
                )}
                <button onClick={() => setReview({ partner: p, status: p.status, plan: p.plan, note: "" })}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg border border-gray-200 text-gray-700"><Pencil size={13} />Change</button>
                </>
              )}
            </div>
          );
        })}
      </div>
      <Modal open={!!review} onClose={() => setReview(null)} title={review ? `Review — ${review.partner.name}` : ""}>
        {review && (
          <div>
            <Select label="Status" value={review.status} onChange={e => setReview(r => ({ ...r, status: e.target.value }))}
              options={["pending", "approved", "rejected", "suspended"].map(s => ({ value: s, label: s[0].toUpperCase() + s.slice(1) }))} />
            <Select label="Plan" value={review.plan} onChange={e => setReview(r => ({ ...r, plan: e.target.value }))}
              options={[{ value: "free", label: "Free" }, { value: "pro", label: "Pro" }]} />
            <Textarea label="Note to the partner (optional)" rows={2} value={review.note} onChange={e => setReview(r => ({ ...r, note: e.target.value }))} />
            <div className="flex justify-end gap-2">
              <button onClick={() => setReview(null)} className="px-4 py-2 text-sm rounded-xl border border-gray-200">Cancel</button>
              <button onClick={submitReview} className="px-4 py-2 text-sm rounded-xl bg-blue-600 text-white font-semibold">Save</button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

export { PartnerView, PartnersAdminPanel, PlanBadge };
