// Real time (admin only): standard vs Arena vs logged vs measured real time (machine + consultant), per case,
// activity and object type. Data: effort_events (recorded by the platform, the session runner and jobs).
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Check, ChevronDown, ChevronRight, Cpu, History, Save, Timer, User } from "lucide-react";
import { supabase } from "../lib/supabase.js";
import { useT } from "../i18n/index.jsx";
import { Spinner } from "../components/ProfileComponents.jsx";
import { buildCaseReport, typeSummary, longDays, factorProposals, estimateActions } from "../lib/effortReport.js";
import { estimationFactors, IMPL_MODE_LABEL } from "../lib/estimation.js";

const TXT = {
  es: {
    title: "Tiempo real", sub: "Tiempo medido de máquina (IA, SAP, jobs) y del consultor activo, frente a las horas estándar, Arena y registradas. Solo administradores.",
    from: "Desde", to: "Hasta", spread: "Repartir el tiempo sin actividad entre las actividades de su fase (por horas Arena)",
    cases: "Casos", case: "Caso", std: "Estándar", arena: "Arena", logged: "Registradas", machine: "Máquina", consultant: "Consultor", real: "Real", wait: "Espera",
    vsStd: "Real / Est.", vsArena: "Real / Arena", events: "Eventos", activity: "Actividad", type: "Tipo de objeto", n: "Act.",
    byType: "Por tipo de objeto (factor real ÷ estimado)", noData: "Aún no hay tiempo medido en este periodo. Se registra al usar la plataforma o correr procesos automáticos.",
    leftover: "Sin actividad", longDays: "Días del consultor sobre el umbral (revisar)", hours: "horas", user: "Usuario", day: "Día",
    save: "Guardar en actividades", subtotal: "Subtotal", expandAll: "Expandir todo", collapseAll: "Contraer todo", phase: "Fase", groupBy: "Agrupar por", byTypeOpt: "Tipo de objeto", byPhaseOpt: "Fase", byPhaseTypeOpt: "Fase y tipo de objeto", saved: "Guardado", progress: "Avance", phaseShare: "+ fase", measuredSince: "Medición desde", recon: "incluye {n} eventos reconstruidos (duración estimada en parte)",
    includeEst: "Incluir tiempo estimado del consultor por acciones", consEst: "Cons. est.", actionsT: "Tiempo estimado del consultor por acciones en la plataforma",
    actionsSub: "Minutos por acción (configurables). No se cuenta una acción si la persona ya tiene tiempo activo medido en ese momento, ni las de cuentas de automatización.",
    action: "Acción", count: "Veces", counted: "Contadas", minutes: "Min. c/u", estH: "Horas est.", saveMin: "Guardar minutos",
    factors: "Factores de automatización Arena (propuesta)", factorsSub: "Real medido ÷ estándar en actividades completadas, por modo de implementación. Un cambio solo se aplica a estimaciones nuevas y solo cuando un administrador lo aprueba.",
    mode: "Modo", current: "Factor actual", done: "Act. completadas", withCons: "Con tiempo de consultor", machineRatio: "Máquina ÷ estándar", measured: "Real ÷ estándar", proposed: "Propuesto",
    approve: "Aprobar", approved: "Aprobado", needCons: "Faltan datos: se necesita tiempo de consultor medido en al menos 3 actividades completadas", confirmApprove: "¿Aplicar el factor {f} al modo {m} (antes {c})? Afecta a las estimaciones Arena nuevas.", history: "Cambios aprobados",
  },
  en: {
    title: "Real time", sub: "Measured machine time (AI, SAP, jobs) and active consultant time, against standard, Arena and logged hours. Admins only.",
    from: "From", to: "To", spread: "Spread time without an activity over the activities of its phase (by Arena hours)",
    cases: "Cases", case: "Case", std: "Standard", arena: "Arena", logged: "Logged", machine: "Machine", consultant: "Consultant", real: "Real", wait: "Wait",
    vsStd: "Real / Std", vsArena: "Real / Arena", events: "Events", activity: "Activity", type: "Object type", n: "Act.",
    byType: "By object type (factor real ÷ estimate)", noData: "No measured time in this period yet. It is recorded when the platform is used or automatic runs execute.",
    leftover: "No activity", longDays: "Consultant days above the threshold (review)", hours: "hours", user: "User", day: "Day",
    save: "Save to activities", subtotal: "Subtotal", expandAll: "Expand all", collapseAll: "Collapse all", phase: "Phase", groupBy: "Group by", byTypeOpt: "Object type", byPhaseOpt: "Phase", byPhaseTypeOpt: "Phase and object type", saved: "Saved", progress: "Progress", phaseShare: "+ phase", measuredSince: "Measured since", recon: "includes {n} reconstructed events (duration partly estimated)",
    includeEst: "Include estimated consultant time from actions", consEst: "Cons. est.", actionsT: "Estimated consultant time from platform actions",
    actionsSub: "Minutes per action (configurable). An action is not counted when the person already has measured active time at that moment, nor for automation accounts.",
    action: "Action", count: "Count", counted: "Counted", minutes: "Min. each", estH: "Est. hours", saveMin: "Save minutes",
    factors: "Arena automation factors (proposal)", factorsSub: "Measured real ÷ standard on completed activities, per implementation mode. A change only applies to new estimates and only when an admin approves it.",
    mode: "Mode", current: "Current factor", done: "Completed act.", withCons: "With consultant time", machineRatio: "Machine ÷ standard", measured: "Real ÷ standard", proposed: "Proposed",
    approve: "Approve", approved: "Approved", needCons: "Not enough data: consultant time must be measured on at least 3 completed activities", confirmApprove: "Apply factor {f} to mode {m} (was {c})? It affects new Arena estimates.", history: "Approved changes",
  },
};
const PHASE_LABEL = {
  es: { design: "Diseño", development: "Desarrollo", test: "Pruebas", other: "Otras" },
  en: { design: "Design", development: "Development", test: "Test", other: "Other" },
};
const TYPE_LABEL = {
  es: { rap_bo: "BO RAP", service: "Servicio OData / API", fiori: "App Fiori", cds: "Vista CDS", message_class: "Clase de mensajes", class: "Clase ABAP", table: "Tabla", ddic: "Dominio / elemento", program: "Programa / reporte", transaction: "Transacción", app_log: "Objeto de log", authorization: "Autorización", job: "Job", configuration: "Configuración", design: "Diseño", test: "Pruebas", other: "Otro" },
  en: { rap_bo: "RAP BO", service: "OData service / API", fiori: "Fiori app", cds: "CDS view", message_class: "Message class", class: "ABAP class", table: "Table", ddic: "Domain / data element", program: "Program / report", transaction: "Transaction", app_log: "Application log", authorization: "Authorization", job: "Job", configuration: "Configuration", design: "Design", test: "Test", other: "Other" },
};

