// /welcome — page a customer's user opens from the invitation e-mail (Partners → Customers → Users → Invite):
// a presentation of the platform for the role they were given (video + three features with screens of the
// platform), and on the right the invitation summed up with the button to create the account
// (/?signup=<email>&to=<customer>). The data comes in the link (see customerInviteEmail.js: customerWelcomeUrl).
// The screens are drawn like the platform's own (sample data); real captures can replace them in SCREEN_IMAGES.
import { useEffect, useMemo, useState } from "react";
import { ArrowRight, CheckCircle2, LogIn, Mail, PlayCircle, Sparkles } from "lucide-react";
import { NovaLandingMark } from "./LandingView.jsx";
import { ROLE_POINTS, CUSTOMER_ROLE_NAMES, customerSignupUrl } from "../lib/customerInviteEmail.js";

// Optional real captures of the platform (files in /public/media/welcome/…), by screen key; when one is set the
// page shows it instead of the drawn screen. Use captures with demo data only: the page is public.
const SCREEN_IMAGES = {};

// The three screens of each role, in the order of the role's points (customerInviteEmail.js: ROLE_POINTS).
const ROLE_SCREENS = {
  admin: ["portfolio", "approval", "team"],
  project_manager: ["portfolio", "approval", "report"],
  key_user: ["cases", "approval", "tests"],
  consultant: ["cases", "ai", "team"],
  final_user: ["cases", "tracking", "tests"],
  viewer: ["portfolio", "report", "approval"],
};
const SCREEN_TEXT = {
  portfolio: ["Every project and case, with its progress, dates and hours, in one view.", "Todos los proyectos y casos, con su avance, fechas y horas, en una sola vista."],
  approval: ["Specifications, proposals and deliveries arrive for review: approve or ask for changes in one click.", "Las especificaciones, propuestas y entregas llegan para revisión: apruebas o pides cambios con un clic."],
  team: ["People of the customer and of the partner, each with their role, working on the same cases.", "Las personas del cliente y del partner, cada una con su rol, trabajando sobre los mismos casos."],
  report: ["Status reports with hours, milestones and open points, ready to share.", "Reportes de estado con horas, hitos y puntos abiertos, listos para compartir."],
  cases: ["Each requirement or issue is a case that moves from analysis to delivery, visible to everyone.", "Cada requerimiento o incidencia es un caso que avanza de análisis a entrega, visible para todos."],
  ai: ["AI that reads the SAP system, proposes the solution and drafts the specification.", "IA que lee el sistema SAP, propone la solución y redacta la especificación."],
  tests: ["Test plans with the steps to follow and the result of each one.", "Planes de prueba con los pasos a seguir y el resultado de cada uno."],
  tracking: ["The status of your cases at all times, with notices when something changes.", "El estado de tus casos en todo momento, con avisos cuando algo cambia."],
};

// ── Screens drawn like the platform (sample data) ─────────────────────────────
const C = { card: "rgba(255,255,255,.035)", line: "rgba(255,255,255,.08)", blue: "#4F6EF7", green: "#10b981", amber: "#f59e0b", violet: "#8b5cf6", red: "#ef4444", txt: "#e2e8f0", mute: "#94a3b8" };
function Frame({ url, children }) {
  return (
    <div className="rounded-2xl overflow-hidden border shadow-2xl" style={{ borderColor: C.line, background: "#0f1624", boxShadow: "0 30px 60px -20px rgba(79,110,247,.25)" }}>
      <div className="flex items-center gap-1.5 px-3 py-2 border-b" style={{ borderColor: C.line, background: "#0b111d" }}>
        {["#FF5F57", "#FFBD2E", "#28C940"].map(c => <span key={c} className="w-2.5 h-2.5 rounded-full" style={{ background: c }} />)}
        <span className="ml-3 text-[10px] px-2 py-0.5 rounded-md truncate" style={{ background: "rgba(255,255,255,.05)", color: C.mute }}>arenasolutionsplatform.com/{url}</span>
      </div>
      <div className="p-4 text-[11px]" style={{ color: C.txt }}>{children}</div>
    </div>
  );
}
const Pill = ({ c, children }) => <span className="px-1.5 py-0.5 rounded-full text-[9px] font-semibold" style={{ background: `${c}22`, color: c }}>{children}</span>;
const Bar = ({ pct, c = C.blue }) => <div className="h-1.5 rounded-full w-full" style={{ background: "rgba(255,255,255,.07)" }}><div className="h-1.5 rounded-full" style={{ width: `${pct}%`, background: c }} /></div>;

