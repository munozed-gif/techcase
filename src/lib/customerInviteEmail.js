// Invitation of a customer's user (Partners → Customers → Users → Invite): an access invitation with a short
// introduction of the platform, for people who do not know it yet. Spanish or English. The partner invites the
// person to follow its customer's projects; the button opens the presentation page (/welcome, CustomerWelcomeView)
// whose button opens the sign-up with the invited e-mail already written (/?signup=<email>&to=<customer>).
import { buildEmailHtml, publicAppOrigin } from "./utils.js";
import { signatureHtml, SENDER_SITE } from "./prospectInvites.js";
import { BRAND_MARK } from "./brand.js";

const esc = t => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const BRAND = `Arena Solutions Platform${BRAND_MARK}`;

// What the person will do on the platform, by the role the partner gave them in the customer.
export const ROLE_POINTS = {
  admin: {
    es: ["Ver el avance de todos los proyectos y casos de {c} en un solo lugar.", "Aprobar especificaciones, propuestas y entregas.", "Invitar y administrar a las personas de {c}."],
    en: ["See the progress of every project and case of {c} in one place.", "Approve specifications, proposals and deliveries.", "Invite and manage the people of {c}."],
  },
  project_manager: {
    es: ["Seguir el avance de los proyectos y casos de {c}, con fechas y horas.", "Revisar y aprobar especificaciones y entregas.", "Recibir los reportes de estado del proyecto."],
    en: ["Follow the progress of {c}'s projects and cases, with dates and hours.", "Review and approve specifications and deliveries.", "Receive the project status reports."],
  },
  key_user: {
    es: ["Reportar requerimientos e incidencias de SAP y seguir su avance.", "Responder las preguntas del equipo y validar las especificaciones.", "Probar y aprobar las soluciones entregadas."],
    en: ["Report SAP requirements and issues and follow their progress.", "Answer the team's questions and validate the specifications.", "Test and approve the delivered solutions."],
  },
  consultant: {
    es: ["Trabajar los casos asignados de {c}: análisis, especificaciones y pruebas.", "Usar las herramientas de IA de la plataforma para SAP.", "Coordinarte con el equipo del proyecto en un solo lugar."],
    en: ["Work on {c}'s assigned cases: analysis, specifications and tests.", "Use the platform's AI tools for SAP.", "Coordinate with the project team in one place."],
  },
  final_user: {
    es: ["Reportar incidencias y solicitudes de SAP.", "Seguir el estado de tus casos.", "Probar las soluciones cuando estén listas."],
    en: ["Report SAP issues and requests.", "Follow the status of your cases.", "Test the solutions when they are ready."],
  },
  viewer: {
    es: ["Consultar el avance de los proyectos y casos de {c}.", "Leer los reportes de estado.", "Ver las especificaciones y entregas."],
    en: ["Look up the progress of {c}'s projects and cases.", "Read the status reports.", "See the specifications and deliveries."],
  },
};
export const CUSTOMER_ROLE_NAMES = {
  admin: ["Customer admin", "Administrador del cliente"], project_manager: ["Project manager", "Project manager"],
  key_user: ["Key user", "Usuario clave"], consultant: ["Consultant", "Consultor"], final_user: ["End user", "Usuario final"],
  viewer: ["Viewer", "Observador"],
};

// Sign-up link with the invited e-mail (and the customer's name for the banner of the sign-up screen).
export function customerSignupUrl(email, customerName, role) {
  const q = new URLSearchParams({ signup: String(email ?? "").trim().toLowerCase() });
  if (customerName) q.set("to", customerName);
  if (role) q.set("r", role);
  return `${publicAppOrigin()}/?${q.toString()}`;
}

// Presentation page of the invitation (/welcome): the platform for the person's role, and the button to sign up.
export function customerWelcomeUrl({ to, name, role, customerName, partnerName, inviterName, lang }) {
  const q = new URLSearchParams({ e: String(to ?? "").trim().toLowerCase(), r: role || "key_user", l: lang === "en" ? "en" : "es" });
  if (customerName) q.set("c", customerName);
  if (partnerName) q.set("p", partnerName);
  if (inviterName) q.set("by", inviterName);
  if (String(name ?? "").trim()) q.set("n", String(name).trim());
  return `${publicAppOrigin()}/welcome?${q.toString()}`;
}

/**
 * { subject, html } of the invitation.
 * lang 'es' | 'en'; inviter { name, email } signs the e-mail; note: optional personal message of the inviter.
 */
