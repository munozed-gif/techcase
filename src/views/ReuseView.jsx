// Reuse between cases (admin only, read only): for a case's spec, which objects were already built or are planned
// by related cases, and how many standard hours that would save. Nothing here changes proposals, factors or hours.
import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Recycle } from "lucide-react";
import { supabase } from "../lib/supabase.js";
import { useT } from "../i18n/index.jsx";
import { Spinner } from "../components/ProfileComponents.jsx";
import { readObjects } from "../lib/specHours.js";
import { DEFAULT_REUSE, relatedCases, reuseAnalysis, caseRef } from "../lib/reuseAnalysis.js";

const TXT = {
  es: {
    title: "Reutilización entre casos", sub: "Análisis de solo lectura: qué objetos de la spec de un caso ya construyó o tiene planeados otro caso relacionado, y cuántas horas estándar se ahorrarían. No cambia propuestas, factores ni horas.",
    case: "Caso", related: "Casos relacionados", reasons: "Motivo", shared: "Objetos en común", built: "Construidos en SAP",
    r_same_project: "mismo proyecto", r_mentioned: "lo menciona la descripción", r_mentions_target: "menciona a este caso", r_shared_objects: "objetos en común",
    notRelated: "no relacionado", fullDev: "Desarrollo sin reutilizar", specDev: "Según la spec", reuseDev: "Con reutilización",
    inSpec: "Ya descontado en la spec", sure: "Ahorro seguro", cond: "Ahorro condicionado", pctSpec: "% sobre la spec", pctFull: "% sobre desarrollo completo",
    condNote: "El ahorro condicionado (objetos planeados en otro caso aún no construidos) solo aplica al caso que se implemente después; si ambos casos lo cuentan, se cuenta dos veces.",
    object: "Objeto", kind: "Tipo", action: "Acción spec", std: "Est. spec", reuse: "Est. reutilizando", saving: "Ahorro", evidence: "Evidencia", n: "Obj.",
    L_built: "Ya construido por otro caso", L_planned: "Planeado en otro caso (condicionado)", L_pattern: "Patrón ya construido (misma familia y tipo)", L_in_spec: "La spec ya lo marca como modificar / reutilizar", L_none: "Nuevo sin reutilización",
    noSpec: "Este caso no tiene una spec con tabla de objetos.", hours: "h", total: "Total", params: "Parámetros: patrón −{p} %, modificar = {m} % del estándar, relación con ≥ {s} objetos en común.",
  },
  en: {
    title: "Reuse between cases", sub: "Read-only analysis: which objects of a case's spec another related case already built or plans, and how many standard hours that would save. It changes no proposals, factors or hours.",
    case: "Case", related: "Related cases", reasons: "Reason", shared: "Shared objects", built: "Built in SAP",
    r_same_project: "same project", r_mentioned: "mentioned in the description", r_mentions_target: "mentions this case", r_shared_objects: "shared objects",
    notRelated: "not related", fullDev: "Development without reuse", specDev: "Per spec", reuseDev: "With reuse",
    inSpec: "Already discounted in the spec", sure: "Sure saving", cond: "Conditional saving", pctSpec: "% of the spec", pctFull: "% of full development",
    condNote: "The conditional saving (objects planned in another case and not built yet) only applies to the case implemented second; if both cases count it, it is counted twice.",
    object: "Object", kind: "Type", action: "Spec action", std: "Spec est.", reuse: "Est. with reuse", saving: "Saving", evidence: "Evidence", n: "Obj.",
    L_built: "Already built by another case", L_planned: "Planned in another case (conditional)", L_pattern: "Pattern already built (same family and type)", L_in_spec: "The spec already marks it modify / reuse", L_none: "New, no reuse",
    noSpec: "This case has no spec with an objects table.", hours: "h", total: "Total", params: "Parameters: pattern −{p} %, modify = {m} % of standard, related with ≥ {s} shared objects.",
  },
};
const LEVELS = ["built", "pattern", "planned", "in_spec", "none"];
const LEVEL_COLOR = { built: "#15803d", pattern: "#0e7490", planned: "#b45309", in_spec: "#6b7280", none: "#9ca3af" };
const h = v => (v == null || !isFinite(v)) ? "—" : (Math.round(v * 10) / 10).toString();
const pct = v => (v == null || !isFinite(v)) ? "—" : `${Math.round(v * 100)}%`;
const INFO_MODES = new Set(["spec_a", "spec_b", "a", "b"]); // informational specs: never used to estimate

