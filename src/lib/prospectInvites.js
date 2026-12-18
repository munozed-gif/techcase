// Prospect invitations (Invitaciones): promotional e-mails by role, built from content blocks.
// Phase 1: blocks, AI generation from platform facts, preview and one saved template per role
// (system_settings.prospect_invite_templates[role]).
import { estimationFactors } from "./estimation.js";
import { BRAND_MARK, BRAND_MARK_HTML } from "./brand.js";

export const INVITE_ROLES = [
  { id: "client",     en: "Clients (companies)", es: "Clientes (empresas)",  audienceEn: "IT managers and SAP owners of companies that run SAP", audienceEs: "Gerentes de TI y responsables de SAP de empresas que usan SAP", goalEn: "create their account and first case", goalEs: "crear su cuenta y su primer caso", ctaEn: "Create my account", ctaEs: "Crear mi cuenta" },
  { id: "consultant", en: "SAP consultants",     es: "Consultores SAP",      audienceEn: "Freelance SAP consultants (functional and technical)", audienceEs: "Consultores SAP freelance (funcionales y técnicos)", goalEn: "sign up and complete their profile", goalEs: "registrarse y completar su perfil", ctaEn: "Join as a consultant", ctaEs: "Unirme como consultor" },
  { id: "headhunter", en: "Headhunters",         es: "Headhunters",          audienceEn: "Recruiters of SAP profiles", audienceEs: "Reclutadores de perfiles SAP", goalEn: "join and present candidates", goalEs: "unirse y presentar candidatos", ctaEn: "Join as a headhunter", ctaEs: "Unirme como headhunter" },
  { id: "seller",     en: "Sellers",             es: "Vendedores",           audienceEn: "Independent sales people with SAP customers", audienceEs: "Comerciales independientes con clientes SAP", goalEn: "sign up and register opportunities", goalEs: "registrarse y cargar oportunidades", ctaEn: "Join as a seller", ctaEs: "Unirme como vendedor" },
  { id: "partner",    en: "Partners",            es: "Partners",             audienceEn: "SAP consulting firms", audienceEs: "Consultoras SAP", goalEn: "run their projects and teams on the platform", goalEs: "operar sus proyectos y equipos en la plataforma", ctaEn: "Create my partner account", ctaEs: "Crear mi cuenta de partner" },
];

