// Real time (admin only): standard vs Arena vs logged vs measured real time (machine + consultant), per case,
// activity and object type. Data: effort_events (recorded by the platform, the session runner and jobs).
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ChevronDown, ChevronRight, Cpu, Save, Timer, User } from "lucide-react";
import { supabase } from "../lib/supabase.js";
import { useT } from "../i18n/index.jsx";
import { Spinner } from "../components/ProfileComponents.jsx";
import { buildCaseReport, typeSummary, longDays } from "../lib/effortReport.js";

const TXT = {
  es: {
    title: "Tiempo real", sub: "Tiempo medido de máquina (IA, SAP, jobs) y del consultor activo, frente a las horas estándar, Arena y registradas. Solo administradores.",
    from: "Desde", to: "Hasta", spread: "Repartir el tiempo sin actividad entre las actividades de su fase (por horas Arena)",
    cases: "Casos", case: "Caso", std: "Estándar", arena: "Arena", logged: "Registradas", machine: "Máquina", consultant: "Consultor", real: "Real", wait: "Espera",
    vsStd: "Real / Est.", vsArena: "Real / Arena", events: "Eventos", activity: "Actividad", type: "Tipo de objeto", n: "Act.",
    byType: "Por tipo de objeto (factor real ÷ estimado)", noData: "Aún no hay tiempo medido en este periodo. Se registra al usar la plataforma o correr procesos automáticos.",
    leftover: "Sin actividad", longDays: "Días del consultor sobre el umbral (revisar)", hours: "horas", user: "Usuario", day: "Día",
    save: "Guardar en actividades", saved: "Guardado", progress: "Avance", phaseShare: "+ fase", measuredSince: "Medición desde",
  },
  en: {
    title: "Real time", sub: "Measured machine time (AI, SAP, jobs) and active consultant time, against standard, Arena and logged hours. Admins only.",
    from: "From", to: "To", spread: "Spread time without an activity over the activities of its phase (by Arena hours)",
    cases: "Cases", case: "Case", std: "Standard", arena: "Arena", logged: "Logged", machine: "Machine", consultant: "Consultant", real: "Real", wait: "Wait",
    vsStd: "Real / Std", vsArena: "Real / Arena", events: "Events", activity: "Activity", type: "Object type", n: "Act.",
    byType: "By object type (factor real ÷ estimate)", noData: "No measured time in this period yet. It is recorded when the platform is used or automatic runs execute.",
    leftover: "No activity", longDays: "Consultant days above the threshold (review)", hours: "hours", user: "User", day: "Day",
    save: "Save to activities", saved: "Saved", progress: "Progress", phaseShare: "+ phase", measuredSince: "Measured since",
  },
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
  const [dateFrom, setDateFrom] = useState(() => iso(new Date(Date.now() - 90 * 864e5)));
  const [dateTo, setDateTo] = useState(() => iso(new Date()));
  const [spread, setSpread] = useState(true);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(null);
  const [data, setData] = useState({ events: [], cases: [], acts: [], entries: [], users: [], cfg: {} });
  const [open, setOpen] = useState(null);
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
        const caseIds = [...new Set(events.map(e => e.case_id).filter(Boolean))];
        const userIds = [...new Set(events.map(e => e.user_id).filter(Boolean))];
        const [cs, acts, entries, users, cfg] = await Promise.all([
          caseIds.length ? supabase.from("cases").select("id, case_ref, title, project_id").in("id", caseIds).then(r => r.data ?? []) : [],
          caseIds.length ? fetchAll(() => supabase.from("case_activities").select("id, case_id, task_no, title, phase, est_hours, est_hours_manual, status, progress_pct").in("case_id", caseIds).is("superseded_at", null)) : [],
          caseIds.length ? fetchAll(() => supabase.from("time_entries").select("case_id, activity_id, hours").in("case_id", caseIds)) : [],
          userIds.length ? supabase.from("users").select("id, full_name, email").in("id", userIds).then(r => r.data ?? []) : [],
          supabase.from("system_settings").select("value").eq("key", "effort_tracking").maybeSingle().then(r => r.data?.value ?? {}),
        ]);
        if (!cancel) setData({ events, cases: cs, acts, entries, users, cfg });
      } catch (e) { if (!cancel) setErr(e?.message ?? String(e)); }
      if (!cancel) setLoading(false);
    })();
    return () => { cancel = true; };
  }, [auth?.isAdmin, dateFrom, dateTo]);

  const reports = useMemo(() => data.cases.map(c => {
    const ev = data.events.filter(e => e.case_id === c.id);
    const rep = buildCaseReport(ev, data.acts.filter(a => a.case_id === c.id), data.entries.filter(e => e.case_id === c.id), { spread });
    const first = ev[0]?.started_at ?? null;
    return { c, rep, first };
  }).sort((a, b) => b.rep.totals.real_h - a.rep.totals.real_h), [data, spread]);

  const types = useMemo(() => typeSummary(reports.map(r => r.rep)), [reports]);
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

  if (!auth?.isAdmin) return null;
  const th = "text-right px-2 py-2 text-[11px] font-semibold text-gray-500 uppercase whitespace-nowrap";
  const td = "text-right px-2 py-2 tabular-nums whitespace-nowrap";
  const ratio = (real, est) => est > 0 && real > 0 ? real / est : null;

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
                <th className={th}><Cpu size={11} className="inline mr-1" />{L.machine}</th><th className={th}><User size={11} className="inline mr-1" />{L.consultant}</th>
                <th className={th}>{L.real}</th><th className={th}>{L.vsStd}</th><th className={th}>{L.vsArena}</th><th className={th}>{L.wait}</th><th className={th}>{L.events}</th>
              </tr></thead>
              <tbody className="divide-y divide-gray-50">
                {reports.map(r => {
                  const T = r.rep.totals; const isOpen = open === r.c.id;
                  return [
                    <tr key={r.c.id} className="hover:bg-gray-50 cursor-pointer" onClick={() => setOpen(isOpen ? null : r.c.id)}>
                      <td className="px-3 py-2"><span className="inline-flex items-center gap-1">{isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}<b>{r.c.case_ref}</b> <span className="text-gray-600">{r.c.title}</span></span>
                        {r.first && <span className="block text-[11px] text-gray-400 ml-5">{L.measuredSince} {new Date(r.first).toLocaleDateString()}</span>}</td>
                      <td className={td}>{h(T.std)}</td><td className={td}>{h(T.arena)}</td><td className={td}>{h(T.logged)}</td>
                      <td className={td}>{h(T.machine_h)}</td><td className={td}>{h(T.consultant_h)}</td><td className={td + " font-semibold text-blue-700"}>{h(T.real_h)}</td>
                      <td className={td}>{pct(ratio(T.real_h, T.std))}</td><td className={td}>{pct(ratio(T.real_h, T.arena))}</td><td className={td + " text-gray-400"}>{h(T.wait_h)}</td><td className={td + " text-gray-400"}>{T.events}</td>
                    </tr>,
                    isOpen && <tr key={r.c.id + "-d"}><td colSpan={11} className="px-3 py-3">
                      <div className="flex justify-end mb-2">
                        <button className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-lg bg-blue-600 text-white disabled:opacity-50" disabled={saving === r.c.id} onClick={() => saveCase(r)}>
                          <Save size={12} />{savedAt[r.c.id] ? `${L.saved} ${savedAt[r.c.id].toLocaleTimeString()}` : L.save}</button>
                      </div>
                      <table className="w-full text-xs rounded-xl overflow-hidden border border-gray-100">
                        <thead><tr className="border-b border-gray-100">
                          <th className="text-left px-3 py-2 text-[11px] font-semibold text-gray-500 uppercase">{L.activity}</th>
                          <th className="text-left px-3 py-2 text-[11px] font-semibold text-gray-500 uppercase">{L.type}</th>
                          <th className={th}>{L.progress}</th><th className={th}>{L.std}</th><th className={th}>{L.arena}</th><th className={th}>{L.logged}</th>
                          <th className={th}>{L.machine}</th><th className={th}>{L.consultant}</th>{spread && <th className={th}>{L.phaseShare}</th>}<th className={th}>{L.real}</th><th className={th}>{L.vsStd}</th><th className={th}>{L.vsArena}</th>
                        </tr></thead>
                        <tbody className="divide-y divide-gray-50">
                          {r.rep.rows.map(a => (
                            <tr key={a.id} className={a.real_h > 0 ? "" : "text-gray-400"}>
                              <td className="px-3 py-1.5">{a.task_no}. {a.title}</td><td className="px-3 py-1.5">{TL[a.type] ?? a.type}</td>
                              <td className={td}>{a.status === "completed" ? "100%" : a.progress != null ? `${a.progress}%` : "—"}</td>
                              <td className={td}>{h(a.std)}</td><td className={td}>{h(a.arena)}</td><td className={td}>{h(a.logged)}</td>
                              <td className={td}>{h(a.machine_s / 3600)}</td><td className={td}>{h(a.consultant_s / 3600)}</td>{spread && <td className={td}>{h(a.spread_s / 3600)}</td>}
                              <td className={td + " font-semibold text-blue-700"}>{h(a.real_h)}</td><td className={td}>{pct(ratio(a.real_h, a.std))}</td><td className={td}>{pct(ratio(a.real_h, a.arena))}</td>
                            </tr>))}
                          {Object.entries(r.rep.leftover_h).filter(([, v]) => v > 0).map(([ph, v]) => (
                            <tr key={ph} className="text-gray-500 italic"><td className="px-3 py-1.5" colSpan={spread ? 9 : 8}>{L.leftover} ({ph})</td><td className={td}>{h(v)}</td><td colSpan={2} /></tr>))}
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
                {types.map(x => (
                  <tr key={x.type}><td className="px-3 py-2">{TL[x.type] ?? x.type}</td><td className={td}>{x.n}</td><td className={td}>{h(x.std)}</td><td className={td}>{h(x.arena)}</td>
                    <td className={td + " font-semibold text-blue-700"}>{h(x.real_h)}</td><td className={td}>{pct(x.factor_std)}</td><td className={td}>{pct(x.factor_arena)}</td></tr>))}
              </tbody>
            </table>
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
