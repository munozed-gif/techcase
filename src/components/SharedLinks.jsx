// Links and reports sent by e-mail (project status, case progress, Clean Core report, specification questions,
// proposals), grouped Customer → Project (each project folds).
//   * partnerId empty → "My links": the ones where the signed-in user is a recipient (sidebar → My links).
//   * partnerId given → every link of the partner's projects, with buttons to filter by customer, project and
//     person (partner area → Links; partner owner / admin).
// Revoked links never show (shared_links_list); expired ones show with the "Expired" status.
import { useEffect, useMemo, useState } from "react";
import { BarChart3, ChevronRight, ClipboardList, Clock, ExternalLink, FileText, HelpCircle, Link2, Mail, RefreshCw, ShieldCheck } from "lucide-react";
import { supabase } from "../lib/supabase.js";
import { useT } from "../i18n/index.jsx";

const KINDS = {
  project_status: { en: "Project status",          es: "Estado del proyecto",       Icon: BarChart3,     path: "project-status", color: "text-blue-600 bg-blue-500/10" },
  case_hours:     { en: "Case progress",           es: "Avance del caso",           Icon: Clock,         path: "case-hours",     color: "text-teal-600 bg-teal-500/10" },
  clean_core:     { en: "Clean Core report",       es: "Informe Clean Core",        Icon: ShieldCheck,   path: "clean-core",     color: "text-emerald-600 bg-emerald-500/10" },
  spec_questions: { en: "Specification questions", es: "Preguntas de especificación", Icon: HelpCircle,  path: "questions",      color: "text-amber-600 bg-amber-500/10" },
  proposal:       { en: "Proposal",                es: "Propuesta",                 Icon: FileText,      path: "proposal",       color: "text-violet-600 bg-violet-500/10" },
};
const STATES = {
  active:    { en: "Active",    es: "Activo",     cls: "bg-blue-500/10 text-blue-600 border-blue-500/30" },
  completed: { en: "Completed", es: "Completado", cls: "bg-green-500/10 text-green-600 border-green-500/30" },
  expired:   { en: "Expired",   es: "Vencido",    cls: "bg-gray-500/10 text-gray-500 border-gray-400/40" },
};
const NO_CUSTOMER = "__none__";

function Avatar({ url, name, size = 24, round = false }) {
  const initials = (name ?? "?").split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join("").toUpperCase();
  const cls = `${round ? "rounded-full" : "rounded-lg"} flex-shrink-0`;
  return url
    ? <img src={url} alt="" style={{ width: size, height: size }} className={`${cls} object-cover border border-gray-200`} />
    : <span style={{ width: size, height: size, fontSize: Math.max(9, size * 0.38) }} className={`${cls} bg-blue-600 text-white font-bold inline-flex items-center justify-center`}>{initials || "?"}</span>;
}