// Content blocks: roles where they apply ("on" = selected by default, "opt" = available, unselected).
export const INVITE_BLOCKS = [
  { key: "greeting",   en: "Personal greeting (name, company)", es: "Saludo personalizado (nombre, empresa)",
    guide: "One or two warm lines addressed to {nombre} (and {empresa} when relevant). Do not invent facts about the person.",
    roles: { client: "on", consultant: "on", headhunter: "on", seller: "on", partner: "on" } },
  { key: "video",      en: "Promotional video (image linked to the landing)", es: "Video promocional (imagen con enlace a la landing)",
    fixed: true, guide: "Added by the platform: the video image with a link to watch it on the landing page. No text from the AI.",
    roles: { client: "on", consultant: "on", headhunter: "on", seller: "on", partner: "on" } },
  { key: "problem",    en: "The problem we solve", es: "El problema que resolvemos",
    guide: "The pain of the audience in their own terms (slow SAP support, unclear estimates, dependency on a few experts, rework) and why it matters.",
    roles: { client: "on", partner: "on" } },
  { key: "how",        en: "How it works (3-4 steps)", es: "Cómo funciona (3-4 pasos)",
    guide: "3 or 4 short numbered steps of the journey for this role, from sign-up to the first result.",
    roles: { client: "on", consultant: "on", headhunter: "on", seller: "on", partner: "on" } },
  { key: "ai",         en: "AI across the cycle (analysis, spec, code, SAP check)", es: "IA en todo el ciclo (análisis, spec, código, verificación en SAP)",
    guide: "How AI supports the whole cycle: request analysis, functional/technical specification, ABAP generation reviewed before writing, read-only verification in the customer's SAP.",
    roles: { client: "on", consultant: "on", partner: "on" } },
  { key: "savings",    en: "Hours saved (standard vs Arena)", es: "Ahorro de horas (estándar contra Arena)",
    guide: "The saving with figures ONLY from the facts given (automation factors). Explain it simply.",
    roles: { client: "on", partner: "on" } },
  { key: "security",   en: "Security and Clean Core", es: "Seguridad y Clean Core",
    guide: "Per-project VPN, read-only access for analysis, SAP passwords kept on the server, review before writing, released APIs only (Clean Core).",
    roles: { client: "on", partner: "on" } },
  { key: "plans",      en: "Service plans", es: "Planes de servicio",
    guide: "The service plans (hours bucket, SLA) as given in the facts; no prices unless the facts give them.",
    roles: { client: "opt", partner: "opt" } },
  { key: "opportunities", en: "Opportunities by SAP module", es: "Oportunidades por módulo SAP",
    guide: "The kind of cases and modules consultants find on the platform and how they are matched to them.",
    roles: { consultant: "on" } },
  { key: "tools",      en: "Tools for the consultant", es: "Herramientas para el consultor",
    guide: "What the consultant gets: AI-prepared specs, generated code reviewed before writing, coverage check, SAP verification, time tracking.",
    roles: { consultant: "on" } },
  { key: "earn_hh",    en: "How you earn (placement commission)", es: "Cómo se gana (comisión por colocación)",
    guide: "How the headhunter earns: commission per placement as given in the facts, how candidates are presented and followed.",
    roles: { headhunter: "on" } },
  { key: "earn_seller", en: "How you earn (commissions and protection)", es: "Cómo se gana (comisiones y protección)",
    guide: "How the seller earns: commissions as given in the facts, protection of registered opportunities.",
    roles: { seller: "on" } },
  { key: "catalog",    en: "Solutions catalog to sell", es: "Catálogo de soluciones para vender",
    guide: "The kind of solutions in the catalog (support plans, projects, developments) the seller can offer.",
    roles: { seller: "on" } },
  { key: "partner_area", en: "Partner area: own brand, teams, projects", es: "Área partner: marca propia, equipos, proyectos",
    guide: "What a consulting firm gets: its own branded area, team management, projects and service plans for its customers.",
    roles: { partner: "on" } },
  { key: "stats",      en: "Platform figures", es: "Cifras de la plataforma",
    guide: "Only figures given in the facts (cases, consultants, modules). If there are none, skip the block.",
    roles: { client: "opt", consultant: "opt", headhunter: "opt", seller: "opt", partner: "opt" } },
  { key: "faq",        en: "Frequently asked questions", es: "Preguntas frecuentes",
    guide: "2 or 3 short questions and answers this audience would ask before joining.",
    roles: { client: "opt", consultant: "opt", headhunter: "opt", seller: "opt", partner: "opt" } },
  { key: "cta",        en: "Call to action", es: "Botón de acción",
    guide: "One closing line that invites to press the button to create their account. Never offer or mention a demo, a demonstration, a meeting or a call. The button itself is added by the platform.",
    roles: { client: "on", consultant: "on", headhunter: "on", seller: "on", partner: "on" } },
  { key: "signature",  en: "Sender (signature)", es: "Remitente (firma)",
    fixed: true, autoOn: true, guide: "Added by the platform: the sender's signature (name, title, company). No sign-off from the AI.",
    roles: { client: "on", consultant: "on", headhunter: "on", seller: "on", partner: "on" } },
];