const h = v => (v == null || !isFinite(v)) ? "—" : (v < 0.05 && v > 0 ? "<0.1" : v.toFixed(1));
const pct = v => (v == null || !isFinite(v)) ? "—" : `${Math.round(v * 100)}%`;
const iso = d => d.toISOString().slice(0, 10);

async function fetchAll(build) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999);
    if (error) throw error;
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

export function RealTimeView({ auth }) {
  const { lang } = useT();
  const L = TXT[lang] ?? TXT.es;
  const TL = TYPE_LABEL[lang] ?? TYPE_LABEL.es;
  const PL = PHASE_LABEL[lang] ?? PHASE_LABEL.es;
  const [dateFrom, setDateFrom] = useState(() => iso(new Date(Date.now() - 90 * 864e5)));
  const [dateTo, setDateTo] = useState(() => iso(new Date()));
  const [spread, setSpread] = useState(true);
  const [includeEst, setIncludeEst] = useState(true);
  const [minutesEdit, setMinutesEdit] = useState({});
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(null);
  const [data, setData] = useState({ events: [], actions: [], cases: [], acts: [], entries: [], users: [], cfg: {}, estRaw: {}, changes: [] });
  const [open, setOpen] = useState(null);
  const [openTypes, setOpenTypes] = useState(() => new Set());
  const [groupBy, setGroupBy] = useState("type");   // type | phase | phase_type
  const toggleType = k => setOpenTypes(prev => { const n = new Set(prev); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const [saving, setSaving] = useState(null);
  const [savedAt, setSavedAt] = useState({});

  useEffect(() => {
    if (!auth?.isAdmin) return;
    let cancel = false;
    (async () => {
      setLoading(true); setErr(null);
      try {
        const toEnd = new Date(dateTo + "T23:59:59.999Z").toISOString();
        const events = await fetchAll(() => supabase.from("effort_events")
          .select("case_id, project_id, activity_id, object_name, phase, category, source, kind, user_id, started_at, ended_at, duration_s, reconstructed")
          .gte("started_at", dateFrom + "T00:00:00Z").lte("started_at", toEnd).order("started_at"));
        const { data: actions, error: aErr } = await supabase.rpc("effort_actions", { p_from: dateFrom + "T00:00:00Z", p_to: toEnd });
        if (aErr) throw aErr;
        const caseIds = [...new Set([...events.map(e => e.case_id), ...(actions ?? []).map(a => a.case_id)].filter(Boolean))];
        const userIds = [...new Set([...events.map(e => e.user_id), ...(actions ?? []).map(a => a.user_id)].filter(Boolean))];
        const [cs, acts, entries, users, cfg, factorRows] = await Promise.all([
          caseIds.length ? supabase.from("cases").select("id, case_ref, title, project_id").in("id", caseIds).then(r => r.data ?? []) : [],
          caseIds.length ? fetchAll(() => supabase.from("case_activities").select("id, case_id, task_no, title, phase, est_hours, est_hours_manual, status, progress_pct, impl_mode").in("case_id", caseIds).is("superseded_at", null)) : [],
          caseIds.length ? fetchAll(() => supabase.from("time_entries").select("case_id, activity_id, hours").in("case_id", caseIds)) : [],
          userIds.length ? supabase.from("users").select("id, full_name, email").in("id", userIds).then(r => r.data ?? []) : [],
          supabase.from("system_settings").select("value").eq("key", "effort_tracking").maybeSingle().then(r => r.data?.value ?? {}),
          supabase.from("system_settings").select("key, value").in("key", ["estimation_factors", "estimation_factor_changes"]).then(r => r.data ?? []),
        ]);
        const est = Object.fromEntries(factorRows.map(r => [r.key, r.value]));
        if (!cancel) setData({ events, actions: actions ?? [], cases: cs, acts, entries, users, cfg, estRaw: est.estimation_factors ?? {}, changes: Array.isArray(est.estimation_factor_changes) ? est.estimation_factor_changes : [] });
      } catch (e) { if (!cancel) setErr(e?.message ?? String(e)); }
      if (!cancel) setLoading(false);
    })();
    return () => { cancel = true; };
  }, [auth?.isAdmin, dateFrom, dateTo]);

  const minutes = useMemo(() => ({ ...(data.cfg?.action_minutes ?? {}), ...minutesEdit }), [data.cfg, minutesEdit]);
  const estimated = useMemo(() => estimateActions(data.actions, { minutes, exclude: data.cfg?.exclude_users ?? [], excludeRefs: data.cfg?.exclude_refs ?? [], measured: data.events, sliceS: Number(data.cfg?.slice_s) || 30 }), [data, minutes]);
  const reports = useMemo(() => data.cases.map(c => {
    const ev = data.events.filter(e => e.case_id === c.id);
    const rep = buildCaseReport(ev, data.acts.filter(a => a.case_id === c.id), data.entries.filter(e => e.case_id === c.id),
      { spread, includeEst, estimated: estimated.filter(a => a.case_id === c.id) });
    const first = [ev[0]?.started_at, ...data.actions.filter(a => a.case_id === c.id).map(a => a.at)].filter(Boolean).sort()[0] ?? null;
    return { c, rep, first };
  }).filter(r => r.rep.totals.events || r.rep.totals.actions).sort((a, b) => b.rep.totals.real_h - a.rep.totals.real_h), [data, spread, includeEst, estimated]);
  const actionSummary = useMemo(() => {
    const m = new Map();
    data.actions.forEach(a => { const x = m.get(a.action) ?? { action: a.action, n: 0, counted: 0 }; x.n++; m.set(a.action, x); });
    estimated.forEach(a => { m.get(a.action).counted++; });
    return [...m.values()].sort((a, b) => b.n - a.n);
  }, [data.actions, estimated]);

  async function saveMinutes() {
    setSaving("min");
    try {
      const value = { ...(data.cfg ?? {}), action_minutes: minutes };
      const { error } = await supabase.from("system_settings").update({ value, updated_at: new Date().toISOString() }).eq("key", "effort_tracking");
      if (error) throw error;
      setData(d => ({ ...d, cfg: value })); setMinutesEdit({});
    } catch (e) { setErr(e?.message ?? String(e)); }
    setSaving(null);
  }

  const types = useMemo(() => typeSummary(reports.map(r => r.rep)), [reports]);
  const curFactors = useMemo(() => estimationFactors({ estimation_factors: data.estRaw }).automation, [data.estRaw]);
  const proposals = useMemo(() => factorProposals(reports.map(r => r.rep), curFactors), [reports, curFactors]);
  const flagged = useMemo(() => longDays(data.events, Number(data.cfg?.daily_flag_h) || 10), [data]);
  const userName = id => { const u = data.users.find(x => x.id === id); return u?.full_name || u?.email || id?.slice(0, 8); };

  async function saveCase(r) {
    setSaving(r.c.id);
    try {
      const rows = r.rep.rows.filter(x => x.real_h > 0).map(x => ({
        activity_id: x.id, case_id: r.c.id, real_h: +x.real_h.toFixed(3), machine_h: +(x.machine_s / 3600).toFixed(3),
        consultant_h: +(x.consultant_s / 3600).toFixed(3), spread_h: +(x.spread_s / 3600).toFixed(3), object_type: x.type,
        computed_at: new Date().toISOString(), computed_by: auth.user?.id ?? null,
      }));
      if (rows.length) {
        const { error } = await supabase.from("activity_real_time").upsert(rows, { onConflict: "activity_id" });
        if (error) throw error;
      }
      setSavedAt(s => ({ ...s, [r.c.id]: new Date() }));
    } catch (e) { setErr(e?.message ?? String(e)); }
    setSaving(null);
  }

  async function approveFactor(p) {
    const msg = L.confirmApprove.replace("{f}", p.proposed).replace("{m}", IMPL_MODE_LABEL[lang]?.[p.mode] ?? p.mode).replace("{c}", p.current ?? "—");
    if (!window.confirm(msg)) return;
    setSaving("f:" + p.mode);
    try {
      const next = { ...(data.estRaw ?? {}), automation: { ...(data.estRaw?.automation ?? {}), [p.mode]: p.proposed } };
      const change = { mode: p.mode, from: p.current, to: p.proposed, at: new Date().toISOString(), by: auth.user?.id ?? null,
        evidence: { completed: p.n, with_consultant: p.withCons, std_h: +p.stdCons.toFixed(2), real_h: +p.realCons.toFixed(2), period: [dateFrom, dateTo] } };
      const changes = [...(data.changes ?? []), change].slice(-100);
      for (const [key, value] of [["estimation_factors", next], ["estimation_factor_changes", changes]]) {
        const { data: ex } = await supabase.from("system_settings").select("id").eq("key", key).maybeSingle();
        const { error } = ex ? await supabase.from("system_settings").update({ value, updated_at: new Date().toISOString() }).eq("key", key)
          : await supabase.from("system_settings").insert({ key, value });
        if (error) throw error;
      }
      setData(d => ({ ...d, estRaw: next, changes }));
    } catch (e) { setErr(e?.message ?? String(e)); }
    setSaving(null);
  }

  // Groups of activities by object type (in task order), with subtotals; progress weighted by standard hours.
  function groupRows(rows, keyOf = a => a.type) {
    const m = new Map();
    rows.forEach(a => {
      const key = keyOf(a);
      const g = m.get(key) ?? { key, rows: [], std: 0, arena: 0, logged: 0, machine_s: 0, consultant_s: 0, spread_s: 0, real_h: 0, prog: 0 };
      g.rows.push(a); g.std += a.std; g.arena += a.arena; g.logged += a.logged; g.machine_s += a.machine_s;
      g.consultant_s += a.consultant_s; g.spread_s += a.spread_s; g.real_h += a.real_h;
      g.prog += a.std * (a.status === "completed" ? 100 : Number(a.progress) || 0);
      m.set(key, g);
    });
    return [...m.values()].map(g => ({ ...g, progress: g.std ? g.prog / g.std : 0 }));
  }
  const PHASE_ORDER = { design: 0, development: 1, test: 2, other: 3 };
  // Top-level groups of a case for the chosen grouping (phase groups in phase order).
  function topGroups(rows) {
    if (groupBy === "type") return groupRows(rows, a => a.type);
    return groupRows(rows, a => a.phase).sort((x, y) => (PHASE_ORDER[x.key] ?? 9) - (PHASE_ORDER[y.key] ?? 9));
  }
  function groupKeys(r) {
    return topGroups(r.rep.rows).flatMap(g => [r.c.id + "|" + g.key, ...(groupBy === "phase_type" ? groupRows(g.rows, a => a.type).map(t => r.c.id + "|" + g.key + "|" + t.key) : [])]);
  }
  function setTypesOpen(r, on) {
    setOpenTypes(prev => { const n = new Set(prev); groupKeys(r).forEach(k => on ? n.add(k) : n.delete(k)); return n; });
  }

  if (!auth?.isAdmin) return null;
  const th = "text-right px-2 py-2 text-[11px] font-semibold text-gray-500 uppercase whitespace-nowrap";
  const td = "text-right px-2 py-2 tabular-nums whitespace-nowrap";
  const ratio = (real, est) => est > 0 && real > 0 ? real / est : null;
  const PAD = ["pl-3", "pl-8", "pl-14"];
  const groupRow = (g, k, label, isOpen, level) => (
    <tr key={k} className={(level ? "bg-gray-50/30" : "bg-gray-50/50") + " cursor-pointer hover:bg-gray-100/60 font-medium"} onClick={() => toggleType(k)}>
      <td className={"pr-3 py-1.5 " + PAD[level]}><span className="inline-flex items-center gap-1">{isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}{label} <span className="text-gray-400 font-normal">({g.rows.length})</span></span></td>
      <td className="px-3 py-1.5 text-gray-400 font-normal">{L.subtotal}</td>
      <td className={td}>{g.std > 0 ? `${Math.round(g.progress)}%` : "—"}</td>
      <td className={td}>{h(g.std)}</td><td className={td}>{h(g.arena)}</td><td className={td}>{h(g.logged)}</td>
      <td className={td}>{h(g.machine_s / 3600)}</td><td className={td}>{h(g.consultant_s / 3600)}</td>{spread && <td className={td}>{h(g.spread_s / 3600)}</td>}
      <td className={td + " font-semibold text-blue-700"}>{h(g.real_h)}</td><td className={td}>{pct(ratio(g.real_h, g.std))}</td><td className={td}>{pct(ratio(g.real_h, g.arena))}</td>
    </tr>);
  const actRow = (a, level) => (
    <tr key={a.id} className={a.real_h > 0 ? "" : "text-gray-400"}>
      <td className={"pr-3 py-1.5 " + PAD[level]}>{a.task_no}. {a.title}</td><td className="px-3 py-1.5">{groupBy === "type" ? (PL[a.phase] ?? a.phase) : (TL[a.type] ?? a.type)}</td>
      <td className={td}>{a.status === "completed" ? "100%" : a.progress != null ? `${a.progress}%` : "—"}</td>
      <td className={td}>{h(a.std)}</td><td className={td}>{h(a.arena)}</td><td className={td}>{h(a.logged)}</td>
      <td className={td}>{h(a.machine_s / 3600)}</td><td className={td}>{h(a.consultant_s / 3600)}</td>{spread && <td className={td}>{h(a.spread_s / 3600)}</td>}
      <td className={td + " font-semibold text-blue-700"}>{h(a.real_h)}</td><td className={td}>{pct(ratio(a.real_h, a.std))}</td><td className={td}>{pct(ratio(a.real_h, a.arena))}</td>
    </tr>);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-gray-900 flex items-center gap-2"><Timer size={20} /> {L.title}</h1>
        <p className="text-sm text-gray-500 mt-1">{L.sub}</p>
      </div>

      <div className="flex flex-wrap items-end gap-3 bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
        <label className="text-xs text-gray-500">{L.from}<input type="date" className="block mt-1 border rounded-lg px-2 py-1 text-sm" value={dateFrom} onChange={e => setDateFrom(e.target.value)} /></label>
        <label className="text-xs text-gray-500">{L.to}<input type="date" className="block mt-1 border rounded-lg px-2 py-1 text-sm" value={dateTo} onChange={e => setDateTo(e.target.value)} /></label>
        <label className="flex items-center gap-2 text-sm text-gray-600 ml-2"><input type="checkbox" checked={spread} onChange={e => setSpread(e.target.checked)} />{L.spread}</label>
        <label className="text-xs text-gray-500">{L.groupBy}<select className="block mt-1 border rounded-lg px-2 py-1 text-sm" value={groupBy} onChange={e => setGroupBy(e.target.value)}>
          <option value="type">{L.byTypeOpt}</option><option value="phase">{L.byPhaseOpt}</option><option value="phase_type">{L.byPhaseTypeOpt}</option></select></label>
        <label className="flex items-center gap-2 text-sm text-gray-600 ml-2"><input type="checkbox" checked={includeEst} onChange={e => setIncludeEst(e.target.checked)} />{L.includeEst}</label>
      </div>

      {err && <div className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-xl p-3">{err}</div>}
      {loading ? <div className="flex justify-center py-10"><Spinner /></div> : !reports.length ? (
        <div className="text-sm text-gray-500 bg-white rounded-2xl border border-gray-100 p-6 text-center">{L.noData}</div>
      ) : (
        <>
          <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="bg-gray-50 border-b border-gray-100">
                <th className="text-left px-3 py-2 text-[11px] font-semibold text-gray-500 uppercase">{L.case}</th>
                <th className={th}>{L.std}</th><th className={th}>{L.arena}</th><th className={th}>{L.logged}</th>
                <th className={th}><Cpu size={11} className="inline mr-1" />{L.machine}</th><th className={th}><User size={11} className="inline mr-1" />{L.consultant}</th><th className={th}>{L.consEst}</th>
                <th className={th}>{L.real}</th><th className={th}>{L.vsStd}</th><th className={th}>{L.vsArena}</th><th className={th}>{L.wait}</th><th className={th}>{L.events}</th>
              </tr></thead>
              <tbody className="divide-y divide-gray-50">
                {reports.map(r => {
                  const T = r.rep.totals; const isOpen = open === r.c.id;
                  return [
                    <tr key={r.c.id} className="hover:bg-gray-50 cursor-pointer" onClick={() => setOpen(isOpen ? null : r.c.id)}>
                      <td className="px-3 py-2"><span className="inline-flex items-center gap-1">{isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}<b>{r.c.case_ref}</b> <span className="text-gray-600">{r.c.title}</span></span>
                        {r.first && <span className="block text-[11px] text-gray-400 ml-5">{L.measuredSince} {new Date(r.first).toLocaleDateString()}</span>}
                        {T.reconstructed > 0 && <span className="block text-[11px] text-amber-600 ml-5">{L.recon.replace("{n}", T.reconstructed)}</span>}</td>
                      <td className={td}>{h(T.std)}</td><td className={td}>{h(T.arena)}</td><td className={td}>{h(T.logged)}</td>
                      <td className={td}>{h(T.machine_h)}</td><td className={td}>{h(T.consultant_h)}</td><td className={td + " text-gray-500"}>{h(T.consultant_est_h)}</td><td className={td + " font-semibold text-blue-700"}>{h(T.real_h)}</td>
                      <td className={td}>{pct(ratio(T.real_h, T.std))}</td><td className={td}>{pct(ratio(T.real_h, T.arena))}</td><td className={td + " text-gray-400"}>{h(T.wait_h)}</td><td className={td + " text-gray-400"}>{T.events}</td>
                    </tr>,
                    isOpen && <tr key={r.c.id + "-d"}><td colSpan={12} className="px-3 py-3">
                      <div className="flex justify-end gap-2 mb-2">
                        <button className="text-xs px-3 py-1.5 rounded-lg border border-gray-200 text-gray-600" onClick={() => setTypesOpen(r, true)}>{L.expandAll}</button>
                        <button className="text-xs px-3 py-1.5 rounded-lg border border-gray-200 text-gray-600" onClick={() => setTypesOpen(r, false)}>{L.collapseAll}</button>
                        <button className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-lg bg-blue-600 text-white disabled:opacity-50" disabled={saving === r.c.id} onClick={() => saveCase(r)}>
                          <Save size={12} />{savedAt[r.c.id] ? `${L.saved} ${savedAt[r.c.id].toLocaleTimeString()}` : L.save}</button>
                      </div>
                      <table className="w-full text-xs rounded-xl overflow-hidden border border-gray-100">
                        <thead><tr className="border-b border-gray-100">
                          <th className="text-left px-3 py-2 text-[11px] font-semibold text-gray-500 uppercase">{L.activity}</th>
                          <th className="text-left px-3 py-2 text-[11px] font-semibold text-gray-500 uppercase">{groupBy === "type" ? L.phase : L.type}</th>
                          <th className={th}>{L.progress}</th><th className={th}>{L.std}</th><th className={th}>{L.arena}</th><th className={th}>{L.logged}</th>
                          <th className={th}>{L.machine}</th><th className={th}>{L.consultant}</th>{spread && <th className={th}>{L.phaseShare}</th>}<th className={th}>{L.real}</th><th className={th}>{L.vsStd}</th><th className={th}>{L.vsArena}</th>
                        </tr></thead>
                        <tbody className="divide-y divide-gray-50">
                          {topGroups(r.rep.rows).flatMap(g => {
                            const k = r.c.id + "|" + g.key; const gOpen = openTypes.has(k);
                            const label = groupBy === "type" ? (TL[g.key] ?? g.key) : (PL[g.key] ?? g.key);
                            const inner = !gOpen ? [] : groupBy === "phase_type"
                              ? groupRows(g.rows, a => a.type).flatMap(t => {
                                  const tk = k + "|" + t.key; const tOpen = openTypes.has(tk);
                                  return [groupRow(t, tk, TL[t.key] ?? t.key, tOpen, 1), ...(tOpen ? t.rows.map(a => actRow(a, 2)) : [])];
                                })
                              : g.rows.map(a => actRow(a, 1));
                            return [groupRow(g, k, label, gOpen, 0), ...inner];
                          })}
                          {Object.entries(r.rep.leftover_h).filter(([, v]) => v > 0).map(([ph, v]) => (
                            <tr key={ph} className="text-gray-500 italic"><td className="px-3 py-1.5" colSpan={spread ? 9 : 8}>{L.leftover} ({PL[ph] ?? ph})</td><td className={td}>{h(v)}</td><td colSpan={2} /></tr>))}
                        </tbody>
                      </table>
                    </td></tr>,
                  ];
                })}
              </tbody>
            </table>
          </div>

          <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-x-auto">
            <div className="px-4 pt-3 text-sm font-semibold text-gray-700">{L.byType}</div>
            <table className="w-full text-sm mt-2">
              <thead><tr className="bg-gray-50 border-b border-gray-100">
                <th className="text-left px-3 py-2 text-[11px] font-semibold text-gray-500 uppercase">{L.type}</th><th className={th}>{L.n}</th>
                <th className={th}>{L.std}</th><th className={th}>{L.arena}</th><th className={th}>{L.real}</th><th className={th}>{L.vsStd}</th><th className={th}>{L.vsArena}</th>
              </tr></thead>
              <tbody className="divide-y divide-gray-50">
                {types.map(x => {
                  const k = "T|" + x.type; const tOpen = openTypes.has(k);
                  const items = reports.flatMap(r => r.rep.rows.filter(a => a.type === x.type && a.real_h > 0).map(a => ({ ...a, ref: r.c.case_ref })));
                  return [
                    <tr key={x.type} className="cursor-pointer hover:bg-gray-50" onClick={() => toggleType(k)}>
                      <td className="px-3 py-2"><span className="inline-flex items-center gap-1">{tOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}{TL[x.type] ?? x.type}</span></td><td className={td}>{x.n}</td><td className={td}>{h(x.std)}</td><td className={td}>{h(x.arena)}</td>
                      <td className={td + " font-semibold text-blue-700"}>{h(x.real_h)}</td><td className={td}>{pct(x.factor_std)}</td><td className={td}>{pct(x.factor_arena)}</td></tr>,
                    ...(tOpen ? items.map(a => (
                      <tr key={k + a.id} className="text-xs text-gray-600">
                        <td className="px-3 py-1.5 pl-9">{a.ref} · {a.task_no}. {a.title}</td><td className={td} />
                        <td className={td}>{h(a.std)}</td><td className={td}>{h(a.arena)}</td><td className={td + " text-blue-700"}>{h(a.real_h)}</td>
                        <td className={td}>{pct(ratio(a.real_h, a.std))}</td><td className={td}>{pct(ratio(a.real_h, a.arena))}</td></tr>)) : []),
                  ];
                })}
              </tbody>
            </table>
          </div>

          <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-x-auto">
            <div className="px-4 pt-3 flex items-center justify-between"><span className="text-sm font-semibold text-gray-700">{L.actionsT}</span>
              {Object.keys(minutesEdit).length > 0 && <button className="text-xs px-3 py-1 rounded-lg bg-blue-600 text-white disabled:opacity-50" disabled={saving === "min"} onClick={saveMinutes}>{L.saveMin}</button>}</div>
            <p className="px-4 text-xs text-gray-500 mt-1">{L.actionsSub}</p>
            <table className="w-full text-sm mt-2">
              <thead><tr className="bg-gray-50 border-b border-gray-100">
                <th className="text-left px-3 py-2 text-[11px] font-semibold text-gray-500 uppercase">{L.action}</th><th className={th}>{L.count}</th><th className={th}>{L.counted}</th><th className={th}>{L.minutes}</th><th className={th}>{L.estH}</th>
              </tr></thead>
              <tbody className="divide-y divide-gray-50">
                {actionSummary.map(x => (
                  <tr key={x.action}><td className="px-3 py-1.5 font-mono text-xs">{x.action}</td><td className={td}>{x.n}</td><td className={td}>{x.counted}</td>
                    <td className={td}><input type="number" min="0" step="1" className="w-16 border rounded px-1 py-0.5 text-right text-sm" value={minutes[x.action] ?? 0}
                      onChange={e => setMinutesEdit(m => ({ ...m, [x.action]: Math.max(0, Number(e.target.value) || 0) }))} /></td>
                    <td className={td}>{h(x.counted * (Number(minutes[x.action]) || 0) / 60)}</td></tr>))}
              </tbody>
            </table>
          </div>

          <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-x-auto">
            <div className="px-4 pt-3 text-sm font-semibold text-gray-700">{L.factors}</div>
            <p className="px-4 text-xs text-gray-500 mt-1">{L.factorsSub}</p>
            <table className="w-full text-sm mt-2">
              <thead><tr className="bg-gray-50 border-b border-gray-100">
                <th className="text-left px-3 py-2 text-[11px] font-semibold text-gray-500 uppercase">{L.mode}</th><th className={th}>{L.current}</th><th className={th}>{L.done}</th><th className={th}>{L.withCons}</th>
                <th className={th}>{L.machineRatio}</th><th className={th}>{L.measured}</th><th className={th}>{L.proposed}</th><th className={th} />
              </tr></thead>
              <tbody className="divide-y divide-gray-50">
                {proposals.map(p => (
                  <tr key={p.mode}>
                    <td className="px-3 py-2">{IMPL_MODE_LABEL[lang]?.[p.mode] ?? p.mode}</td><td className={td}>{p.current ?? "—"}</td><td className={td}>{p.n}</td><td className={td}>{p.withCons}</td>
                    <td className={td}>{p.machine_ratio != null ? p.machine_ratio.toFixed(2) : "—"}</td><td className={td}>{p.measured != null ? p.measured.toFixed(2) : "—"}</td>
                    <td className={td + " font-semibold text-blue-700"}>{p.proposed ?? "—"}</td>
                    <td className="px-3 py-2 text-right">{p.ok
                      ? (p.proposed === p.current ? <span className="text-xs text-green-600 inline-flex items-center gap-1"><Check size={12} />{L.approved}</span>
                        : <button className="text-xs px-3 py-1 rounded-lg bg-blue-600 text-white disabled:opacity-50" disabled={saving === "f:" + p.mode} onClick={() => approveFactor(p)}>{L.approve}</button>)
                      : <span className="text-[11px] text-amber-600">{L.needCons}</span>}</td>
                  </tr>))}
              </tbody>
            </table>
            {data.changes?.length > 0 && (
              <div className="px-4 py-3 text-xs text-gray-500"><div className="font-semibold flex items-center gap-1"><History size={12} />{L.history}</div>
                <ul className="mt-1 space-y-0.5">{[...data.changes].reverse().slice(0, 10).map((c, i) => <li key={i}>{new Date(c.at).toLocaleString()} · {IMPL_MODE_LABEL[lang]?.[c.mode] ?? c.mode}: {c.from ?? "—"} → {c.to} · {userName(c.by)}</li>)}</ul></div>)}
          </div>

          {flagged.length > 0 && (
            <div className="bg-amber-50 rounded-2xl border border-amber-100 p-4 text-sm">
              <div className="font-semibold text-amber-800 flex items-center gap-1"><AlertTriangle size={14} />{L.longDays} ({data.cfg?.daily_flag_h ?? 10} {L.hours})</div>
              <ul className="mt-2 space-y-1 text-amber-900">{flagged.map(f => <li key={f.user_id + f.day}>{f.day} · {userName(f.user_id)} · {h(f.hours)} h</li>)}</ul>
            </div>
          )}
        </>
      )}
    </div>
  );
}
