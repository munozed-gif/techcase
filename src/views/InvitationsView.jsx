// Invitaciones: promotional invitation e-mails to prospects, one tab per role.
// Phase 1: content blocks, AI generation from platform facts, editable preview, template per role.
// Phase 2: recipients (paste / CSV), test e-mail, sending with personal links and unsubscribe, history.
// Phase 3: Results tab (funnel per send and role, reminders); opens / deliveries / bounces tracked server-side.
import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, CheckCircle2, Loader2, Mail, Monitor, RotateCcw, Save, Smartphone, Sparkles, Users } from "lucide-react";
import { useT } from "../i18n/index.jsx";
import { useSystemSettings, usePermissions } from "../hooks/useSystemSettings.jsx";
import { callClaude } from "../lib/utils.js";
import { InviteRecipients, buildInviteEmail } from "../components/InviteRecipients.jsx";
import { InviteResults } from "../components/InviteResults.jsx";
import { ProspectContacts } from "../components/ProspectContacts.jsx";
import { INVITE_ROLES, INVITE_BLOCKS, blocksForRole, defaultFacts, defaultTemplate, defaultSender, buildInvitePrompt, signupOnly } from "../lib/prospectInvites.js";

const KEY = "prospect_invite_templates";
const inp = "w-full border border-gray-200 dark:border-white/15 rounded-lg px-2.5 py-1.5 text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-400";
const card = "rounded-2xl border border-gray-200 dark:border-white/10 bg-white dark:bg-gray-900 p-4";