// Legal company behind the Arena Solutions Platform brand (also in the legal footer of every e-mail).
export const LEGAL_COMPANY = "Solution Factory LLC";
// Default signature of the invitations: a person, the title in the company and the brand they created.
// Contact lines of the default signature (no phone): the e-mail and the web site, shown as links.
export const SENDER_EMAIL = "emunoz@solutionfactoryca.com";
export const SENDER_SITE = "www.arenasolutionsplatform.com";
export const defaultSender = (es = true) => es
  ? `Eduardo Muñoz\nFundador y CEO · ${LEGAL_COMPANY}\nCreadores de Arena Solutions Platform${BRAND_MARK}\n${SENDER_EMAIL}\n${SENDER_SITE}`
  : `Eduardo Muñoz\nFounder & CEO · ${LEGAL_COMPANY}\nCreators of Arena Solutions Platform${BRAND_MARK}\n${SENDER_EMAIL}\n${SENDER_SITE}`;

// E-mail addresses and web addresses in a signature line become links (mailto: / https://); the rest is escaped text.
const LINK_RE = /([A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})|((?:https?:\/\/|www\.)[^\s<>"]+|\b[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.(?:com|net|org|io|co|ai|app|dev|mx|es|us|cr|lat)\b(?:\/[^\s<>"]*)?)/g;
const LINK_STYLE = "color:#93c5fd;text-decoration:none";
export function linkify(line, text = esc) {
  let out = "", from = 0;
  for (const m of String(line ?? "").matchAll(LINK_RE)) {
    let [all, email] = m;
    const trail = email ? "" : (all.match(/[.,;:!?)]+$/)?.[0] ?? "");
    if (trail) all = all.slice(0, -trail.length);
    const href = email ? `mailto:${all}` : (/^https?:\/\//i.test(all) ? all : `https://${all}`);
    out += text(line.slice(from, m.index)) + `<a href="${esc(href).replace(/"/g, "&quot;")}" style="${LINK_STYLE}">${esc(all)}</a>`;
    from = m.index + all.length;
  }
  return out + text(line.slice(from));
}

// Signature block HTML: first line (name) bold, the others smaller.
export function signatureHtml(sender) {
  const lines = String(sender ?? "").split("\n").map(l => l.trim()).filter(Boolean);
  if (!lines.length) return "";
  // The brand always carries its mark (also in signatures saved before it was added).
  const brand = t => esc(t).replace(new RegExp(`Arena Solutions Platform(${BRAND_MARK}|&trade;)?`, "g"), `Arena Solutions Platform${BRAND_MARK_HTML}`);
  const [name, ...rest] = lines;
  return `<table cellpadding="0" cellspacing="0" style="margin:22px 0 6px;border-left:3px solid #4F6EF7"><tr><td style="padding:2px 0 2px 12px;font-family:'Plus Jakarta Sans',Arial,sans-serif">`
    + `<p style="margin:0;color:#f1f5f9;font-size:14px;font-weight:700;line-height:1.5">${brand(name)}</p>`
    + rest.map(l => `<p style="margin:0;color:#94a3b8;font-size:13px;line-height:1.5">${linkify(l, brand)}</p>`).join("")
    + `</td></tr></table>`;
}

export const blocksForRole = role => INVITE_BLOCKS.filter(b => b.roles[role]);

