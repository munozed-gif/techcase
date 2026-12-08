// Who runs the functional / user tests of this case: the project team (billable) or the customer (not billable: the
// test activities carry no hours, only their result, and the SLA clock pauses in that stage). Defaults to the project.
import { useEffect, useState } from "react";
import { FlaskConical, Loader2 } from "lucide-react";
import { supabase } from "../lib/supabase.js";

export function TestExecutionControl({ caseData, canEdit, lang, onChanged }) {
  const es = lang === "es";
  const L = (en, sp) => (es ? sp : en);
  const [own, setOwn] = useState(caseData.test_execution ?? {});
  const [proj, setProj] = useState({});
  const [busy, setBusy] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => {
    let off = false;
    supabase.from("cases").select("test_execution").eq("id", caseData.id).maybeSingle().then(({ data }) => { if (!off) setOwn(data?.test_execution ?? {}); });
    if (caseData.project_id) supabase.from("projects").select("test_execution").eq("id", caseData.project_id).maybeSingle()
      .then(({ data }) => { if (!off) setProj(data?.test_execution ?? {}); });
    return () => { off = true; };
  }, [caseData.id, caseData.project_id]);
  const eff = ph => own?.[ph] || proj?.[ph] || "team";
  async function set(ph, v) {
    setBusy(ph); setErr(null);
    const value = v === "inherit" ? null : v;
    const { error } = await supabase.rpc("case_set_test_execution", { p_case: caseData.id, p_phase: ph, p_executor: value });
    setBusy(null);
    if (error) { setErr(error.message); return; }
    setOwn(o => { const n = { ...(o ?? {}) }; if (value) n[ph] = value; else delete n[ph]; return n; });
    onChanged?.();
  }
  const label = v => (v === "customer" ? L("Customer (not billable)", "Cliente (no facturable)") : L("Project team (billable)", "Equipo del proyecto (facturable)"));
  const row = (ph, title) => (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="w-36 text-gray-600 dark:text-gray-300">{title}</span>
      {canEdit ? (
        <select value={own?.[ph] ?? "inherit"} onChange={e => set(ph, e.target.value)} disabled={!!busy}
          className="rounded-lg border border-gray-200 dark:border-white/15 bg-white dark:bg-gray-900 px-2 py-1 text-xs">
          <option value="inherit">{L("As the project", "Como el proyecto")}: {label(proj?.[ph] || "team")}</option>
          <option value="customer">{label("customer")}</option>
          <option value="team">{label("team")}</option>
        </select>
      ) : <span className="font-semibold text-gray-800 dark:text-white">{label(eff(ph))}</span>}
      {busy === ph && <Loader2 size={12} className="animate-spin text-gray-400" />}
    </div>
  );
  const anyCustomer = eff("functional_test") === "customer" || eff("user_test") === "customer";
  return (
    <div className="rounded-xl border border-gray-200 dark:border-white/10 bg-white dark:bg-gray-800 p-3 space-y-2">
      <p className="text-xs font-semibold text-gray-800 dark:text-white flex items-center gap-1.5"><FlaskConical size={13} className="text-sky-600" />{L("Who runs the tests", "Quién ejecuta las pruebas")}</p>
      {row("functional_test", L("Functional tests", "Pruebas funcionales"))}
      {row("user_test", L("User tests (UAT)", "Pruebas de usuario (UAT)"))}
      {anyCustomer && <p className="text-[11px] text-gray-500">{L("Tests run by the customer: their scenarios carry no hours (not in the estimate, progress or costs) and only record their result; the SLA clock pauses in that stage. The UAT support of the estimate stays as the developer's accompaniment.",
        "Pruebas que ejecuta el cliente: sus escenarios no llevan horas (no cuentan en la estimación, el avance ni los costos) y solo registran su resultado; el reloj SLA se pausa en esa etapa. El soporte UAT de la estimación queda como acompañamiento del desarrollador.")}</p>}
      {err && <p className="text-xs text-red-500">{err}</p>}
    </div>
  );
}
export default TestExecutionControl;

/** Project default (Project → Lifecycle): who runs the functional / user tests of its cases. */
export function ProjectTestExecution({ project, lang }) {
  const es = lang === "es";
  const L = (en, sp) => (es ? sp : en);
  const [val, setVal] = useState(project.test_execution ?? {});
  const [busy, setBusy] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => {
    supabase.from("projects").select("test_execution").eq("id", project.id).maybeSingle().then(({ data }) => setVal(data?.test_execution ?? {}));
  }, [project.id]);
  async function set(ph, v) {
    setBusy(ph); setErr(null);
    const { error } = await supabase.rpc("project_set_test_execution", { p_project: project.id, p_phase: ph, p_executor: v });
    setBusy(null);
    if (error) { setErr(error.message); return; }
    setVal(o => ({ ...(o ?? {}), [ph]: v }));
  }
  const sel = (ph, title) => (
    <label className="flex flex-wrap items-center gap-2 text-sm">
      <span className="w-44 text-gray-700">{title}</span>
      <select value={val?.[ph] || "team"} onChange={e => set(ph, e.target.value)} disabled={!!busy} className="rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-sm">
        <option value="team">{L("Project team (billable)", "Equipo del proyecto (facturable)")}</option>
        <option value="customer">{L("Customer (not billable)", "Cliente (no facturable)")}</option>
      </select>
      {busy === ph && <Loader2 size={13} className="animate-spin text-gray-400" />}
    </label>
  );
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4 space-y-2">
      <p className="text-sm font-semibold text-gray-800 flex items-center gap-1.5"><FlaskConical size={14} className="text-sky-600" />{L("Who runs the tests (default for the cases)", "Quién ejecuta las pruebas (por defecto en los casos)")}</p>
      {sel("functional_test", L("Functional tests", "Pruebas funcionales"))}
      {sel("user_test", L("User tests (UAT)", "Pruebas de usuario (UAT)"))}
      <p className="text-xs text-gray-500">{L("Each case can change it. When the customer runs a test stage, its scenarios carry no hours (only their result) and the SLA clock pauses in that stage.",
        "Cada caso puede cambiarlo. Cuando el cliente ejecuta una etapa de pruebas, sus escenarios no llevan horas (solo su resultado) y el reloj SLA se pausa en esa etapa.")}</p>
      {err && <p className="text-xs text-red-500">{err}</p>}
    </div>
  );
}