export function buildCustomerInviteEmail({ lang = "es", to, name = "", role = "key_user", customerName, partnerName, inviter = {}, note = "" }) {
  const es = lang !== "en";
  const L = (en, sp) => (es ? sp : en);
  const c = esc(customerName);
  const p = esc(partnerName || L("Your SAP partner", "Tu partner SAP"));
  const first = String(name ?? "").trim().split(/\s+/)[0];
  const roleName = (CUSTOMER_ROLE_NAMES[role] ?? CUSTOMER_ROLE_NAMES.key_user)[es ? 1 : 0];
  const points = ((ROLE_POINTS[role] ?? ROLE_POINTS.key_user)[es ? "es" : "en"]).map(x => esc(x).replace(/\{c\}/g, `<b style="color:#e2e8f0">${c}</b>`));
  const li = points.map(x => `<li style="margin:0 0 6px">${x}</li>`).join("");
  const noteHtml = String(note ?? "").trim()
    ? `<p style="margin:0 0 16px;padding:12px 14px;border-radius:10px;background:rgba(79,110,247,0.08);color:#cbd5e1;font-style:italic">${esc(note.trim()).replace(/\n/g, "<br>")}</p>` : "";
  const email = esc(String(to ?? "").trim().toLowerCase());
  const url = customerWelcomeUrl({ to, name, role, customerName, partnerName, inviterName: inviter.name, lang: es ? "es" : "en" });

  const subject = L(`${partnerName || "Your SAP partner"} invites you to follow ${customerName}'s projects on ${BRAND}`,
    `${partnerName || "Tu partner SAP"} te invita a seguir los proyectos de ${customerName} en ${BRAND}`);
  const bodyHtml = `
<p style="margin:0 0 14px">${first ? `${L("Hi", "Hola")} ${esc(first)},` : L("Hello,", "Hola,")}</p>
<p style="margin:0 0 14px">${L(
    `<b style="color:#e2e8f0">${p}</b> manages the SAP projects of <b style="color:#e2e8f0">${c}</b> on Arena Solutions Platform, and invites you to join as <b style="color:#e2e8f0">${esc(roleName)}</b>.`,
    `<b style="color:#e2e8f0">${p}</b> gestiona los proyectos SAP de <b style="color:#e2e8f0">${c}</b> en Arena Solutions Platform, y te invita a unirte como <b style="color:#e2e8f0">${esc(roleName)}</b>.`)}</p>
${noteHtml}
<p style="margin:0 0 8px">${L("Arena brings SAP support and development together: cases, analysis, specifications, implementation and transports, with AI. With your account you will be able to:",
    "Arena reúne el soporte y el desarrollo SAP en un solo lugar: casos, análisis, especificaciones, implementación y transportes, con IA. Con tu cuenta podrás:")}</p>
<ul style="margin:0 0 16px;padding-left:20px;color:#cbd5e1">${li}</ul>
<p style="margin:0">${L(`See how you will work on the platform and create your account with this e-mail address (<b style="color:#e2e8f0">${email}</b>): you will see ${c} as soon as you sign in.`,
    `Conoce cómo trabajarás en la plataforma y crea tu cuenta con este correo (<b style="color:#e2e8f0">${email}</b>): verás ${c} en cuanto entres.`)}</p>`;

  const sig = signatureHtml([inviter.name, partnerName, inviter.email, SENDER_SITE].filter(x => String(x ?? "").trim()).join("\n"));
  const html = buildEmailHtml({
    title: L(`Join ${customerName} on Arena`, `Únete a ${customerName} en Arena`),
    preheader: esc(L(`${partnerName || "Your SAP partner"} invites you to follow ${customerName}'s SAP projects`,
      `${partnerName || "Tu partner SAP"} te invita a seguir los proyectos SAP de ${customerName}`)),
    bodyHtml, ctaText: L("See my invitation", "Ver mi invitación"), ctaUrl: url,
    afterCtaHtml: sig,
    footerNote: L(`If the button does not open, copy this address in your browser:<br><span style="color:#64748b;word-break:break-all">${esc(url)}</span>`,
      `Si el botón no abre, copia esta dirección en tu navegador:<br><span style="color:#64748b;word-break:break-all">${esc(url)}</span>`),
    bottomNote: L(`You received this invitation because ${p} added you to the users of ${c}. If you were not expecting it, you can ignore it.`,
      `Recibiste esta invitación porque ${p} te agregó a los usuarios de ${c}. Si no la esperabas, puedes ignorarla.`),
  });
  return { subject, html };
}