// Facts the AI may use (editable per role): the only source of figures in the e-mail.
export function defaultFacts(role, settings, es = true) {
  const f = estimationFactors(settings);
  const pct = v => Math.round((1 - Number(v)) * 100);
  const common = es
    ? ["Plataforma de soporte y desarrollo SAP con IA: casos, análisis, especificaciones, implementación y transportes en un solo lugar."]
    : ["AI-assisted SAP support and development platform: cases, analysis, specifications, implementation and transports in one place."];
  const byRole = {
    client: es ? [
      `Ahorro de horas: los objetos que la plataforma implementa automáticamente toman cerca de un ${pct(f.automation.auto)} % menos horas que el estándar; los semiautomáticos, cerca de un ${pct(f.automation.semi)} % menos.`,
      "Cada caso muestra horas estándar y horas Arena antes de aprobar la especificación.",
      "Acceso a SAP: VPN por proyecto, verificación de solo lectura, contraseñas guardadas en el servidor, revisión del código antes de escribir en SAP.",
      "Planes de servicio por bolsa de horas con SLA.",
    ] : [
      `Hours saved: objects the platform implements automatically take about ${pct(f.automation.auto)}% fewer hours than standard; semi-automatic ones about ${pct(f.automation.semi)}% fewer.`,
      "Every case shows standard and Arena hours before the specification is approved.",
      "SAP access: per-project VPN, read-only verification, passwords kept on the server, code reviewed before it is written to SAP.",
      "Service plans by hours bucket with SLA.",
    ],
    consultant: es ? [
      "Casos de soporte y desarrollo SAP por módulo, asignados según perfil y disponibilidad.",
      "Herramientas: especificaciones preparadas por IA, código generado y revisado antes de escribir, verificación de cobertura y verificación en SAP.",
    ] : [
      "SAP support and development cases by module, assigned by profile and availability.",
      "Tools: AI-prepared specifications, generated code reviewed before writing, coverage and SAP verification.",
    ],
    headhunter: es ? [
      "Comisión por colocación acordada en cada propuesta (referencia: 15 %).",
      "Panel para invitar candidatos, presentarlos y seguir su estado hasta la colocación.",
    ] : [
      "Placement commission agreed in each proposal (reference: 15%).",
      "Dashboard to invite candidates, present them and follow them until placement.",
    ],
    seller: es ? [
      "Comisiones por venta según el catálogo de soluciones.",
      "Protección de las oportunidades registradas por el vendedor.",
    ] : [
      "Sales commissions according to the solutions catalog.",
      "Protection of the opportunities the seller registers.",
    ],
    partner: es ? [
      "Área partner con marca propia, gestión de equipos y proyectos, y planes de servicio para sus clientes.",
      `Las mismas herramientas de IA y el mismo ahorro de horas (cerca de un ${pct(f.automation.auto)} % en objetos automáticos).`,
    ] : [
      "Partner area with own brand, team and project management, and service plans for its customers.",
      `The same AI tools and hours saved (about ${pct(f.automation.auto)}% on automatic objects).`,
    ],
  };
  return [...common, ...(byRole[role] ?? [])].map(x => `- ${x}`).join("\n");
}

export function defaultTemplate(role, settings, es = true) {
  const r = INVITE_ROLES.find(x => x.id === role);
  return {
    role,
    blocks: blocksForRole(role).map(b => ({ key: b.key, on: b.roles[role] === "on" })),
    tone: "formal",
    lang: es ? "es" : "en",
    sender: defaultSender(es),
    extra: "",
    facts: defaultFacts(role, settings, es),
    subjects: [], subject: "", preheader: "", sections: [], ctaText: es ? r?.ctaEs : r?.ctaEn,
  };
}