export function InvitationsView({ auth }) {
  const { lang } = useT();
  const es = lang === "es";
  const L = (en, sp) => (es ? sp : en);
  const ssCtx = useSystemSettings();
  const { settings } = ssCtx;
  const perms = usePermissions(auth);
  const [role, setRole] = useState("client");
  const stored = (settings[KEY] ?? {})[role];
  // Saved template merged over the defaults (blocks added later to the catalog appear, unselected).
  const initial = useMemo(() => {
    const d = defaultTemplate(role, settings, es);
    if (!stored) return d;
    const keys = new Set((stored.blocks ?? []).map(b => b.key));
    const blocks = [...(stored.blocks ?? []).filter(b => blocksForRole(role).some(x => x.key === b.key)),
      ...d.blocks.filter(b => !keys.has(b.key)).map(b => ({ ...b, on: !!INVITE_BLOCKS.find(x => x.key === b.key)?.autoOn }))];
    // The signature block shows the default sender until one is written.
    return signupOnly({ ...d, ...stored, blocks, sender: String(stored.sender ?? "").trim() ? stored.sender : d.sender }, role);
  }, [role, stored]); // eslint-disable-line react-hooks/exhaustive-deps
  const [tpl, setTpl] = useState(initial);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState(null);
  const [device, setDevice] = useState("desktop");
  const [view, setView] = useState("compose"); // compose | results | prospects
  useEffect(() => { setTpl(initial); setDirty(false); setErr(null); setSavedAt(null); }, [role]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!dirty) setTpl(initial); }, [initial]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = patch => { setTpl(p => ({ ...p, ...patch })); setDirty(true); };
  const r = INVITE_ROLES.find(x => x.id === role);

  if (!perms.can("send_prospect_invites")) {
    return <div className="p-6 text-sm text-gray-500">{L("Your role cannot send invitations to prospects (Settings → Roles & Perms).", "Tu rol no puede enviar invitaciones a prospectos (Configuración → Roles y permisos).")}</div>;
  }

  function moveBlock(i, d) {
    const b = [...tpl.blocks]; const j = i + d;
    if (j < 0 || j >= b.length) return;
    [b[i], b[j]] = [b[j], b[i]];
    set({ blocks: b });
  }

  async function generate() {
    setBusy(true); setErr(null);
    try {
      const resp = await callClaude({
        feature: "prospect_invite", model: settings.ai_model || "claude-sonnet-5-5",
        system: "You are a B2B marketing copywriter for an SAP services platform. You write clear, honest invitation e-mails and never invent facts. Answer only with JSON.",
        messages: [{ role: "user", content: buildInvitePrompt(tpl, role) }],
        max_tokens: 4000,
      });
      const text = typeof resp === "string" ? resp : (resp?.content ?? []).filter(b => b.type === "text").map(b => b.text).join("\n");
      const m = text.match(/\{[\s\S]*"sections"[\s\S]*\}/);
      const out = m ? JSON.parse(m[0]) : null;
      if (!out?.sections?.length) throw new Error(L("The answer could not be read.", "No se pudo leer la respuesta."));
      const subjects = (out.subjects ?? []).filter(Boolean).slice(0, 3);
      set(signupOnly({ ...tpl, subjects, subject: subjects[0] ?? "", preheader: out.preheader ?? "", ctaText: out.ctaText || tpl.ctaText,
        sections: out.sections.map(s => ({ key: String(s.key ?? ""), heading: String(s.heading ?? ""), body: String(s.body ?? "") })), generatedAt: new Date().toISOString() }, role));
    } catch (e) {
      setErr(e?.message ?? String(e));
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setSaving(true); setErr(null);
    try {
      const value = { ...tpl, updatedAt: new Date().toISOString(), updatedBy: auth?.profile?.full_name ?? null };
      await ssCtx.setSettingEntry(KEY, role, value);
      setDirty(false); setSavedAt(value.updatedAt);
    } catch (e) {
      setErr(e?.message ?? String(e));
    } finally {
      setSaving(false);
    }
  }

  // Same e-mail that is sent, with sample data in place of each recipient's.
  const previewHtml = tpl.sections?.length ? buildInviteEmail(tpl, role, tpl.lang !== "en")
    .replace(/\{nombre\}/g, "María").replace(/\{empresa\}/g, L("Example Corp.", "Empresa Ejemplo"))
    .replace(/\{\{invite_url\}\}|\{\{unsubscribe_url\}\}/g, "#")
    .replace(/\{\{site_url\}\}/g, window.location.origin).replace(/\{\{site_host\}\}/g, window.location.host) : "";
  const blockLabel = key => { const b = INVITE_BLOCKS.find(x => x.key === key); return b ? (es ? b.es : b.en) : key; };

  return (
    <div className="max-w-6xl mx-auto p-4 sm:p-6 space-y-4">
      <div>
        <h1 className="text-xl font-bold text-gray-900 dark:text-white flex items-center gap-2"><Mail size={20} /> {L("Invitations", "Invitaciones")}</h1>
        <p className="text-sm text-gray-500 dark:text-white/50 mt-0.5">{L("Promotional e-mails to invite prospects to the platform, one presentation per role.", "Correos promocionales para invitar prospectos a la plataforma, una presentación por rol.")}</p>
      </div>

      <div className="inline-flex rounded-xl border border-gray-200 dark:border-white/10 p-0.5 bg-gray-50 dark:bg-white/5">
        {[["compose", L("Design and send", "Diseñar y enviar")], ["results", L("Results", "Resultados")], ["prospects", L("Prospects", "Prospectos")]].map(([k, lb]) => (
          <button key={k} type="button" onClick={() => setView(k)}
            className={`px-3 py-1.5 text-sm font-semibold rounded-lg ${view === k ? "bg-white dark:bg-gray-800 text-blue-700 dark:text-blue-300 shadow-sm" : "text-gray-500 dark:text-white/50"}`}>{lb}</button>
        ))}
      </div>

      {view === "prospects" ? <ProspectContacts es={es} /> : view === "results" ? <InviteResults es={es} settings={settings} ssCtx={ssCtx} auth={auth} /> : (<>
      {/* Role tabs */}
      <div className="flex gap-1 border-b border-gray-200 dark:border-white/10 overflow-x-auto">
        {INVITE_ROLES.map(x => (
          <button key={x.id} type="button" onClick={() => setRole(x.id)}
            className={`px-3 py-2 text-sm font-semibold border-b-2 -mb-px whitespace-nowrap ${role === x.id ? "border-blue-500 text-blue-700 dark:text-blue-300" : "border-transparent text-gray-500 dark:text-white/45 hover:text-gray-700"}`}>
            {es ? x.es : x.en}{(settings[KEY] ?? {})[x.id]?.sections?.length ? <CheckCircle2 size={12} className="inline ml-1 text-green-500" /> : null}
          </button>
        ))}
      </div>
      <p className="text-xs text-gray-500 dark:text-white/45"><Users size={12} className="inline mr-1" />{es ? r.audienceEs : r.audienceEn} · {L("Goal", "Objetivo")}: {es ? r.goalEs : r.goalEn}</p>

      <div className="grid grid-cols-1 lg:grid-cols-[22rem_1fr] gap-4">
        {/* ── Configuration ── */}
        <div className="space-y-4">
          <div className={card}>
            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">{L("Content blocks", "Bloques de contenido")}</p>
            <ul className="space-y-1">
              {tpl.blocks.map((b, i) => (
                <li key={b.key} className={`flex flex-wrap items-center gap-2 rounded-lg border px-2 py-1.5 ${b.on ? "border-blue-200 dark:border-blue-800 bg-blue-50/40 dark:bg-blue-900/10" : "border-gray-100 dark:border-white/10"}`}>
                  <input type="checkbox" checked={b.on} onChange={e => set({ blocks: tpl.blocks.map((x, k) => k === i ? { ...x, on: e.target.checked } : x) })} className="accent-blue-600" />
                  <span className={`flex-1 text-xs ${b.on ? "text-gray-800 dark:text-white/85" : "text-gray-400"}`}>{blockLabel(b.key)}</span>
                  <button type="button" onClick={() => moveBlock(i, -1)} disabled={i === 0} className="text-gray-400 hover:text-gray-700 disabled:opacity-30"><ArrowUp size={13} /></button>
                  <button type="button" onClick={() => moveBlock(i, 1)} disabled={i === tpl.blocks.length - 1} className="text-gray-400 hover:text-gray-700 disabled:opacity-30"><ArrowDown size={13} /></button>
                  {b.key === "signature" && b.on && (
                    <div className="basis-full w-full">
                      <textarea value={tpl.sender} onChange={e => set({ sender: e.target.value })} rows={5}
                        placeholder={L("Name\nTitle · Company\nTagline", "Nombre\nCargo · Empresa\nLema")} className={`${inp} text-xs`} />
                      <div className="flex items-center justify-between mt-0.5">
                        <span className="text-[10px] text-gray-400">{L("One line each; last block = after the button.", "Una línea por renglón; si es el último bloque va después del botón.")}</span>
                        <button type="button" onClick={() => set({ sender: defaultSender(tpl.lang !== "en") })} className="text-[10px] text-blue-600 dark:text-blue-400 flex items-center gap-0.5"><RotateCcw size={9} />{L("Default", "Por defecto")}</button>
                      </div>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </div>

          <div className={`${card} space-y-3`}>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs text-gray-600 dark:text-white/60">{L("Tone", "Tono")}
                <select value={tpl.tone} onChange={e => set({ tone: e.target.value })} className={`${inp} mt-1`}>
                  <option value="formal">{L("Formal", "Formal")}</option>
                  <option value="cercano">{L("Friendly", "Cercano")}</option>
                </select>
              </label>
              <label className="text-xs text-gray-600 dark:text-white/60">{L("Language", "Idioma")}
                <select value={tpl.lang} onChange={e => set({ lang: e.target.value })} className={`${inp} mt-1`}>
                  <option value="es">Español</option>
                  <option value="en">English</option>
                </select>
              </label>
            </div>
            <label className="block text-xs text-gray-600 dark:text-white/60">{L("Additional instructions", "Instrucciones adicionales")}
              <textarea value={tpl.extra} onChange={e => set({ extra: e.target.value })} rows={2} placeholder={L("e.g. mention we work in Central America", "p. ej. menciona que trabajamos en Centroamérica")} className={`${inp} mt-1`} />
            </label>
            <label className="block text-xs text-gray-600 dark:text-white/60">
              <span className="flex items-center justify-between">{L("Facts the AI may use (the only source of figures)", "Datos que puede usar la IA (única fuente de cifras)")}
                <button type="button" onClick={() => set({ facts: defaultFacts(role, settings, tpl.lang === "es") })} className="text-[11px] text-blue-600 dark:text-blue-400 flex items-center gap-0.5"><RotateCcw size={10} />{L("Defaults", "Por defecto")}</button>
              </span>
              <textarea value={tpl.facts} onChange={e => set({ facts: e.target.value })} rows={7} className={`${inp} mt-1 font-mono text-xs`} />
            </label>
            <button type="button" onClick={generate} disabled={busy || !tpl.blocks.some(b => b.on)}
              className="w-full px-3 py-2 text-sm font-semibold rounded-lg bg-violet-600 hover:bg-violet-700 text-white disabled:opacity-50 flex items-center justify-center gap-2">
              {busy ? <><Loader2 size={14} className="animate-spin" />{L("Generating…", "Generando…")}</> : <><Sparkles size={14} />{tpl.sections?.length ? L("Generate again", "Generar de nuevo") : L("Generate presentation", "Generar presentación")}</>}
            </button>
            {err && <p className="text-xs text-red-600 dark:text-red-400">{err}</p>}
          </div>
        </div>

        {/* ── Preview and editing ── */}
        <div className="space-y-4">
          {!tpl.sections?.length ? (
            <div className={`${card} text-sm text-gray-500 dark:text-white/45`}>{L("Choose the blocks and press \"Generate presentation\": the preview appears here.", "Elige los bloques y pulsa \"Generar presentación\": la vista previa aparece aquí.")}</div>
          ) : (<>
            <div className={`${card} space-y-3`}>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">{L("E-mail", "Correo")}</p>
                <div className="flex items-center gap-2">
                  {savedAt && !dirty && <span className="text-[11px] text-green-600 flex items-center gap-1"><CheckCircle2 size={11} />{L("Saved", "Guardado")}</span>}
                  <button type="button" onClick={save} disabled={saving || !dirty}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-40 flex items-center gap-1.5">
                    {saving ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />}{L("Save template", "Guardar plantilla")}
                  </button>
                </div>
              </div>
              <label className="block text-xs text-gray-600 dark:text-white/60">{L("Subject", "Asunto")}
                <input value={tpl.subject} onChange={e => set({ subject: e.target.value })} className={`${inp} mt-1`} />
              </label>
              {tpl.subjects?.length > 1 && (
                <div className="flex flex-wrap gap-1">
                  {tpl.subjects.map(sj => (
                    <button key={sj} type="button" onClick={() => set({ subject: sj })}
                      className={`text-[11px] px-2 py-0.5 rounded-full border ${tpl.subject === sj ? "border-blue-400 text-blue-700 dark:text-blue-300" : "border-gray-200 dark:border-white/15 text-gray-500"}`}>{sj}</button>
                  ))}
                </div>
              )}
              <label className="block text-xs text-gray-600 dark:text-white/60">{L("Preview line (inbox)", "Línea de vista previa (bandeja)")}
                <input value={tpl.preheader} onChange={e => set({ preheader: e.target.value })} className={`${inp} mt-1`} />
              </label>
              <details>
                <summary className="text-xs font-semibold text-gray-600 dark:text-white/60 cursor-pointer">{L("Edit the texts", "Editar los textos")}</summary>
                <div className="space-y-2 mt-2">
                  {tpl.sections.map((s, i) => (
                    <div key={i} className="rounded-lg border border-gray-100 dark:border-white/10 p-2">
                      <p className="text-[10px] text-gray-400 mb-1">{blockLabel(s.key)}</p>
                      <input value={s.heading} onChange={e => set({ sections: tpl.sections.map((x, k) => k === i ? { ...x, heading: e.target.value } : x) })} placeholder={L("Heading (optional)", "Título (opcional)")} className={`${inp} mb-1 text-xs`} />
                      <textarea value={s.body} onChange={e => set({ sections: tpl.sections.map((x, k) => k === i ? { ...x, body: e.target.value } : x) })} rows={4} className={`${inp} text-xs`} />
                    </div>
                  ))}
                  <label className="block text-xs text-gray-600 dark:text-white/60">{L("Button text", "Texto del botón")}
                    <input value={tpl.ctaText} onChange={e => set({ ctaText: e.target.value })} className={`${inp} mt-1`} />
                  </label>
                  <p className="text-[11px] text-gray-400">{L("{nombre} and {empresa} are replaced with each recipient's data when sending.", "{nombre} y {empresa} se reemplazan con los datos de cada destinatario al enviar.")}</p>
                </div>
              </details>
            </div>

            <div className={card}>
              <div className="flex items-center justify-between mb-2">
                <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">{L("Preview", "Vista previa")}</p>
                <div className="flex gap-1">
                  {[["desktop", Monitor, L("Desktop", "Escritorio")], ["mobile", Smartphone, L("Mobile", "Móvil")]].map(([k, Ic, lb]) => (
                    <button key={k} type="button" onClick={() => setDevice(k)}
                      className={`px-2 py-1 text-xs rounded-lg border flex items-center gap-1 ${device === k ? "border-blue-400 text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-900/20" : "border-gray-200 dark:border-white/15 text-gray-500"}`}><Ic size={12} />{lb}</button>
                  ))}
                </div>
              </div>
              <div className="flex justify-center bg-gray-100 dark:bg-black/30 rounded-xl p-3">
                <iframe title="preview" srcDoc={previewHtml} sandbox=""
                  style={{ width: device === "mobile" ? 375 : "100%", maxWidth: "100%", height: 720, border: 0, borderRadius: 12, background: "#0B0F1A" }} />
              </div>
            </div>
          </>)}

          <InviteRecipients role={role} tpl={tpl} dirty={dirty} es={es} settings={settings} ssCtx={ssCtx} auth={auth} />
        </div>
      </div>
      </>)}
    </div>
  );
}