export function ReuseView() {
  const { lang } = useT();
  const L = TXT[lang] ?? TXT.es;
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(null);
  const [cases, setCases] = useState([]);
  const [settings, setSettings] = useState({});
  const [sel, setSel] = useState(() => localStorage.getItem("reuse_case") || "");
  const [openLv, setOpenLv] = useState(() => new Set(["built", "pattern", "planned"]));

  useEffect(() => {
    (async () => {
      try {
        const [{ data: sp, error: e1 }, { data: st }, { data: tk }] = await Promise.all([
          supabase.from("case_specifications").select("case_id, mode, content, created_at").order("created_at"),
          supabase.from("system_settings").select("key, value").in("key", ["spec_hours", "estimation_factors", "reuse_analysis"]),
          supabase.from("sap_action_tickets").select("case_id, object_name").not("object_name", "is", null).limit(10000),
        ]);
        if (e1) throw e1;
        const spec = {};
        (sp ?? []).forEach(s => { if (!INFO_MODES.has(String(s.mode ?? "").toLowerCase()) && s.content) spec[s.case_id] = s.content; });
        const built = {};
        (tk ?? []).forEach(t => (built[t.case_id] ??= new Set()).add(String(t.object_name).toUpperCase()));
        const ids = [...new Set([...Object.keys(spec), ...Object.keys(built)])];
        const { data: cs, error: e2 } = ids.length
          ? await supabase.from("cases").select("id, title, project_id, description, status, area_sap").in("id", ids)
          : { data: [] };
        if (e2) throw e2;
        const list = (cs ?? []).map(c => ({ ...c, specObjects: spec[c.id] ? readObjects(spec[c.id]).objects ?? [] : [], built: built[c.id] ?? new Set() }))
          .sort((a, b) => caseRef(a).localeCompare(caseRef(b), undefined, { numeric: true }));
        setCases(list);
        setSettings(Object.fromEntries((st ?? []).map(r => [r.key, r.value])));
        if (!list.find(c => c.id === sel)) setSel(list.find(c => c.specObjects.length && c.status !== "completed")?.id ?? list[0]?.id ?? "");
      } catch (e) { setErr(e.message); }
      setLoading(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cfg = useMemo(() => ({ ...DEFAULT_REUSE, ...(settings.reuse_analysis ?? {}) }), [settings]);
  const target = cases.find(c => c.id === sel);
  const rel = useMemo(() => target ? relatedCases(target, cases.filter(c => !target.project_id || c.project_id === target.project_id || c.specObjects.length), cfg) : [], [target, cases, cfg]);
  const an = useMemo(() => target?.specObjects.length ? reuseAnalysis(target, rel, settings, cfg) : null, [target, rel, settings, cfg]);
  const modifyPct = settings.spec_hours?.modify_pct ?? 50;

  if (loading) return <div style={{ padding: 40, textAlign: "center" }}><Spinner /></div>;
  const th = { textAlign: "left", padding: "6px 8px", fontSize: 12, color: "#6b7280", borderBottom: "1px solid #e5e7eb", whiteSpace: "nowrap" };
  const td = { padding: "6px 8px", fontSize: 13, borderBottom: "1px solid #f3f4f6", verticalAlign: "top" };
  const num = { ...td, textAlign: "right", whiteSpace: "nowrap" };
  const card = { background: "#fff", border: "1px solid #e5e7eb", borderRadius: 10, padding: 16, marginBottom: 16 };
  const toggle = lv => setOpenLv(s => { const n = new Set(s); n.has(lv) ? n.delete(lv) : n.add(lv); return n; });

  return (
    <div style={{ padding: 24, maxWidth: 1300, margin: "0 auto" }}>
      <h2 style={{ display: "flex", alignItems: "center", gap: 8, margin: 0 }}><Recycle size={22} /> {L.title}</h2>
      <p style={{ color: "#6b7280", fontSize: 13, marginTop: 4 }}>{L.sub}</p>
      {err && <div style={{ color: "#b91c1c", marginBottom: 12 }}>{err}</div>}

      <div style={{ ...card, display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <label style={{ fontSize: 13, fontWeight: 600 }}>{L.case}</label>
        <select data-testid="reuse-case" value={sel} onChange={e => { setSel(e.target.value); localStorage.setItem("reuse_case", e.target.value); }}
          style={{ padding: "6px 8px", borderRadius: 6, border: "1px solid #d1d5db", minWidth: 380 }}>
          {cases.filter(c => c.specObjects.length).map(c => <option key={c.id} value={c.id}>{c.title} ({c.specObjects.length})</option>)}
        </select>
        <span style={{ fontSize: 12, color: "#6b7280" }}>{L.params.replace("{p}", cfg.pattern_saving_pct).replace("{m}", modifyPct).replace("{s}", cfg.min_shared_for_relation)}</span>
      </div>

      {target && <div style={card}>
        <h3 style={{ marginTop: 0, fontSize: 15 }}>{L.related}</h3>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead><tr><th style={th}>{L.case}</th><th style={th}>{L.reasons}</th><th style={{ ...th, textAlign: "right" }}>{L.shared}</th><th style={{ ...th, textAlign: "right" }}>{L.built}</th></tr></thead>
          <tbody>{rel.filter(c => c.related || c.shared.length).map(c => (
            <tr key={c.id} style={{ opacity: c.related ? 1 : 0.55 }}>
              <td style={td}>{c.title}</td>
              <td style={td}>{c.related ? c.reasons.map(r => L["r_" + r] ?? r).join(", ") : L.notRelated}</td>
              <td style={num} title={c.shared.join(", ")}>{c.shared.length}</td>
              <td style={num}>{c.built.size}</td>
            </tr>))}</tbody>
        </table>
      </div>}

      {target && !an && <div style={card}>{L.noSpec}</div>}
      {an && <>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12, marginBottom: 16 }}>
          {[[L.fullDev, h(an.totals.fullDev) + " " + L.hours], [L.specDev, h(an.totals.specDev) + " " + L.hours], [L.reuseDev, h(an.totals.reuseDev) + " " + L.hours],
            [L.sure, h(an.totals.sureSaving) + " " + L.hours, LEVEL_COLOR.built], [L.cond, h(an.totals.conditionalSaving) + " " + L.hours, LEVEL_COLOR.planned],
            [L.pctSpec, pct(an.totals.pctVsSpec)], [L.pctFull, pct(an.totals.pctVsFull)]].map(([k, v, c]) => (
            <div key={k} style={{ ...card, marginBottom: 0, padding: 12 }}>
              <div style={{ fontSize: 12, color: "#6b7280" }}>{k}</div>
              <div style={{ fontSize: 20, fontWeight: 700, color: c ?? "#111827" }}>{v}</div>
            </div>))}
        </div>
        <p style={{ fontSize: 12, color: "#92400e", marginTop: -4 }}>{L.condNote} {L.inSpec}: {h(an.totals.inSpecSaving)} {L.hours}.</p>

        <div style={card}>
          <table style={{ width: "100%", borderCollapse: "collapse" }} data-testid="reuse-objects">
            <thead><tr><th style={th}>{L.object}</th><th style={th}>{L.kind}</th><th style={th}>{L.action}</th><th style={{ ...th, textAlign: "right" }}>{L.std}</th><th style={{ ...th, textAlign: "right" }}>{L.reuse}</th><th style={{ ...th, textAlign: "right" }}>{L.saving}</th><th style={th}>{L.evidence}</th></tr></thead>
            <tbody>{LEVELS.filter(lv => an.byLevel[lv]).map(lv => {
              const g = an.byLevel[lv], isOpen = openLv.has(lv);
              return [
                <tr key={lv} onClick={() => toggle(lv)} style={{ cursor: "pointer", background: "#f9fafb" }}>
                  <td style={{ ...td, fontWeight: 600, color: LEVEL_COLOR[lv] }} colSpan={3}>
                    {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />} {L["L_" + lv]} <span style={{ color: "#6b7280", fontWeight: 400 }}>({g.n} {L.n})</span>
                  </td>
                  <td style={{ ...num, fontWeight: 600 }}>{h(g.specStd)}</td>
                  <td style={{ ...num, fontWeight: 600 }}>{h(g.specStd - g.saving)}</td>
                  <td style={{ ...num, fontWeight: 600, color: g.saving ? LEVEL_COLOR[lv] : undefined }}>{h(g.saving)}</td>
                  <td style={td} />
                </tr>,
                ...(isOpen ? an.rows.filter(r => r.level === lv).map((r, i) => (
                  <tr key={lv + i}>
                    <td style={{ ...td, paddingLeft: 28, fontFamily: "monospace", fontSize: 12 }} title={r.description}>{r.name}</td>
                    <td style={td}>{r.kind}{r.complexity ? ` · ${r.complexity}` : ""}</td>
                    <td style={td}>{r.action}</td>
                    <td style={num}>{h(r.specStd)}</td>
                    <td style={num}>{h(r.reuseStd)}</td>
                    <td style={num}>{r.saving ? h(r.saving) : "—"}</td>
                    <td style={{ ...td, fontSize: 12, color: "#4b5563" }}>{r.evidence.join(", ")}</td>
                  </tr>)) : []),
              ];
            })}
              <tr><td style={{ ...td, fontWeight: 700 }} colSpan={3}>{L.total}</td><td style={{ ...num, fontWeight: 700 }}>{h(an.totals.specDev)}</td><td style={{ ...num, fontWeight: 700 }}>{h(an.totals.reuseDev)}</td><td style={{ ...num, fontWeight: 700 }}>{h(an.totals.newSaving)}</td><td style={td} /></tr>
            </tbody>
          </table>
        </div>
      </>}
    </div>
  );
}