/** Prompt for the AI: only the selected blocks, in order, using only the facts. */
export function buildInvitePrompt(tpl, role) {
  const r = INVITE_ROLES.find(x => x.id === role);
  const es = tpl.lang === "es";
  const sel = (tpl.blocks ?? []).filter(b => b.on).map(b => INVITE_BLOCKS.find(x => x.key === b.key)).filter(b => b && !b.fixed);
  return `Write a promotional invitation e-mail to join the platform.

AUDIENCE: ${es ? r.audienceEs : r.audienceEn}
GOAL: that the reader will ${es ? r.goalEs : r.goalEn}.
LANGUAGE: ${es ? "Spanish (neutral Latin American)" : "English"}.
TONE: ${tpl.tone === "cercano" || tpl.tone === "friendly" ? "close and friendly, still professional" : "formal and professional"}.
${tpl.sender ? `SENDER (the e-mail is written by this person; the platform adds the signature, so do not write a sign-off or signature): ${tpl.sender.replace(/\n+/g, " · ")}\n` : ""}
FACTS — the ONLY source of figures, percentages, commissions and claims. Never invent a number, a customer name, a certification or a promise that is not here:
${tpl.facts || "(none)"}
${tpl.extra ? `\nADDITIONAL INSTRUCTIONS FROM THE SENDER:\n${tpl.extra}\n` : ""}
SECTIONS, in this exact order (one section per block; skip a block only when the facts give nothing for it):
${sel.map((b, i) => `${i + 1}. key "${b.key}" — ${es ? b.es : b.en}: ${b.guide}`).join("\n")}

The only action offered is to create the account with the button: never a demo, a demonstration, a meeting or a call, in any section.
Use the placeholders {nombre} and {empresa} where the reader's name or company go (they are replaced when sending). Short paragraphs; a list item starts with "- ". No HTML, no markdown headings, no emojis.

Answer ONLY with this JSON:
{"subjects":["three subject lines, under 60 characters"],"preheader":"one line under 90 characters","sections":[{"key":"block key","heading":"short heading, or empty for the greeting","body":"text"}],"ctaText":"button text to create the account, under 30 characters, like \"${es ? r.ctaEs : r.ctaEn}\""}`;
}

// No role is offered a demo or a meeting: the only action of an invitation is to create the account.
const NO_SIGNUP_RE = /\b(demos?|demostraci[oó]n(es)?|demonstrations?|reuni[oó]n(es)?|meetings?|agend\w*|llamada|videollamada)\b/i;
const splitSentences = t => String(t ?? "").split(/(?<=[.!?])\s+/);
/** The template with any demo / meeting offer removed: the button and the closing line invite to sign up. */
export function signupOnly(tpl, role) {
  if (!tpl) return tpl;
  const r = INVITE_ROLES.find(x => x.id === (role ?? tpl.role));
  const es = tpl.lang !== "en";
  const cta = es ? r?.ctaEs : r?.ctaEn;
  const closing = es ? `Cree su cuenta con el botón de abajo y comience hoy mismo.` : `Create your account with the button below and get started today.`;
  const clean = body => String(body ?? "").split("\n").map(line => {
    if (!NO_SIGNUP_RE.test(line)) return line;
    return splitSentences(line).filter(x => !NO_SIGNUP_RE.test(x)).join(" ");
  }).filter((line, i, a) => line.trim() || (a[i - 1] ?? "").trim()).join("\n").trim();
  const sections = (tpl.sections ?? []).map(sec => {
    if (!NO_SIGNUP_RE.test(sec.body) && !NO_SIGNUP_RE.test(sec.heading)) return sec;
    const body = clean(sec.body);
    return { ...sec, heading: NO_SIGNUP_RE.test(sec.heading) ? "" : sec.heading, body: sec.key === "cta" ? (body ? `${body} ${closing}` : closing) : body };
  }).filter(sec => sec.key === "cta" || String(sec.body).trim() || String(sec.heading).trim());
  const subjects = (tpl.subjects ?? []).filter(x => !NO_SIGNUP_RE.test(x));
  return {
    ...tpl, sections, subjects,
    subject: NO_SIGNUP_RE.test(tpl.subject ?? "") ? (subjects[0] ?? "") : tpl.subject,
    preheader: NO_SIGNUP_RE.test(tpl.preheader ?? "") ? "" : tpl.preheader,
    ctaText: !tpl.ctaText || NO_SIGNUP_RE.test(tpl.ctaText) ? cta : tpl.ctaText,
  };
}

const esc = t => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Sections → e-mail body HTML (dark e-mail layout of buildEmailHtml). */
// UTM of the links of the invitation e-mails to the landing (Settings → Visits counts them as visits from invitations).
export const inviteUtm = (role, content) => `?utm_source=invitacion&utm_medium=email&utm_campaign=invitacion-${role || "general"}&utm_content=${content}`;