function Chip({ active, onClick, children, count }) {
  return (
    <button onClick={onClick}
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-full border transition-colors ${active ? "bg-blue-600 text-white border-blue-600" : "bg-white text-gray-600 border-gray-200 hover:border-blue-400"}`}>
      {children}{count != null && <span className={active ? "text-blue-100" : "text-gray-400"}>{count}</span>}
    </button>
  );
}

export function SharedLinksPanel({ partnerId = null, maxHeight = null, onOpenProject = null }) {
  const { lang } = useT();
  const es = lang === "es";
  const L = (en, sp) => (es ? sp : en);
  const all = !!partnerId;
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);
  const [nonce, setNonce] = useState(0);
  const [fState, setFState] = useState("all");
  const [fKind, setFKind] = useState("all");
  const [fCustomer, setFCustomer] = useState("all");
  const [fProject, setFProject] = useState("all");
  const [fUser, setFUser] = useState("all");
  const [open, setOpen] = useState({});

  useEffect(() => {
    let off = false;
    setError(null);
    supabase.rpc("shared_links_list", { p_partner: partnerId }).then(({ data, error: e }) => {
      if (off) return;
      if (e) { setError(e.message); setRows([]); return; }
      setRows(data ?? []);
    });
    return () => { off = true; };
  }, [partnerId, nonce]);

  const fmt = iso => { try { return iso ? new Date(iso).toLocaleDateString(es ? "es" : "en-US", { day: "numeric", month: "short", year: "numeric" }) : ""; } catch { return ""; } };
  const custKey = r => r.customer_id ?? NO_CUSTOMER;
  const personKey = p => (p?.email ?? "").toLowerCase();

  // Options of the filter buttons (each list counts the links that pass the other filters above it).
  const byState = useMemo(() => (rows ?? []).filter(r => (fState === "all" || r.state === fState) && (fKind === "all" || r.kind === fKind)), [rows, fState, fKind]);
  const customers = useMemo(() => {
    const m = new Map();
    byState.forEach(r => { const k = custKey(r); const c = m.get(k) ?? { id: k, name: r.customer_name ?? L("No customer", "Sin cliente"), logo: r.customer_logo, n: 0 }; c.n++; m.set(k, c); });
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [byState, lang]);
  const byCustomer = useMemo(() => byState.filter(r => fCustomer === "all" || custKey(r) === fCustomer), [byState, fCustomer]);
  const projects = useMemo(() => {
    const m = new Map();
    byCustomer.forEach(r => { const p = m.get(r.project_id) ?? { id: r.project_id, name: r.project_name, avatar: r.project_avatar, n: 0 }; p.n++; m.set(r.project_id, p); });
    return [...m.values()].sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
  }, [byCustomer]);
  const byProject = useMemo(() => byCustomer.filter(r => fProject === "all" || r.project_id === fProject), [byCustomer, fProject]);
  const people = useMemo(() => {
    const m = new Map();
    byProject.forEach(r => (r.recipients ?? []).forEach(p => {
      const k = personKey(p); if (!k) return;
      const x = m.get(k) ?? { key: k, name: p.full_name || p.name || p.email, avatar: p.avatar_url, user: !!p.user_id, n: 0 };
      x.n++; m.set(k, x);
    }));
    return [...m.values()].sort((a, b) => (b.user - a.user) || a.name.localeCompare(b.name));
  }, [byProject]);
  const shown = useMemo(() => byProject.filter(r => fUser === "all" || (r.recipients ?? []).some(p => personKey(p) === fUser)), [byProject, fUser]);

  // Filters that point at something no longer in the list go back to "all".
  useEffect(() => { if (fCustomer !== "all" && !customers.some(c => c.id === fCustomer)) setFCustomer("all"); }, [customers, fCustomer]);
  useEffect(() => { if (fProject !== "all" && !projects.some(p => p.id === fProject)) setFProject("all"); }, [projects, fProject]);
  useEffect(() => { if (fUser !== "all" && !people.some(p => p.key === fUser)) setFUser("all"); }, [people, fUser]);

  const groups = useMemo(() => {
    const cs = new Map();
    shown.forEach(r => {
      const ck = custKey(r);
      const c = cs.get(ck) ?? { id: ck, name: r.customer_name ?? L("No customer", "Sin cliente"), logo: r.customer_logo, projects: new Map() };
      const p = c.projects.get(r.project_id) ?? { id: r.project_id, name: r.project_name, avatar: r.project_avatar, links: [] };
      p.links.push(r); c.projects.set(r.project_id, p); cs.set(ck, c);
    });
    return [...cs.values()].sort((a, b) => a.name.localeCompare(b.name))
      .map(c => ({ ...c, projects: [...c.projects.values()].sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "")) }));
  }, [shown, lang]);

  const stateCount = s => (rows ?? []).filter(r => (s === "all" || r.state === s) && (fKind === "all" || r.kind === fKind)).length;
  const kindsPresent = Object.keys(KINDS).filter(k => (rows ?? []).some(r => r.kind === k));
  const urlOf = r => {
    // Partner view: proposals open in their project (a personal link would count as the customer's view).
    if (r.kind === "proposal") return all ? null : (r.my_token ? `/proposal/${r.my_token}` : null);
    const t = r.my_token ?? r.token;
    return t ? `/${KINDS[r.kind].path}/${t}` : null;
  };
  const isOpen = id => open[id] ?? (fProject !== "all" || projects.length === 1);

  if (!rows) return <div className="py-10 text-center text-sm text-gray-400">{L("Loading…", "Cargando…")}</div>;

  return (
    <div className="space-y-4" style={maxHeight ? { maxHeight, overflowY: "auto" } : undefined}>
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm text-gray-500">
          {all
            ? L("Links and reports sent from the partner's projects, and to whom. Revoked links are not listed.",
                "Enlaces e informes enviados desde los proyectos del partner y a quién. Los revocados no se muestran.")
            : L("Links and reports you received from the projects you take part in. Revoked links are not listed.",
                "Enlaces e informes que recibiste de los proyectos en los que participas. Los revocados no se muestran.")}
        </p>
        <button onClick={() => setNonce(n => n + 1)} title={L("Reload", "Recargar")} className="p-1.5 rounded-lg text-gray-400 hover:text-blue-600 hover:bg-gray-100 flex-shrink-0"><RefreshCw size={15} /></button>
      </div>
      {error && <div className="text-sm text-red-600 bg-red-500/10 border border-red-500/30 rounded-xl px-3 py-2">{error}</div>}

      {/* Filters */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-bold uppercase tracking-wide text-gray-400 w-16">{L("Status", "Estado")}</span>
          <Chip active={fState === "all"} onClick={() => setFState("all")} count={stateCount("all")}>{L("All", "Todos")}</Chip>
          {Object.entries(STATES).map(([k, s]) => <Chip key={k} active={fState === k} onClick={() => setFState(k)} count={stateCount(k)}>{es ? s.es : s.en}</Chip>)}
        </div>
        {kindsPresent.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wide text-gray-400 w-16">{L("Type", "Tipo")}</span>
            <Chip active={fKind === "all"} onClick={() => setFKind("all")}>{L("All", "Todos")}</Chip>
            {kindsPresent.map(k => { const K = KINDS[k]; return <Chip key={k} active={fKind === k} onClick={() => setFKind(k)}><K.Icon size={12} />{es ? K.es : K.en}</Chip>; })}
          </div>
        )}
        {customers.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wide text-gray-400 w-16">{L("Customer", "Cliente")}</span>
            <Chip active={fCustomer === "all"} onClick={() => setFCustomer("all")}>{L("All", "Todos")}</Chip>
            {customers.map(c => <Chip key={c.id} active={fCustomer === c.id} onClick={() => setFCustomer(c.id)} count={c.n}><Avatar url={c.logo} name={c.name} size={16} />{c.name}</Chip>)}
          </div>
        )}
        {projects.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wide text-gray-400 w-16">{L("Project", "Proyecto")}</span>
            <Chip active={fProject === "all"} onClick={() => setFProject("all")}>{L("All", "Todos")}</Chip>
            {projects.map(p => <Chip key={p.id} active={fProject === p.id} onClick={() => setFProject(p.id)} count={p.n}><Avatar url={p.avatar} name={p.name} size={16} />{p.name}</Chip>)}
          </div>
        )}
        {all && people.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wide text-gray-400 w-16">{L("Person", "Usuario")}</span>
            <Chip active={fUser === "all"} onClick={() => setFUser("all")}>{L("Everyone", "Todos")}</Chip>
            {people.map(p => (
              <Chip key={p.key} active={fUser === p.key} onClick={() => setFUser(p.key)} count={p.n}>
                <Avatar url={p.avatar} name={p.name} size={16} round />
                <span title={p.key}>{p.name}</span>
                {!p.user && <Mail size={10} className="opacity-60" title={L("No platform account", "Sin cuenta en la plataforma")} />}
              </Chip>
            ))}
          </div>
        )}
      </div>

      {/* Customer → Project → links */}
      {groups.length === 0 ? (
        <div className="text-center py-10 bg-white rounded-2xl border border-gray-200">
          <Link2 size={28} className="mx-auto text-gray-300 mb-2" />
          <p className="text-sm text-gray-500">{(rows ?? []).length
            ? L("No links match these filters.", "Ningún enlace coincide con estos filtros.")
            : all ? L("No links have been sent yet.", "Todavía no se han enviado enlaces.")
                  : L("You have not received links yet.", "Todavía no has recibido enlaces.")}</p>
        </div>
      ) : groups.map(c => (
        <div key={c.id} className="space-y-2">
          <div className="flex items-center gap-2">
            <Avatar url={c.logo} name={c.name} size={26} />
            <h3 className="font-bold text-gray-900">{c.name}</h3>
            <span className="text-xs text-gray-400">{c.projects.reduce((s, p) => s + p.links.length, 0)} {L("links", "enlaces")}</span>
          </div>
          {c.projects.map(p => {
            const o = isOpen(p.id);
            const counts = Object.keys(STATES).map(s => [s, p.links.filter(l => l.state === s).length]).filter(([, n]) => n);
            return (
              <div key={p.id} className="bg-white rounded-2xl border border-gray-200 overflow-hidden">
                <button onClick={() => setOpen(x => ({ ...x, [p.id]: !o }))} className="w-full flex items-center gap-2.5 px-4 py-3 text-left hover:bg-gray-50">
                  <ChevronRight size={16} className={`text-gray-400 transition-transform ${o ? "rotate-90" : ""}`} />
                  <Avatar url={p.avatar} name={p.name} size={28} />
                  <span className="font-semibold text-gray-900 flex-1 min-w-0 truncate">{p.name}</span>
                  <span className="flex flex-wrap gap-1 justify-end">
                    {counts.map(([s, n]) => <span key={s} className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${STATES[s].cls}`}>{n} {es ? STATES[s].es : STATES[s].en}</span>)}
                  </span>
                </button>
                {o && (
                  <div className="border-t border-gray-100 divide-y divide-gray-100">
                    {p.links.map(l => {
                      const K = KINDS[l.kind] ?? { en: l.kind, es: l.kind, Icon: ClipboardList, color: "text-gray-500 bg-gray-500/10" };
                      const S = STATES[l.state] ?? STATES.active;
                      const url = urlOf(l);
                      const rec = l.recipients ?? [];
                      return (
                        <div key={`${l.kind}-${l.id}`} className="px-4 py-3 flex items-start gap-3">
                          <span className={`w-8 h-8 rounded-lg inline-flex items-center justify-center flex-shrink-0 ${K.color}`}><K.Icon size={16} /></span>
                          <div className="flex-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <span className="text-xs font-semibold text-gray-500">{es ? K.es : K.en}</span>
                              <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${S.cls}`}>{es ? S.es : S.en}</span>
                            </div>
                            <p className="text-sm font-medium text-gray-900 truncate" title={l.title}>{l.title}</p>
                            <p className="text-[11px] text-gray-500">
                              {L("Sent", "Enviado")} {fmt(l.sent_at ?? l.created_at)}
                              {l.state === "completed" && l.completed_at ? ` · ${L("completed", "completado")} ${fmt(l.completed_at)}` : ""}
                              {l.expires_at && l.state !== "completed" ? ` · ${l.state === "expired" ? L("expired", "venció") : L("expires", "vence")} ${fmt(l.expires_at)}` : ""}
                            </p>
                            {all && rec.length > 0 && (
                              <p className="text-[11px] text-gray-500 mt-0.5">
                                <Mail size={10} className="inline mr-1 -mt-0.5" />{L("To", "Para")}: {rec.map((x, i) => (
                                  <span key={`${x.email}-${i}`}>{i ? ", " : ""}
                                    <span title={x.email} className={fUser !== "all" && personKey(x) === fUser ? "font-semibold text-blue-600" : "text-gray-700"}>{x.full_name || x.name || x.email}</span>
                                  </span>
                                ))}
                              </p>
                            )}
                          </div>
                          {!url && all && l.kind === "proposal" && onOpenProject && (
                            <button onClick={() => onOpenProject(l.project_id)}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-800 px-2 py-1 rounded-lg hover:bg-blue-500/10 flex-shrink-0">
                              {L("Open project", "Ver en el proyecto")}<ChevronRight size={12} />
                            </button>
                          )}
                          {url && (
                            <a href={url} target="_blank" rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-800 px-2 py-1 rounded-lg hover:bg-blue-500/10 flex-shrink-0">
                              {L("Open", "Abrir")}<ExternalLink size={12} />
                            </a>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

// Sidebar → My links.
export function MyLinksView() {
  const { lang } = useT();
  return (
    <div className="max-w-5xl mx-auto">
      <h1 className="text-2xl font-bold text-gray-900 mb-1 flex items-center gap-2"><Link2 size={22} className="text-blue-600" />{lang === "es" ? "Mis enlaces" : "My links"}</h1>
      <SharedLinksPanel />
    </div>
  );
}
