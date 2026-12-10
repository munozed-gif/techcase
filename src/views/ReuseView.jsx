// Reuse between cases (admin only, read only): for a case's spec, which objects were already built or are planned
// by related cases, and how many standard hours that would save. Nothing here changes proposals, factors or hours.
import { useEffect, useMemo, useState } from "react";
import { Check, ChevronDown, ChevronRight, Recycle } from "lucide-react";
import { supabase } from "../lib/supabase.js";
import { useT } from "../i18n/index.jsx";
import { Spinner } from "../components/ProfileComponents.jsx";
import { readObjects } from "../lib/specHours.js";
import { DEFAULT_REUSE, relatedCases, reuseAnalysis, caseRef, approvalPayload, specHash } from "../lib/reuseAnalysis.js";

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
    apTitle: "Aplicar en propuestas", apSub: "Al aprobar, las propuestas de este caso muestran una línea «Reutilización» que descuenta estas horas estándar (y su equivalente en horas Arena, con la proporción Arena / estándar del caso). No cambia las actividades del caso ni los factores.",
    apCond: "Incluir el ahorro condicionado: este caso se implementa después de {refs}", apHours: "Horas estándar a descontar", approve: "Aprobar para propuestas", reapprove: "Reemplazar la aprobación",
    apActive: "Aprobado el {d}: {h} h estándar ({s} seguras + {c} condicionadas)", apOutdated: "La spec cambió después de la aprobación: las propuestas no la aplican hasta que se vuelva a aprobar.",
    revoke: "Revocar", confirmAp: "¿Aprobar {h} h estándar de reutilización para las propuestas de {c}?", confirmRev: "¿Revocar la reutilización aprobada de {c}? Las propuestas dejarán de aplicarla.",
    conflict: "{o} ya tiene aprobado el ahorro condicionado contando que se implementa después de este caso. Revoca esa aprobación o aprueba aquí solo el ahorro seguro.", nothing: "No hay ahorro que aprobar.",
    noSpec: "Este caso no tiene una spec con tabla de objetos.", noRelated: "No se encontraron casos relacionados.", hours: "h", total: "Total", params: "Parámetros: patrón −{p} %, modificar = {m} % del estándar, relación con ≥ {s} objetos en común.",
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
    apTitle: "Apply in proposals", apSub: "Once approved, this case's proposals show a “Reuse” line that deducts these standard hours (and the Arena equivalent, with the case's Arena / standard ratio). It does not change the case's activities or the factors.",
    apCond: "Include the conditional saving: this case is implemented after {refs}", apHours: "Standard hours to deduct", approve: "Approve for proposals", reapprove: "Replace the approval",
    apActive: "Approved on {d}: {h} standard h ({s} sure + {c} conditional)", apOutdated: "The spec changed after the approval: proposals do not apply it until it is approved again.",
    revoke: "Revoke", confirmAp: "Approve {h} standard hours of reuse for the proposals of {c}?", confirmRev: "Revoke the approved reuse of {c}? Proposals will stop applying it.",
    conflict: "{o} already has the conditional saving approved, counting on being implemented after this case. Revoke that approval or approve only the sure saving here.", nothing: "There is no saving to approve.",
    noSpec: "This case has no spec with an objects table.", noRelated: "No related cases found.", hours: "h", total: "Total", params: "Parameters: pattern −{p} %, modify = {m} % of standard, related with ≥ {s} shared objects.",
  },
};
const LEVELS = ["built", "pattern", "planned", "in_spec", "none"];
const LEVEL_CLS = { built: "text-green-700", pattern: "text-cyan-700", planned: "text-amber-700", in_spec: "text-gray-500", none: "text-gray-400" };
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
  const [approvals, setApprovals] = useState([]);
  const [withCond, setWithCond] = useState(false);
  const [busy, setBusy] = useState(false);
  const loadApprovals = async () => {
    const { data, error } = await supabase.from("case_reuse_approvals").select("*").is("revoked_at", null);
    if (error) setErr(error.message); else setApprovals(data ?? []);
  };
  const [openLv, setOpenLv] = useState(() => new Set(["built", "pattern", "planned"]));

  useEffect(() => {
    (async () => {
      try {
        const [{ data: sp, error: e1 }, { data: st }, { data: tk, error: e3 }] = await Promise.all([
          supabase.from("case_specifications").select("case_id, mode, content, created_at").order("created_at"),
          supabase.from("system_settings").select("key, value").in("key", ["spec_hours", "estimation_factors", "reuse_analysis"]),
          supabase.rpc("case_built_objects"),
        ]);
        if (e1) throw e1;
        if (e3) throw e3;
        const spec = {};
        (sp ?? []).forEach(s => { if (!INFO_MODES.has(String(s.mode ?? "").toLowerCase()) && s.content) spec[s.case_id] = s.content; });
        const built = {};
        (tk ?? []).forEach(t => (built[t.case_id] ??= new Set()).add(String(t.object_name).toUpperCase()));
        const ids = [...new Set([...Object.keys(spec), ...Object.keys(built)])];
        const { data: cs, error: e2 } = ids.length
          ? await supabase.from("cases").select("id, title, project_id, description, status, area_sap").in("id", ids)
          : { data: [] };
        if (e2) throw e2;
        const list = (cs ?? []).map(c => ({ ...c, specContent: spec[c.id] ?? "", specObjects: spec[c.id] ? readObjects(spec[c.id]).objects ?? [] : [], built: built[c.id] ?? new Set() }))
          .sort((a, b) => caseRef(a).localeCompare(caseRef(b), undefined, { numeric: true }));
        setCases(list);
        await loadApprovals();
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
  const active = approvals.find(a => a.case_id === target?.id);
  const payload = useMemo(() => an ? approvalPayload(target, an, rel, withCond) : null, [an, target, rel, withCond]);
  const condRefs = an ? [...new Set(an.rows.filter(r => r.level === "planned" && r.saving > 0).flatMap(r => r.evidence))].join(", ") : "";
  const refOf = id => caseRef(cases.find(c => c.id === id) ?? { id });
  const conflictWith = payload?.include_conditional
    ? approvals.find(a => a.case_id !== target.id && a.include_conditional && (a.after_case_ids ?? []).includes(target.id) && payload.after_case_ids.includes(a.case_id))
    : null;
  useEffect(() => { setWithCond(!!active?.include_conditional); }, [active?.id, target?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function approve() {
    if (!payload || !(payload.std_saving > 0) || conflictWith) return;
    if (!window.confirm(L.confirmAp.replace("{h}", h(payload.std_saving)).replace("{c}", caseRef(target)))) return;
    setBusy(true); setErr(null);
    try {
      const { data: u } = await supabase.auth.getUser();
      if (active) {
        const { error } = await supabase.from("case_reuse_approvals").update({ revoked_at: new Date().toISOString(), revoked_by: u?.user?.id }).eq("id", active.id);
        if (error) throw error;
      }
      const { error } = await supabase.from("case_reuse_approvals").insert({ ...payload, approved_by: u?.user?.id });
      if (error) throw error;
      await loadApprovals();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  }
  async function revoke() {
    if (!active || !window.confirm(L.confirmRev.replace("{c}", caseRef(target)))) return;
    setBusy(true); setErr(null);
    const { data: u } = await supabase.auth.getUser();
    const { error } = await supabase.from("case_reuse_approvals").update({ revoked_at: new Date().toISOString(), revoked_by: u?.user?.id }).eq("id", active.id);
    if (error) setErr(error.message); else await loadApprovals();
    setBusy(false);
  }

  if (loading) return <div className="flex justify-center py-10"><Spinner /></div>;
  const card = "bg-white rounded-2xl border border-gray-100 shadow-sm p-4";
  const th = "text-left px-3 py-2 text-[11px] font-semibold text-gray-500 uppercase whitespace-nowrap";
  const thr = th.replace("text-left", "text-right");
  const td = "px-3 py-1.5 align-top";
  const num = "px-3 py-1.5 text-right whitespace-nowrap tabular-nums";
  const toggle = lv => setOpenLv(s => { const n = new Set(s); n.has(lv) ? n.delete(lv) : n.add(lv); return n; });
  const disabled = busy || !!conflictWith || !(payload?.std_saving > 0);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-gray-900 flex items-center gap-2"><Recycle size={20} /> {L.title}</h1>
        <p className="text-sm text-gray-500 mt-1">{L.sub}</p>
      </div>
      {err && <div className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-xl p-3">{err}</div>}

      <div className={card + " flex flex-wrap items-center gap-3"}>
        <label className="text-sm font-semibold text-gray-700">{L.case}</label>
        <select data-testid="reuse-case" value={sel} onChange={e => { setSel(e.target.value); localStorage.setItem("reuse_case", e.target.value); }}
          className="border border-gray-200 rounded-lg px-2 py-1.5 text-sm bg-white text-gray-900 w-full sm:w-auto sm:min-w-[380px] max-w-full">
          {cases.filter(c => c.specObjects.length).map(c => <option key={c.id} value={c.id}>{c.title} ({c.specObjects.length})</option>)}
        </select>
        <span className="text-xs text-gray-500">{L.params.replace("{p}", cfg.pattern_saving_pct).replace("{m}", modifyPct).replace("{s}", cfg.min_shared_for_relation)}</span>
      </div>

      {target && <div className={card + " overflow-x-auto"}>
        <div className="text-sm font-semibold text-gray-700 mb-2">{L.related}</div>
        {rel.some(c => c.related || c.shared.length) ? (
          <table className="w-full text-sm">
            <thead><tr className="bg-gray-50 border-b border-gray-100"><th className={th}>{L.case}</th><th className={th}>{L.reasons}</th><th className={thr}>{L.shared}</th><th className={thr}>{L.built}</th></tr></thead>
            <tbody className="divide-y divide-gray-50">{rel.filter(c => c.related || c.shared.length).map(c => (
              <tr key={c.id} className={c.related ? "text-gray-900" : "text-gray-400"}>
                <td className={td}>{c.title}</td>
                <td className={td + " text-gray-600"}>{c.related ? c.reasons.map(r => L["r_" + r] ?? r).join(", ") : L.notRelated}</td>
                <td className={num} title={c.shared.join(", ")}>{c.shared.length}</td>
                <td className={num}>{c.built.size}</td>
              </tr>))}</tbody>
          </table>) : <p className="text-sm text-gray-500">{L.noRelated}</p>}
      </div>}

      {target && !an && <div className={card + " text-sm text-gray-500"}>{L.noSpec}</div>}
      {an && <>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-3">
          {[[L.fullDev, h(an.totals.fullDev) + " " + L.hours], [L.specDev, h(an.totals.specDev) + " " + L.hours], [L.reuseDev, h(an.totals.reuseDev) + " " + L.hours],
            [L.sure, h(an.totals.sureSaving) + " " + L.hours, LEVEL_CLS.built], [L.cond, h(an.totals.conditionalSaving) + " " + L.hours, LEVEL_CLS.planned],
            [L.pctSpec, pct(an.totals.pctVsSpec)], [L.pctFull, pct(an.totals.pctVsFull)]].map(([k, v, c]) => (
            <div key={k} className="bg-white rounded-2xl border border-gray-100 shadow-sm p-3">
              <div className="text-xs text-gray-500">{k}</div>
              <div className={"text-xl font-bold " + (c ?? "text-gray-900")}>{v}</div>
            </div>))}
        </div>
        <p className="text-xs text-amber-700">{L.condNote} {L.inSpec}: {h(an.totals.inSpecSaving)} {L.hours}.</p>

        <div className={card + (active ? " !border-emerald-300" : "")} data-testid="reuse-approval">
          <div className="text-sm font-semibold text-gray-700">{L.apTitle}</div>
          <p className="text-xs text-gray-500 mt-1 mb-3">{L.apSub}</p>
          {active && <div className="text-sm mb-3 flex flex-wrap items-center gap-3">
            <span className="text-emerald-700 inline-flex items-center gap-1"><Check size={14} />
              {L.apActive.replace("{d}", new Date(active.approved_at).toLocaleDateString(lang)).replace("{h}", h(Number(active.std_saving))).replace("{s}", h(Number(active.sure_saving))).replace("{c}", h(active.include_conditional ? Number(active.conditional_saving) : 0))}</span>
            {active.spec_hash !== specHash(target.specContent) && <span className="text-amber-700">{L.apOutdated}</span>}
            <button onClick={revoke} disabled={busy} className="text-xs px-3 py-1 rounded-lg border border-red-200 text-red-600 disabled:opacity-50">{L.revoke}</button>
          </div>}
          {an.totals.conditionalSaving > 0 && <label className="text-sm text-gray-700 flex items-center gap-2 mb-2">
            <input type="checkbox" checked={withCond} onChange={e => setWithCond(e.target.checked)} /> {L.apCond.replace("{refs}", condRefs)}
          </label>}
          {conflictWith && <div className="text-xs text-red-600 mb-2">{L.conflict.replace("{o}", refOf(conflictWith.case_id))}</div>}
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm text-gray-700">{L.apHours}: <b className="text-gray-900">{h(payload?.std_saving)} {L.hours}</b> ({pct(an.totals.specDev ? payload?.std_saving / an.totals.specDev : 0)} {L.pctSpec.replace("% ", "")})</span>
            <button data-testid="reuse-approve" onClick={approve} disabled={disabled}
              className="text-sm px-4 py-1.5 rounded-lg bg-blue-600 text-white disabled:opacity-40 disabled:cursor-not-allowed">
              {active ? L.reapprove : L.approve}</button>
            {!(payload?.std_saving > 0) && <span className="text-xs text-gray-500">{L.nothing}</span>}
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-x-auto">
          <table className="w-full text-sm" data-testid="reuse-objects">
            <thead><tr className="bg-gray-50 border-b border-gray-100"><th className={th}>{L.object}</th><th className={th}>{L.kind}</th><th className={th}>{L.action}</th><th className={thr}>{L.std}</th><th className={thr}>{L.reuse}</th><th className={thr}>{L.saving}</th><th className={th}>{L.evidence}</th></tr></thead>
            <tbody className="divide-y divide-gray-50">{LEVELS.filter(lv => an.byLevel[lv]).map(lv => {
              const g = an.byLevel[lv], isOpen = openLv.has(lv);
              return [
                <tr key={lv} onClick={() => toggle(lv)} className="bg-gray-100 cursor-pointer hover:bg-gray-100 font-medium">
                  <td className={td + " " + LEVEL_CLS[lv]} colSpan={3}>
                    <span className="inline-flex items-center gap-1">{isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />} {L["L_" + lv]} <span className="text-gray-500 font-normal">({g.n} {L.n})</span></span>
                  </td>
                  <td className={num + " text-gray-900"}>{h(g.specStd)}</td>
                  <td className={num + " text-gray-900"}>{h(g.specStd - g.saving)}</td>
                  <td className={num + " " + (g.saving ? LEVEL_CLS[lv] : "text-gray-900")}>{h(g.saving)}</td>
                  <td className={td} />
                </tr>,
                ...(isOpen ? an.rows.filter(r => r.level === lv).map((r, i) => (
                  <tr key={lv + i} className="text-gray-900">
                    <td className={td + " pl-9 font-mono text-xs"} title={r.description}>{r.name}</td>
                    <td className={td + " text-gray-600 whitespace-nowrap"}>{r.kind}{r.complexity ? ` · ${r.complexity}` : ""}</td>
                    <td className={td + " text-gray-600"}>{r.action}</td>
                    <td className={num}>{h(r.specStd)}</td>
                    <td className={num}>{h(r.reuseStd)}</td>
                    <td className={num + (r.saving ? " " + LEVEL_CLS[lv] : " text-gray-400")}>{r.saving ? h(r.saving) : "—"}</td>
                    <td className={td + " text-xs text-gray-600"}>{r.evidence.join(", ")}</td>
                  </tr>)) : []),
              ];
            })}
              <tr className="border-t border-gray-200 font-bold text-gray-900"><td className={td} colSpan={3}>{L.total}</td><td className={num}>{h(an.totals.specDev)}</td><td className={num}>{h(an.totals.reuseDev)}</td><td className={num}>{h(an.totals.newSaving)}</td><td className={td} /></tr>
            </tbody>
          </table>
        </div>
      </>}
    </div>
  );
}