// Promotional video block: the poster of the landing video, linked to the landing's video section.
// {{site_url}} is replaced with the platform address when sending.
export function videoBlockHtml(es, utm = "") {
  const L = (en, sp) => (es ? sp : en);
  return `<h3 style="margin:22px 0 10px;color:#ffffff;font-size:16px;font-weight:700">${L("See the platform in action", "Mira la plataforma en acción")}</h3>
<a href="{{site_url}}/video${utm}" style="display:block;text-decoration:none"><img src="{{site_url}}/media/arena-promo-poster.jpg" width="448" alt="${L("Arena Solutions Platform promotional video", "Video promocional de Arena Solutions Platform")}" style="display:block;width:100%;max-width:448px;height:auto;border:0;border-radius:12px"></a>
<p style="margin:10px 0 14px;text-align:center"><a href="{{site_url}}/video${utm}" style="display:inline-block;color:#93c5fd;font-size:13px;font-weight:700;text-decoration:none;border:1px solid rgba(79,110,247,0.5);border-radius:999px;padding:7px 16px">${L("Watch the video", "Ver el video")}</a></p>`;
}

// The body: the AI sections in their order, with the fixed blocks (video) placed where they are in the block list.
// The signature goes after the button when it is the last block, else where it is in the list.
export function inviteBodyHtml(tpl, es, sample = {}) {
  const sections = tpl.sections ?? [];
  const blocks = tpl.blocks ?? [];
  const order = blocks.map(b => b.key);
  const fixed = [];
  if (blocks.some(b => b.key === "video" && b.on)) fixed.push(["video", videoBlockHtml(es, inviteUtm(tpl.role, "video"))]);
  if (signatureInBody(tpl)) fixed.push(["signature", signatureHtml(tpl.sender)]);
  fixed.sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
  let html = "", from = 0;
  for (const [key, block] of fixed) {
    const ki = order.indexOf(key);
    let at = sections.findIndex((s, i) => i >= from && order.indexOf(s.key) > ki);
    if (at < 0) at = sections.length;
    html += sectionsToHtml(sections.slice(from, at), sample) + block;
    from = at;
  }
  return html + sectionsToHtml(sections.slice(from), sample);
}
const signatureOn = tpl => (tpl.blocks ?? []).some(b => b.key === "signature" && b.on) && !!String(tpl.sender ?? "").trim();
const signatureLast = tpl => { const on = (tpl.blocks ?? []).filter(b => b.on); return on[on.length - 1]?.key === "signature"; };
const signatureInBody = tpl => signatureOn(tpl) && !signatureLast(tpl);
/** Signature placed after the button (the signature is the last block). */
export const inviteAfterCtaHtml = tpl => (signatureOn(tpl) && signatureLast(tpl) ? signatureHtml(tpl.sender) : "");

export function sectionsToHtml(sections, sample = {}) {
  const fill = t => String(t ?? "").replace(/\{nombre\}/g, sample.nombre ?? "{nombre}").replace(/\{empresa\}/g, sample.empresa ?? "{empresa}");
  return (sections ?? []).map(s => {
    const lines = fill(s.body).split("\n");
    let html = "", list = [];
    const flush = () => { if (list.length) { html += `<ul style="margin:0 0 14px;padding-left:20px;color:#cbd5e1;font-size:14px;line-height:1.7">${list.map(li => `<li>${esc(li)}</li>`).join("")}</ul>`; list = []; } };
    for (const ln of lines) {
      const t = ln.trim();
      if (/^[-•]\s+/.test(t) || /^\d+[.)]\s+/.test(t)) { list.push(t.replace(/^([-•]|\d+[.)])\s+/, "")); continue; }
      flush();
      if (t) html += `<p style="margin:0 0 14px;color:#cbd5e1;font-size:14px;line-height:1.7">${esc(t)}</p>`;
    }
    flush();
    const h = s.heading ? `<h3 style="margin:22px 0 8px;color:#ffffff;font-size:16px;font-weight:700">${esc(fill(s.heading))}</h3>` : "";
    return h + html;
  }).join("");
}