function Screen({ k, es, customer }) {
  const L = (en, sp) => (es ? sp : en);
  if (SCREEN_IMAGES[k]) return <img src={SCREEN_IMAGES[k]} alt="" className="rounded-2xl border w-full" style={{ borderColor: C.line }} />;
  const cu = customer || "ACME";
  if (k === "portfolio") return (
    <Frame url="projects">
      <div className="grid grid-cols-3 gap-2 mb-3">
        {[[L("Open cases", "Casos abiertos"), "14", C.blue], [L("Delivered", "Entregados"), "37", C.green], [L("Hours this month", "Horas del mes"), "212", C.violet]].map(([l, v, c]) => (
          <div key={l} className="rounded-lg p-2" style={{ background: C.card }}><div style={{ color: C.mute }} className="text-[9px]">{l}</div><div className="text-lg font-bold" style={{ color: c }}>{v}</div></div>
        ))}
      </div>
      {[[`${cu} · S/4HANA ${L("rollout", "rollout")}`, 72, C.blue, L("On track", "En tiempo")], [`${cu} · ${L("SD pricing", "Precios SD")}`, 45, C.amber, L("At risk", "En riesgo")], [`${cu} · ${L("FI closing", "Cierre FI")}`, 90, C.green, L("Delivering", "Entregando")]].map(([n, p, c, s]) => (
        <div key={n} className="py-2 border-t" style={{ borderColor: C.line }}>
          <div className="flex justify-between mb-1"><span className="font-semibold truncate">{n}</span><Pill c={c}>{s}</Pill></div>
          <div className="flex items-center gap-2"><Bar pct={p} c={c} /><span style={{ color: C.mute }} className="text-[9px] w-7 text-right">{p}%</span></div>
        </div>
      ))}
    </Frame>
  );
  if (k === "approval") return (
    <Frame url="review">
      <div className="flex items-center justify-between mb-2"><span className="font-bold text-[12px]">{L("Functional specification", "Especificación funcional")} · SD-0142</span><Pill c={C.amber}>{L("Waiting for you", "Esperando tu revisión")}</Pill></div>
      {[[L("1. Business need", "1. Necesidad del negocio"), 100], [L("2. Proposed solution", "2. Solución propuesta"), 100], [L("3. SAP objects", "3. Objetos SAP"), 100], [L("4. Test cases", "4. Casos de prueba"), 100]].map(([s]) => (
        <div key={s} className="flex items-center gap-2 py-1.5 border-t" style={{ borderColor: C.line }}><CheckCircle2 size={12} color={C.green} /><span>{s}</span>
          <span className="ml-auto h-1.5 w-24 rounded-full" style={{ background: "rgba(255,255,255,.07)" }} /></div>
      ))}
      <div className="flex gap-2 mt-3 justify-end">
        <span className="px-3 py-1.5 rounded-lg border text-[10px]" style={{ borderColor: C.line, color: C.mute }}>{L("Ask for changes", "Pedir cambios")}</span>
        <span className="px-3 py-1.5 rounded-lg text-[10px] font-semibold text-white" style={{ background: C.green }}>{L("Approve", "Aprobar")}</span>
      </div>
    </Frame>
  );
  if (k === "team") return (
    <Frame url="team">
      {[["MR", L("Maria R.", "María R."), L("Customer admin", "Admin. del cliente"), C.blue], ["JP", "Jorge P.", "Project manager", C.violet], ["AL", "Ana L.", L("Key user · SD", "Usuario clave · SD"), C.green], ["CS", "Carlos S.", L("Consultant · FI", "Consultor · FI"), C.amber]].map(([i, n, r, c]) => (
        <div key={i} className="flex items-center gap-2 py-2 border-t first:border-t-0" style={{ borderColor: C.line }}>
          <span className="w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-bold text-white" style={{ background: c }}>{i}</span>
          <div className="flex-1"><div className="font-semibold">{n}</div><div style={{ color: C.mute }} className="text-[9px]">{r} · {cu}</div></div>
          <Pill c={C.green}>{L("Active", "Activo")}</Pill>
        </div>
      ))}
    </Frame>
  );
  if (k === "report") {
    const bars = [38, 52, 47, 61, 58, 72];
    return (
      <Frame url="project-status">
        <div className="flex justify-between mb-2"><span className="font-bold text-[12px]">{L("Status report", "Reporte de estado")} · {cu}</span><Pill c={C.green}>{L("On track", "En tiempo")}</Pill></div>
        <div className="grid grid-cols-[1fr_90px] gap-3 items-end">
          <div>
            <div style={{ color: C.mute }} className="text-[9px] mb-1">{L("Hours per week", "Horas por semana")}</div>
            <div className="flex items-end gap-1.5 h-24">{bars.map((b, i) => <div key={i} className="flex-1 rounded-t" style={{ height: `${b * 1.3}%`, background: i === bars.length - 1 ? C.blue : "rgba(79,110,247,.45)" }} />)}</div>
          </div>
          <svg viewBox="0 0 42 42" className="w-full">
            <circle cx="21" cy="21" r="15.9" fill="none" stroke="rgba(255,255,255,.08)" strokeWidth="5" />
            <circle cx="21" cy="21" r="15.9" fill="none" stroke={C.green} strokeWidth="5" strokeDasharray="62 38" strokeDashoffset="25" />
            <circle cx="21" cy="21" r="15.9" fill="none" stroke={C.amber} strokeWidth="5" strokeDasharray="23 77" strokeDashoffset="63" />
            <text x="21" y="23.5" textAnchor="middle" fontSize="7" fontWeight="700" fill={C.txt}>62%</text>
          </svg>
        </div>
        <div className="mt-2 pt-2 border-t" style={{ borderColor: C.line, color: C.mute }}>{L("Next milestone: integration tests · Mar 12", "Próximo hito: pruebas integrales · 12 mar")}</div>
      </Frame>
    );
  }
  if (k === "cases") {
    const cols = [[L("Analysis", "Análisis"), C.violet, ["MM-0211", "FI-0098"]], [L("Specification", "Especificación"), C.amber, ["SD-0142"]], [L("Development", "Desarrollo"), C.blue, ["SD-0137", "PP-0051"]], [L("Delivered", "Entregado"), C.green, ["FI-0090"]]];
    return (
      <Frame url="cases">
        <div className="grid grid-cols-4 gap-2">
          {cols.map(([n, c, items]) => (
            <div key={n} className="rounded-lg p-1.5" style={{ background: C.card }}>
              <div className="text-[9px] font-semibold mb-1.5 flex items-center gap-1" style={{ color: c }}><span className="w-1.5 h-1.5 rounded-full" style={{ background: c }} />{n}</div>
              {items.map(id => (
                <div key={id} className="rounded-md p-1.5 mb-1.5 border" style={{ borderColor: C.line, background: "#111a2b" }}>
                  <div className="font-semibold text-[9px]">{id}</div><div className="h-1 rounded mt-1 w-4/5" style={{ background: "rgba(255,255,255,.08)" }} /><div className="h-1 rounded mt-0.5 w-3/5" style={{ background: "rgba(255,255,255,.06)" }} />
                </div>
              ))}
            </div>
          ))}
        </div>
      </Frame>
    );
  }
  if (k === "ai") return (
    <Frame url="cases/SD-0142/analysis">
      <div className="flex items-center gap-1.5 mb-2 font-bold text-[12px]"><Sparkles size={13} color={C.violet} />{L("AI analysis", "Análisis con IA")}</div>
      <div className="rounded-lg p-2 mb-2" style={{ background: "rgba(139,92,246,.1)", color: "#ddd6fe" }}>{L("The pricing routine reads condition ZPR1 before the discount. Proposed: a BAdI in the pricing exit, no change to the standard.", "La rutina de precios lee la condición ZPR1 antes del descuento. Propuesta: un BAdI en la salida de precios, sin modificar el estándar.")}</div>
      {[["ZCL_SD_PRICING_EXT", L("Class", "Clase"), L("new", "nuevo")], ["BADI_SD_PRICING", "BAdI", L("implementation", "implementación")], ["ZSD_PRICE_LOG", L("Table", "Tabla"), L("new", "nuevo")]].map(([o, t, s]) => (
        <div key={o} className="flex items-center gap-2 py-1.5 border-t" style={{ borderColor: C.line }}><code className="text-[10px]" style={{ color: "#93c5fd" }}>{o}</code><span style={{ color: C.mute }} className="text-[9px]">{t}</span><span className="ml-auto"><Pill c={C.blue}>{s}</Pill></span></div>
      ))}
    </Frame>
  );
  if (k === "tests") return (
    <Frame url="cases/SD-0142/tests">
      <div className="font-bold text-[12px] mb-2">{L("Test plan", "Plan de pruebas")} · SD-0142</div>
      {[[L("Create order with discount", "Crear pedido con descuento"), C.green, L("Passed", "Aprobada")], [L("Price with condition ZPR1", "Precio con condición ZPR1"), C.green, L("Passed", "Aprobada")], [L("Invoice and accounting", "Factura y contabilidad"), C.amber, L("In progress", "En curso")], [L("Credit note", "Nota de crédito"), C.mute, L("Pending", "Pendiente")]].map(([s, c, st], i) => (
        <div key={s} className="flex items-center gap-2 py-1.5 border-t" style={{ borderColor: C.line }}><span style={{ color: C.mute }} className="w-4">{i + 1}.</span><span>{s}</span><span className="ml-auto"><Pill c={c}>{st}</Pill></span></div>
      ))}
    </Frame>
  );
  // tracking
  return (
    <Frame url="my-cases">
      {[["SD-0142", L("Specification approved", "Especificación aprobada"), C.green, "2h"], ["MM-0211", L("Question from the consultant", "Pregunta del consultor"), C.amber, "1d"], ["FI-0090", L("Delivered to production", "Entregado a producción"), C.blue, "3d"]].map(([id, e, c, t]) => (
        <div key={id} className="flex items-start gap-2 py-2 border-t first:border-t-0" style={{ borderColor: C.line }}>
          <span className="mt-1 w-2 h-2 rounded-full" style={{ background: c }} />
          <div className="flex-1"><div className="font-semibold">{id}</div><div style={{ color: C.mute }}>{e}</div></div>
          <span style={{ color: C.mute }} className="text-[9px]">{t}</span>
        </div>
      ))}
    </Frame>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────
export default function CustomerWelcomeView() {
  const q = useMemo(() => new URLSearchParams(window.location.search), []);
  const email = String(q.get("e") ?? "").trim().toLowerCase();
  const customer = String(q.get("c") ?? "").slice(0, 120);
  const partner = String(q.get("p") ?? "").slice(0, 120);
  const inviter = String(q.get("by") ?? "").slice(0, 120);
  const first = String(q.get("n") ?? "").trim().split(/\s+/)[0].slice(0, 60);
  const role = ROLE_POINTS[q.get("r")] ? q.get("r") : "key_user";
  const [es, setEs] = useState(() => (q.get("l") ? q.get("l") !== "en" : (navigator.language ?? "es").toLowerCase().startsWith("es")));
  const L = (en, sp) => (es ? sp : en);
  useEffect(() => { document.title = L(`Invitation to ${customer || "Arena"} · Arena Solutions Platform`, `Invitación a ${customer || "Arena"} · Arena Solutions Platform`); }, [es]); // eslint-disable-line react-hooks/exhaustive-deps

  const validEmail = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email);
  const signup = validEmail ? customerSignupUrl(email, customer, role) : "/";
  const roleName = (CUSTOMER_ROLE_NAMES[role])[es ? 1 : 0];
  const points = ROLE_POINTS[role][es ? "es" : "en"].map(t => t.replace(/\{c\}/g, customer || L("your company", "tu empresa")));
  const screens = ROLE_SCREENS[role];
  const signIn = () => { try { localStorage.setItem("arena_returning", "1"); } catch { /* ignore */ } window.location.href = "/"; };

  const Card = ({ compact = false }) => (
    <div className="rounded-2xl border p-5" style={{ background: "rgba(15,22,36,.92)", borderColor: "rgba(79,110,247,.35)", backdropFilter: "blur(8px)" }}>
      <div className="text-[11px] font-semibold uppercase tracking-wider mb-2" style={{ color: "#93c5fd" }}>{L("Your invitation", "Tu invitación")}</div>
      <p className="text-[15px] font-bold leading-snug text-white mb-3">
        {partner ? <>{partner} {L("invites you to", "te invita a")} {customer || "Arena"}</> : L(`You are invited to ${customer || "Arena"}`, `Te invitaron a ${customer || "Arena"}`)}
      </p>
      {!compact && (
        <ul className="space-y-1.5 text-[13px] mb-4" style={{ color: C.mute }}>
          <li><span style={{ color: C.txt }}>{L("Role", "Rol")}:</span> {roleName}</li>
          {customer && <li><span style={{ color: C.txt }}>{L("Customer", "Cliente")}:</span> {customer}</li>}
          {inviter && <li><span style={{ color: C.txt }}>{L("Invited by", "Te invita")}:</span> {inviter}{partner ? ` · ${partner}` : ""}</li>}
          {validEmail && <li className="flex items-center gap-1.5 break-all"><Mail size={13} />{email}</li>}
        </ul>
      )}
      <a href={signup} className="flex items-center justify-center gap-2 w-full rounded-xl py-3 text-[15px] font-bold text-white transition hover:brightness-110" style={{ background: C.blue }}>
        {L("Create my account", "Crear mi cuenta")}<ArrowRight size={16} />
      </a>
      {!compact && <>
        <p className="text-[12px] mt-3 leading-relaxed" style={{ color: C.mute }}>{L(`Use ${validEmail ? email : "the invited e-mail"}: you will see ${customer || "your company"} as soon as you sign in. It takes 2 minutes.`, `Usa ${validEmail ? email : "el correo invitado"}: verás ${customer || "tu empresa"} en cuanto entres. Toma 2 minutos.`)}</p>
        <button type="button" onClick={signIn} className="mt-3 flex items-center gap-1.5 text-[12px] hover:underline" style={{ color: "#93c5fd" }}><LogIn size={13} />{L("I already have an account", "Ya tengo cuenta")}</button>
      </>}
    </div>
  );

  return (
    <div className="min-h-[100dvh] pb-24 lg:pb-0" style={{ background: "#0B0F1A", backgroundImage: "radial-gradient(circle at 75% -10%,rgba(79,110,247,.22) 0%,transparent 60%)", color: C.txt, fontFamily: "'Plus Jakarta Sans',Arial,sans-serif" }}>
      <header className="max-w-6xl mx-auto px-5 py-5 flex items-center gap-3">
        <NovaLandingMark size={34} />
        <span className="text-xl font-extrabold tracking-tight" style={{ color: C.blue }}>Arena</span>
        <span className="text-sm font-semibold" style={{ color: C.mute }}>Solutions Platform™</span>
        <span className="ml-auto inline-flex rounded-lg border overflow-hidden text-xs" style={{ borderColor: C.line }}>
          {[[true, "ES"], [false, "EN"]].map(([v, l]) => <button key={l} type="button" onClick={() => setEs(v)} className="px-2.5 py-1 font-semibold" style={es === v ? { background: C.blue, color: "#fff" } : { color: C.mute }}>{l}</button>)}
        </span>
      </header>

      <main className="max-w-6xl mx-auto px-5 grid lg:grid-cols-[1fr_340px] gap-10">
        <div className="min-w-0">
          {/* Hero */}
          <section className="pt-4 pb-8">
            <div className="text-xs font-semibold uppercase tracking-wider mb-3" style={{ color: "#93c5fd" }}>{customer ? `${customer} · ` : ""}{roleName}</div>
            <h1 className="text-3xl md:text-4xl font-extrabold leading-tight tracking-tight text-white">
              {first ? `${first}, ` : ""}{L(`this is how you will work with ${partner || "your SAP partner"} on Arena`, `así trabajarás con ${partner || "tu partner SAP"} en Arena`)}
            </h1>
            <p className="mt-4 text-[16px] leading-relaxed max-w-2xl" style={{ color: C.mute }}>
              {L("Arena brings SAP support and development together: cases, analysis, specifications, implementation and transports, with AI. Everyone — the customer and the partner — sees the same thing at the same time.",
                "Arena reúne el soporte y el desarrollo SAP en un solo lugar: casos, análisis, especificaciones, implementación y transportes, con IA. Todos — el cliente y el partner — ven lo mismo al mismo tiempo.")}
            </p>
            <div className="lg:hidden mt-6"><Card /></div>
          </section>

          {/* Video */}
          <section className="mb-14">
            <div className="flex items-center gap-2 text-sm font-semibold mb-3" style={{ color: C.txt }}><PlayCircle size={16} color={C.blue} />{L("Arena in 30 seconds", "Arena en 30 segundos")}</div>
            <video className="w-full rounded-2xl border" style={{ borderColor: C.line }} controls playsInline muted preload="metadata" poster="/media/arena-promo-poster.jpg">
              <source src="/media/arena-promo.webm" type="video/webm" />
              <source src="/media/arena-promo.mp4" type="video/mp4" />
            </video>
          </section>

          {/* What you will do, by role */}
          <section className="space-y-16 mb-16">
            <h2 className="text-2xl font-extrabold text-white">{L(`What you will do as ${roleName}`, `Lo que harás como ${roleName}`)}</h2>
            {screens.map((k, i) => (
              <div key={k} className={`grid md:grid-cols-2 gap-8 items-center ${i % 2 ? "md:[&>*:first-child]:order-2" : ""}`}>
                <div>
                  <div className="w-8 h-8 rounded-lg flex items-center justify-center text-sm font-extrabold mb-3" style={{ background: "rgba(79,110,247,.15)", color: "#93c5fd" }}>{i + 1}</div>
                  <h3 className="text-xl font-bold text-white leading-snug mb-2">{points[i]}</h3>
                  <p className="text-[15px] leading-relaxed" style={{ color: C.mute }}>{SCREEN_TEXT[k][es ? 1 : 0]}</p>
                </div>
                <Screen k={k} es={es} customer={customer} />
              </div>
            ))}
          </section>

          {/* How to start */}
          <section className="mb-16">
            <h2 className="text-2xl font-extrabold text-white mb-6">{L("How to start", "Cómo empezar")}</h2>
            <div className="grid sm:grid-cols-3 gap-4">
              {[[L("Create your account", "Crea tu cuenta"), L(`With ${validEmail ? email : "the invited e-mail"}.`, `Con ${validEmail ? email : "el correo invitado"}.`)],
                [L("Confirm your e-mail", "Confirma tu correo"), L("We send you a code to verify it.", "Te enviamos un código para verificarlo.")],
                [L(`See ${customer || "your company"}`, `Ve ${customer || "tu empresa"}`), L("Its projects and cases appear with your role.", "Sus proyectos y casos aparecen con tu rol.")]].map(([t, d], i) => (
                <div key={t} className="rounded-2xl border p-4" style={{ borderColor: C.line, background: C.card }}>
                  <div className="text-2xl font-extrabold mb-2" style={{ color: C.blue }}>{i + 1}</div>
                  <div className="font-bold text-white mb-1">{t}</div><div className="text-sm" style={{ color: C.mute }}>{d}</div>
                </div>
              ))}
            </div>
          </section>
        </div>

        {/* Right: the invitation summed up */}
        <aside className="hidden lg:block"><div className="sticky top-6 pt-4"><Card /></div></aside>
      </main>

      {/* Mobile: the button stays at hand */}
      <div className="lg:hidden fixed bottom-0 inset-x-0 p-3 border-t" style={{ background: "rgba(11,15,26,.95)", borderColor: C.line }}>
        <a href={signup} className="flex items-center justify-center gap-2 w-full rounded-xl py-3 text-[15px] font-bold text-white" style={{ background: C.blue }}>{L("Create my account", "Crear mi cuenta")}<ArrowRight size={16} /></a>
      </div>
    </div>
  );
}