// ── Phase 2: recipients, personal links, sign-up attribution ─────────────────

// Parses pasted text or a CSV file: one recipient per line, separated by comma, semicolon or tab.
// A first line with column names (email/correo, nombre/first name, apellido/last name, empresa/company)
// sets the order; without one the order is: email, first name, last name, company.
export function parseRecipients(text) {
  const lines = String(text ?? "").replace(/\r/g, "").split("\n").map(l => l.trim()).filter(Boolean);
  if (!lines.length) return [];
  const sep = [";", "\t", ","].find(s => lines[0].includes(s)) ?? ",";
  const split = l => l.split(sep).map(c => c.trim().replace(/^"(.*)"$/, "$1").trim());
  const norm = h => h.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z]/g, "");
  const COLS = {
    email: ["email", "correo", "mail", "correoelectronico", "emailaddress"],
    first_name: ["nombre", "firstname", "first", "name", "nombres"],
    last_name: ["apellido", "apellidos", "lastname", "last", "surname"],
    company: ["empresa", "company", "compania", "organizacion", "organization"],
  };
  let order = ["email", "first_name", "last_name", "company"];
  const head = split(lines[0]).map(norm);
  const mapped = head.map(h => Object.keys(COLS).find(k => COLS[k].includes(h)) ?? null);
  let start = 0;
  if (mapped.includes("email") && !lines[0].includes("@")) { order = mapped; start = 1; }
  const out = [];
  for (const l of lines.slice(start)) {
    const cells = split(l);
    const r = { email: "", first_name: "", last_name: "", company: "" };
    order.forEach((k, i) => { if (k) r[k] = cells[i] ?? ""; });
    // Lines without columns that still contain an address: take the address.
    if (!/^[^@\s]+@[^@\s]+$/.test(r.email)) {
      const m = (r.email.includes("@") ? r.email : l).match(/[^\s<>,;"]+@[^\s<>,;"]+/);
      if (m) r.email = m[0];
    }
    r.email = r.email.toLowerCase();
    r.valid = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(r.email);
    out.push(r);
  }
  return out;
}

// The invitation link stores the invite here, so the sign-up screen can prefill it and link the account.
export const PENDING_INVITE_KEY = "arena_prospect_invite";
export function readPendingInvite() {
  try { const v = JSON.parse(localStorage.getItem(PENDING_INVITE_KEY) ?? "null"); return v?.token ? v : null; } catch { return null; }
}
export function clearPendingInvite() { try { localStorage.removeItem(PENDING_INVITE_KEY); } catch { /* ignore */ } }
// Invitation role → sign-up role and option.
export function signupRoleFor(role) {
  if (role === "seller") return { role: "consultant", seller: true };
  if (role === "partner") return { role: "consultant", partner: true };
  return { role };
}

export const SKIP_REASONS = {
  invalid: ["Invalid address", "Correo inválido"],
  duplicate: ["Repeated in the list", "Repetido en la lista"],
  unsubscribed: ["Unsubscribed", "Se dio de baja"],
  has_account: ["Already has an account", "Ya tiene cuenta"],
  recent_invite: ["Invited recently", "Invitado hace poco"],
  daily_limit: ["Daily limit reached", "Límite diario alcanzado"],
};
export const INVITE_STATUS = {
  queued: ["Queued", "En cola", "gray"], sent: ["Sent", "Enviado", "blue"], opened: ["Opened the e-mail", "Abrió el correo", "blue"],
  failed: ["Failed", "Falló", "red"], bounced: ["Bounced", "Rebotó", "red"],
  clicked: ["Opened the link", "Abrió el enlace", "amber"], registered: ["Signed up", "Se registró", "green"],
  unsubscribed: ["Unsubscribed", "Se dio de baja", "gray"],
};
