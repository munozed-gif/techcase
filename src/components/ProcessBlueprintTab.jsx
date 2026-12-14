// Tab "Proceso": functional process blueprint of the case as swimlanes (lanes × stages), with the
// requirements, objects, activities and test scenarios of each stage and their live progress.
// Internal team only (gated in CaseDetail).
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, ChevronDown, ArrowDown, ArrowUp, CheckCircle2, Circle, Edit3, Eye, FileDown, Plus, Printer, RefreshCw, Sparkles, Trash2, Workflow, X, XCircle, MinusCircle, PauseCircle } from "lucide-react";
import { buildMarkdownHtmlDoc } from "../lib/markdownDoc.js";
import { openDocument } from "../lib/openDoc.js";
import { useSystemSettings } from "../hooks/useSystemSettings.jsx";
import { callClaude } from "../lib/utils.js";
import {
  storedProcess, loadProcessInputs, generateProcessBlueprint, saveProcessBlueprint, processCoverage,
  stageProgress, isObjDone, isActDone, DEFAULT_LANES,
  saveScenarioResult, planScenariosByStage, requirementStatus, stageTests, generateProcessDocument, RESULT_KEYS, RESULT_LABEL,
} from "../lib/processBlueprint.js";

const RESULT_TONE = {
  ok: "bg-emerald-600 text-white", fail: "bg-red-600 text-white", blocked: "bg-amber-500 text-white", na: "bg-gray-400 text-white",
};
const ResultIcon = ({ r }) => r === "ok" ? <CheckCircle2 size={13} className="text-emerald-500 shrink-0" />
  : r === "fail" ? <XCircle size={13} className="text-red-500 shrink-0" />
  : r === "blocked" ? <PauseCircle size={13} className="text-amber-500 shrink-0" />
  : r === "na" ? <MinusCircle size={13} className="text-gray-400 shrink-0" /> : <Circle size={13} className="text-gray-300 shrink-0" />;

function TestRow({ row, es, onSave, busy }) {
  const RL = RESULT_LABEL(es);
  const [comment, setComment] = useState(row.comment ?? "");
  const [open, setOpen] = useState(false);
  useEffect(() => { setComment(row.comment ?? ""); }, [row.comment]);
  return (
    <li className="rounded-lg border border-gray-100 dark:border-white/10 p-2">
      <div className="flex items-start gap-1.5 text-xs cursor-pointer" onClick={() => setOpen(o => !o)}>
        <ResultIcon r={row.result} />
        <span className="font-mono font-semibold shrink-0">{row.id}</span>
        <span className="text-gray-700 dark:text-gray-200 flex-1">{row.title}</span>
        {row.result && <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${RESULT_TONE[row.result]}`}>{RL[row.result]}</span>}
      </div>
      {open && (
        <div className="mt-2 pl-5 space-y-1.5 text-[11px] text-gray-600 dark:text-gray-300">
          {row.data && <div><b>{es ? "Datos" : "Data"}:</b> {row.data}</div>}
          {(row.steps ?? []).length > 0 && <ol className="list-decimal pl-4">{row.steps.map((st, i) => <li key={i}>{st}</li>)}</ol>}
          <div><b>{es ? "Resultado esperado" : "Expected"}:</b> {row.expected}</div>
          {row.dataStatus && <div className="text-amber-700 dark:text-amber-300"><b>{es ? "Estado de los datos" : "Data status"}:</b> {row.dataStatus}</div>}
          {row.at && <div className="text-gray-400">{row.name} · {new Date(row.at).toLocaleString()}</div>}
          {row.source === "spec" ? (
            <div className="space-y-1.5 pt-1">
              <textarea rows={2} value={comment} onChange={e => setComment(e.target.value)} placeholder={es ? "Observaciones (documentos usados, incidencias…)" : "Observations (documents used, issues…)"}
                className="w-full rounded-md border border-gray-200 dark:border-white/10 bg-white dark:bg-gray-800 px-2 py-1 text-xs" />
              <div className="flex flex-wrap gap-1">
                {RESULT_KEYS.map(k => (
                  <button key={k} disabled={busy} onClick={() => onSave(row.id, k, comment)}
                    className={`px-2 py-1 rounded-md text-[11px] font-medium border ${row.result === k ? RESULT_TONE[k] + " border-transparent" : "border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-white/5"}`}>{RL[k]}</button>
                ))}
                {row.result && <button disabled={busy} onClick={() => onSave(row.id, null, "")} className="px-2 py-1 rounded-md text-[11px] text-gray-500 hover:underline">{es ? "Quitar resultado" : "Clear result"}</button>}
              </div>
            </div>
          ) : <div className="italic text-gray-400">{es ? "Escenario del plan de pruebas: el resultado se registra en el informe de pruebas." : "Test plan scenario: the result is recorded on the test report."}</div>}
        </div>
      )}
    </li>
  );
}

const LANE_TONE = [
  "bg-sky-50 dark:bg-sky-900/20 border-sky-200 dark:border-sky-800",
  "bg-blue-50 dark:bg-blue-900/20 border-blue-200 dark:border-blue-800",
  "bg-violet-50 dark:bg-violet-900/20 border-violet-200 dark:border-violet-800",
  "bg-amber-50 dark:bg-amber-900/20 border-amber-200 dark:border-amber-800",
  "bg-emerald-50 dark:bg-emerald-900/20 border-emerald-200 dark:border-emerald-800",
];
const LANE_TINT = ["rgba(14,165,233,0.14)", "rgba(59,130,246,0.14)", "rgba(139,92,246,0.14)", "rgba(245,158,11,0.14)", "rgba(16,185,129,0.14)"];
const isCustom = n => /^(Z|Y|\/Z|\/Y)/i.test(String(n ?? ""));
const list = s => String(s ?? "").split(/[,;\n]/).map(x => x.trim()).filter(Boolean);

function Bar({ pct }) {
  if (pct == null) return <div className="h-1.5 rounded bg-gray-100 dark:bg-white/10" />;
  return (
    <div className="h-1.5 rounded bg-gray-100 dark:bg-white/10 overflow-hidden">
      <div className={`h-full ${pct === 100 ? "bg-emerald-500" : "bg-blue-500"}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

function Chip({ children, tone = "gray", title }) {
  const c = {
    gray: "bg-gray-100 text-gray-700 dark:bg-white/10 dark:text-gray-200",
    green: "bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300",
    blue: "bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300",
    amber: "bg-amber-50 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300",
  }[tone];
  return <span title={title} className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium ${c}`}>{children}</span>;
}

const SECTION_TONE = {
  done: { box: "border-emerald-300 bg-emerald-50 dark:border-emerald-700 dark:bg-emerald-900/20", text: "text-emerald-700 dark:text-emerald-300", line: "border-emerald-200 dark:border-emerald-800" },
  pending: { box: "border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-900/20", text: "text-amber-800 dark:text-amber-300", line: "border-amber-200 dark:border-amber-800" },
  fail: { box: "border-red-300 bg-red-50 dark:border-red-700 dark:bg-red-900/20", text: "text-red-700 dark:text-red-300", line: "border-red-200 dark:border-red-800" },
  none: { box: "border-gray-200 dark:border-white/10 bg-gray-50/60 dark:bg-white/[0.03]", text: "text-gray-500 dark:text-gray-400", line: "border-gray-200 dark:border-white/10" },
};
// tone: done (green) · pending (amber) · fail (red) · none (grey). Every card starts folded; one that becomes complete folds itself.
function Section({ title, children, count, tone = "none", summary }) {
  const [open, setOpen] = useState(false);
  useEffect(() => { if (tone === "done") setOpen(false); }, [tone]);
  const t = SECTION_TONE[tone] ?? SECTION_TONE.none;
  const Icon = tone === "done" ? CheckCircle2 : tone === "fail" ? XCircle : tone === "pending" ? AlertTriangle : null;
  return (
    <div className={`rounded-xl border p-3 ${t.box}`}>
      <button type="button" onClick={() => setOpen(o => !o)}
        className={`w-full flex items-center gap-1.5 text-left text-[11px] font-semibold uppercase tracking-wide ${t.text} ${open ? `mb-2 pb-1.5 border-b ${t.line}` : ""}`}>
        {Icon && <Icon size={13} className="shrink-0" />}
        <span className="flex-1">{title}{count != null ? ` (${count})` : ""}</span>
        {summary && <span className="normal-case tracking-normal font-medium">{summary}</span>}
        <ChevronDown size={14} className={`shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && children}
    </div>
  );
}

export default function ProcessBlueprintTab({ caseData, auth, lang, model }) {
  const es = lang !== "en";
  const { settings, setSettingEntry } = useSystemSettings();
  const stored = storedProcess(settings, caseData.id);
  const [inp, setInp] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [sel, setSel] = useState(null);
  const [edit, setEdit] = useState(null);
  const [functional, setFunctional] = useState(false);
  const [docMsg, setDocMsg] = useState(null);

  // Live objects / activities / requirements, re-read when the stored blueprint or settings change.
  const bpObjects = settings?.sap_blueprint?.[caseData.id]?.objects;
  const reload = useCallback(() => {
    loadProcessInputs(caseData.id, settings, lang).then(setInp).catch(e => setErr(e.message));
  }, [caseData.id, bpObjects, lang]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { reload(); }, [reload]);

  const lanes = stored?.lanes?.length ? stored.lanes : DEFAULT_LANES(es);
  const stages = stored?.stages ?? [];
  const cov = useMemo(() => (inp && stages.length ? processCoverage(stages, inp) : null), [inp, stages]);
  const prog = useMemo(() => (inp ? stages.map(s => stageProgress(s, inp)) : []), [inp, stages]);
  // A stage is ready (green) when everything needed to run that step is done: all its objects built, its activities
  // completed and every requirement of the stage covered (the objects traced to it in the spec built).
  const ready = prog.map((p, i) => !!p && p.total > 0 && p.done === p.total
    && (stages[i]?.requirements ?? []).every(id => requirementStatus(id, stages[i], inp).covered));
  const byStage = useMemo(() => planScenariosByStage(stages, inp), [stages, inp]);
  const tests = useMemo(() => (inp ? stages.map((s, i) => stageTests(s, stored, byStage[i], inp)) : []), [inp, stages, stored, byStage]);
  const tTot = useMemo(() => {
    const u = [...new Map(tests.flatMap(t => t.rows).map(r => [r.source + r.id, r])).values()];
    return { n: u.length, ok: u.filter(r => r.result === "ok").length, fail: u.filter(r => r.result === "fail").length, run: u.filter(r => r.result && r.result !== "na").length };
  }, [tests]);
  const total = prog.reduce((a, p) => ({ t: a.t + p.total, d: a.d + p.done }), { t: 0, d: 0 });

  async function generate() {
    if (stages.length && !window.confirm(es ? "¿Regenerar el proceso? Se reemplazan las etapas actuales (y sus ediciones manuales)." : "Regenerate the process? The current stages (and manual edits) are replaced.")) return;
    setBusy(true); setErr(null);
    try {
      const { inp: i } = await generateProcessBlueprint({ caseData, settings, setSettingEntry, uiLang: lang, model, callClaude, by: auth?.user?.id });
      setInp(i); setSel(null);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }

  async function save(patch) {
    setBusy(true); setErr(null);
    try { await saveProcessBlueprint({ caseId: caseData.id, settings, setSettingEntry, patch, by: auth?.user?.id }); setEdit(null); }
    catch (e) { setErr(e.message); } finally { setBusy(false); }
  }

  async function recordResult(id, result, comment) {
    setBusy(true); setErr(null);
    try { await saveScenarioResult({ caseId: caseData.id, settings, setSettingEntry, scenarioId: id, result, comment, by: auth?.user?.id, byName: auth?.profile?.full_name ?? "" }); }
    catch (e) { setErr(e.message); } finally { setBusy(false); }
  }

  async function makeDoc(save) {
    setBusy(true); setErr(null); setDocMsg(null);
    // The window opens before the await so the browser does not block it.
    const w = save ? null : window.open("", "_blank");
    try {
      const { html, url } = await generateProcessDocument({ caseData, settings, uiLang: lang, buildMarkdownHtmlDoc, save });
      if (save) setDocMsg(url);
      else if (w) { w.document.open(); w.document.write(html); w.document.close(); setTimeout(() => { try { w.focus(); w.print(); } catch { /* closed */ } }, 600); }
    } catch (e) { setErr(e.message); if (w) w.close(); } finally { setBusy(false); }
  }

  const stage = sel != null ? stages[sel] : null;
  const sp = stage && inp ? prog[sel] : null;
  // Green cards: every object built, every activity completed, every test satisfactory; the requirements
  // of the stage are done when its objects are built and its tests passed.
  const objDone = !!sp && sp.objs.length > 0 && sp.objs.every(isObjDone);
  const reqSt = stage && inp ? stage.requirements.map(id => ({ id, r: inp.requirements.find(x => x.id === id), ...requirementStatus(id, stage, inp) })) : [];
  const reqCovered = reqSt.filter(x => x.covered).length;
  // Questions open when the process blueprint was generated, with their current state (answered later = green).
  const qs = stage && inp ? stage.questions.map(id => (inp.allQuestions ?? inp.questions).find(q => q.id === id) ?? { id, text: "", answered: false }) : [];
  const actDone = !!sp && sp.acts.length > 0 && sp.acts.every(isActDone);
  const tst = sel != null ? tests[sel] : null;
  const testDone = !!tst && tst.total > 0 && tst.ok === tst.total;
  const tone = (n, ok, fail) => (!n ? "none" : fail ? "fail" : ok ? "done" : "pending");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Workflow size={18} className="text-blue-600 dark:text-blue-400" />
        <div className="flex-1 min-w-[18rem] basis-[24rem]">
          <div className="text-sm font-semibold text-gray-900 dark:text-white">{es ? "Blueprint del proceso" : "Process blueprint"}</div>
          <div className="text-xs text-gray-500 dark:text-gray-400">
            {stored
              ? `${stages.length} ${es ? "etapas" : "stages"}${functional ? "" : ` · ${es ? "avance" : "progress"} ${total.t ? Math.round((total.d / total.t) * 100) : 0}% (${total.d}/${total.t})`} · ${es ? "pruebas" : "tests"} ${tTot.run}/${tTot.n} (${tTot.ok} ${es ? "OK" : "OK"}${tTot.fail ? `, ${tTot.fail} ${es ? "con falla" : "failed"}` : ""}) · ${es ? "generado" : "generated"} ${new Date(stored.at).toLocaleString()}${stored.edited_at ? ` · ${es ? "editado" : "edited"} ${new Date(stored.edited_at).toLocaleString()}` : ""}`
              : (es ? "Vista funcional del alcance: etapas del proceso, carriles, objetos, actividades y escenarios de prueba (desde la especificación aprobada)." : "Functional view of the scope: process stages, lanes, objects, activities and test scenarios (from the approved specification).")}
          </div>
        </div>
        {stored && (
          <>
            <button onClick={() => setFunctional(f => !f)} title={es ? "Oculta horas, estados internos y actividades, para revisar el proceso con el funcional" : "Hides hours, internal statuses and activities, to review the process with the functional consultant"}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border ${functional ? "bg-blue-50 border-blue-300 text-blue-700 dark:bg-blue-900/30 dark:border-blue-700 dark:text-blue-300" : "border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-white/5"}`}>
              <Eye size={13} /> {es ? "Vista funcional" : "Functional view"}
            </button>
            <button onClick={() => makeDoc(false)} disabled={busy} title={es ? "Abre el documento para imprimir o guardar como PDF" : "Opens the document to print or save as PDF"}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-white/5">
              <Printer size={13} /> PDF
            </button>
            <button onClick={() => makeDoc(true)} disabled={busy} title={es ? "Guarda el documento para el funcional en Documentos del caso" : "Saves the document for the functional consultant in the case documents"}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-white/5">
              <FileDown size={13} /> {es ? "Documento para el funcional" : "Document for the functional"}
            </button>
          </>
        )}
        {stored && !functional && (
          <button onClick={() => setEdit({ lanes: lanes.map(l => ({ ...l })), stages: stages.map(s => ({ ...s, steps: { ...(s.steps ?? {}) } })) })} disabled={busy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-white/5">
            <Edit3 size={13} /> {es ? "Editar" : "Edit"}
          </button>
        )}
        {!functional && <button onClick={generate} disabled={busy}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-60">
          {busy ? <RefreshCw size={13} className="animate-spin" /> : <Sparkles size={13} />}
          {stored ? (es ? "Regenerar con IA" : "Regenerate with AI") : (es ? "Generar con IA" : "Generate with AI")}
        </button>}
      </div>

      {docMsg && <div className="text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800 rounded-lg p-2">
        {es ? "Documento guardado en Documentos del caso." : "Document saved in the case documents."} <a href={docMsg} onClick={e => { e.preventDefault(); openDocument(docMsg, "doc.html"); }} className="underline font-medium cursor-pointer">{es ? "Abrir" : "Open"}</a></div>}
      {err && <div className="flex items-start gap-2 text-xs text-red-700 bg-red-50 dark:bg-red-900/20 dark:text-red-300 border border-red-200 dark:border-red-800 rounded-lg p-3"><AlertTriangle size={14} className="shrink-0 mt-0.5" />{err}</div>}
      {stored?.cut && <div className="text-xs text-amber-700 dark:text-amber-300">{es ? "La respuesta de la IA llegó cortada: pueden faltar etapas." : "The AI answer was cut: stages may be missing."}</div>}

      {stages.length > 0 && (
        <div className="overflow-x-auto rounded-2xl border border-gray-200 dark:border-white/10 bg-white dark:bg-gray-900/60">
          <table className="border-separate border-spacing-0 min-w-full">
            <thead>
              <tr>
                <th className="sticky left-0 z-20 bg-white dark:bg-gray-900 shadow-[4px_0_6px_-4px_rgba(0,0,0,0.25)] w-36 min-w-[9rem] p-2 text-left text-[11px] font-semibold text-gray-500 border-b border-gray-200 dark:border-white/10">{es ? "Carril / etapa" : "Lane / stage"}</th>
                {stages.map((s, i) => (
                  <th key={s.id + i} onClick={() => setSel(sel === i ? null : i)}
                    className={`min-w-[13rem] max-w-[16rem] p-2 text-left align-top cursor-pointer border-b border-l border-gray-200 dark:border-white/10 ${ready[i] ? (sel === i ? "bg-emerald-100 dark:bg-emerald-900/40" : "bg-emerald-50 dark:bg-emerald-900/20 hover:bg-emerald-100 dark:hover:bg-emerald-900/30") : sel === i ? "bg-blue-50 dark:bg-blue-900/30" : "hover:bg-gray-50 dark:hover:bg-white/5"}`}>
                    <div className="flex items-center gap-1.5 text-[11px] text-gray-400"><span className="font-mono">{i + 1}</span>{s.external && <Chip tone="amber">{es ? "externo" : "external"}</Chip>}</div>
                    <div className="text-xs font-semibold text-gray-900 dark:text-white leading-snug mt-0.5 flex items-start gap-1">{ready[i] && <CheckCircle2 size={13} className="text-emerald-500 shrink-0 mt-0.5" />}<span>{s.title}</span></div>
                    {!functional && <div className="mt-1.5"><Bar pct={prog[i]?.pct} /></div>}
                    <div className="mt-1 text-[10px] text-gray-500 flex flex-wrap items-center gap-1">
                      {!functional && <span>{prog[i]?.total ? `${prog[i].done}/${prog[i].total}` : "—"} ·</span>}
                      <span>{s.requirements.length} REQ ·</span>
                      <span className={tests[i]?.fail ? "text-red-600 font-semibold" : tests[i]?.total && tests[i].ok === tests[i].total ? "text-emerald-600 font-semibold" : ""}>
                        {es ? "pruebas" : "tests"} {tests[i] ? `${tests[i].ok}/${tests[i].total}` : "—"}{tests[i]?.fail ? ` · ${tests[i].fail} ✗` : ""}
                      </span>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {lanes.map((l, li) => (
                <tr key={l.id}>
                  <td style={{ backgroundImage: `linear-gradient(${LANE_TINT[li % LANE_TINT.length]}, ${LANE_TINT[li % LANE_TINT.length]})` }}
                    className="sticky left-0 z-20 p-2 w-36 min-w-[9rem] text-xs font-semibold text-gray-800 dark:text-gray-100 bg-white dark:bg-gray-900 border-b border-r border-gray-200 dark:border-white/10 shadow-[4px_0_6px_-4px_rgba(0,0,0,0.25)]">
                    {/* Opaque base colour + translucent lane tint, so the stages scroll under it without showing through. */}
                    {l.name}
                  </td>
                  {stages.map((s, i) => {
                    const txt = s.steps?.[l.id];
                    return (
                      <td key={s.id + i} onClick={() => setSel(i)} className={`p-2 align-top border-b border-l border-gray-100 dark:border-white/5 cursor-pointer ${sel === i ? "bg-blue-50/40 dark:bg-blue-900/10" : ""}`}>
                        {txt ? <div className={`rounded-lg border p-2 text-[11px] leading-snug text-gray-700 dark:text-gray-200 ${ready[i] ? "bg-emerald-50 dark:bg-emerald-900/25 border-emerald-300 dark:border-emerald-700" : LANE_TONE[li % LANE_TONE.length]}`}>{txt}</div> : null}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {stage && inp && (
        <div className="rounded-2xl border border-blue-200 dark:border-blue-800 bg-white dark:bg-gray-900/60 p-4 space-y-4">
          <div className="flex items-start gap-2">
            <div className="flex-1">
              <div className="text-sm font-semibold text-gray-900 dark:text-white">{sel + 1}. {stage.title}</div>
              <div className="text-xs text-gray-600 dark:text-gray-300 mt-1 whitespace-pre-line">{stage.summary}</div>
            </div>
            <button onClick={() => setSel(null)} className="text-gray-400 hover:text-gray-600"><X size={16} /></button>
          </div>
          <div key={stage.id + sel} className="grid grid-cols-1 gap-4">
            <Section title={es ? "Requerimientos" : "Requirements"} tone={tone(reqSt.length, reqCovered === reqSt.length)}
              summary={`${reqCovered} ${es ? "de" : "of"} ${reqSt.length} REQ ${es ? "cubiertos" : "covered"}`}>
              <ul className="space-y-1.5">{reqSt.map(x => (
                <li key={x.id} className="flex items-start gap-1.5 text-xs text-gray-700 dark:text-gray-200">
                  {x.covered ? <CheckCircle2 size={13} className="text-emerald-500 shrink-0 mt-0.5" /> : <Circle size={13} className="text-amber-500 shrink-0 mt-0.5" />}
                  <span><span className="font-mono font-semibold">{x.id}</span> {x.r?.text}
                    {!x.covered && x.pending?.length > 0 && <span className="block text-[11px] text-amber-700 dark:text-amber-300">{es ? "Falta" : "Pending"}: {x.pending.join(", ")}</span>}
                    {!x.covered && x.reason === "spec" && <span className="block text-[11px] text-amber-700 dark:text-amber-300">{es ? "Sin cobertura en la especificación" : "Not covered by the specification"}</span>}
                  </span>
                </li>
              ))}</ul>
            </Section>
            <Section title={es ? "Objetos" : "Objects"} count={sp.objs.length + stage.standard.length} tone={tone(sp.objs.length, objDone)}
              summary={sp.objs.length ? `${sp.objs.filter(isObjDone).length} ${es ? "de" : "of"} ${sp.objs.length} ${es ? "listos" : "built"}` : null}>
              <div className="space-y-2">
                {stage.standard.length > 0 && <div className="flex flex-wrap gap-1">{stage.standard.map(s => <Chip key={s} title={es ? "Estándar SAP" : "SAP standard"}>{s}</Chip>)}</div>}
                <ul className="space-y-1">{sp.objs.map(o => (
                  <li key={o.name} className="flex items-center gap-1.5 text-xs">
                    {functional ? null : isObjDone(o) ? <CheckCircle2 size={13} className="text-emerald-500 shrink-0" /> : <Circle size={13} className="text-gray-300 shrink-0" />}
                    <span className="font-mono">{o.name}</span><span className="text-gray-400">{o.type}</span>
                    {o.type === "config" ? <Chip>{es ? "configuración" : "configuration"}</Chip> : !isCustom(o.name) && <Chip>{es ? "estándar" : "standard"}</Chip>}
                    {!functional && <span className="ml-auto text-[10px] text-gray-500">{o.status}</span>}
                  </li>
                ))}</ul>
              </div>
            </Section>
            {!functional && <Section title={es ? "Actividades" : "Activities"} count={sp.acts.length} tone={tone(sp.acts.length, actDone)}
              summary={sp.acts.length ? `${sp.acts.filter(isActDone).length} ${es ? "de" : "of"} ${sp.acts.length} ${es ? "completadas" : "completed"}` : null}>
              <ul className="space-y-1">{sp.acts.map(a => (
                <li key={a.id} className="flex items-center gap-1.5 text-xs">
                  {isActDone(a) ? <CheckCircle2 size={13} className="text-emerald-500 shrink-0" /> : <Circle size={13} className="text-gray-300 shrink-0" />}
                  <span className="font-mono text-gray-500">#{a.task_no}</span><span className="text-gray-700 dark:text-gray-200">{a.title}</span>
                  <span className="ml-auto text-[10px] text-gray-500">{a.status}</span>
                </li>
              ))}</ul>
            </Section>}
            <Section title={es ? "Pruebas funcionales de la etapa" : "Functional tests of the stage"} count={tests[sel]?.total} tone={tone(tst?.total, testDone, tst?.fail)}
              summary={tst?.total ? `${tst.ok} ${es ? "de" : "of"} ${tst.total} ${es ? "satisfactorias" : "passed"}${tst.fail ? ` · ${tst.fail} ${es ? "con falla" : "failed"}` : ""}` : null}>
              <ul className="space-y-1.5">{(tests[sel]?.rows ?? []).map(r => <TestRow key={r.source + r.id} row={r} es={es} busy={busy} onSave={recordResult} />)}</ul>
              {!tests[sel]?.total && <div className="text-xs text-gray-400">{es ? "Sin escenarios en esta etapa." : "No scenarios in this stage."}</div>}
            </Section>
          </div>
          {stage.questions.length > 0 && (
            <Section key={"q" + stage.id + sel} title={es ? "Preguntas abiertas" : "Open questions"} count={stage.questions.length}
              tone={qs.every(q => q.answered) ? "done" : "pending"}
              summary={`${qs.filter(q => q.answered).length} ${es ? "de" : "of"} ${qs.length} ${es ? "respondidas" : "answered"}`}>
              <div className="text-[11px] text-gray-500 dark:text-gray-400 mb-1.5">{es ? `Pendientes al generar el blueprint de proceso (${new Date(stored.at).toLocaleDateString()}).` : `Open when the process blueprint was generated (${new Date(stored.at).toLocaleDateString()}).`}</div>
              <ul className="space-y-1.5">{qs.map(q => (
                <li key={q.id} className="flex items-start gap-1.5 text-xs">
                  {q.answered ? <CheckCircle2 size={13} className="text-emerald-500 shrink-0 mt-0.5" /> : <Circle size={13} className="text-amber-500 shrink-0 mt-0.5" />}
                  <span className="text-gray-700 dark:text-gray-200"><span className="font-mono font-semibold">{q.id}</span> {q.text}
                    {q.answered
                      ? <span className="block text-[11px] text-emerald-700 dark:text-emerald-300">{es ? "Respondida" : "Answered"}{q.answeredAt ? ` ${new Date(q.answeredAt).toLocaleDateString()}` : ""}{q.answer ? `: ${q.answer}` : ""}</span>
                      : <span className="block text-[11px] text-amber-700 dark:text-amber-300">{es ? "Pendiente de respuesta" : "Awaiting an answer"}</span>}
                  </span>
                </li>
              ))}</ul>
            </Section>
          )}
        </div>
      )}

      {cov && (cov.requirements.length + cov.objects.length + cov.scenarios.length) > 0 && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/20 p-3 space-y-1.5 text-xs text-amber-900 dark:text-amber-200">
          <div className="flex items-center gap-1.5 font-semibold"><AlertTriangle size={14} />{es ? "Sin ubicar en ninguna etapa" : "Not placed in any stage"}</div>
          {cov.requirements.length > 0 && <div><b>REQ:</b> {cov.requirements.map(r => r.id).join(", ")}</div>}
          {cov.objects.length > 0 && <div><b>{es ? "Objetos" : "Objects"}:</b> {cov.objects.map(o => o.name).join(", ")}</div>}
          {cov.scenarios.length > 0 && <div><b>{es ? "Escenarios" : "Scenarios"}:</b> {cov.scenarios.map(s => s.id).join(", ")}</div>}
        </div>
      )}

      {!stored && !busy && (
        <div className="rounded-2xl border border-dashed border-gray-300 dark:border-white/15 p-8 text-center text-sm text-gray-500">
          {es ? "Aún no hay un blueprint del proceso. Use «Generar con IA» para construirlo desde la especificación aprobada, los objetos del blueprint técnico, las actividades y los escenarios de prueba."
            : "No process blueprint yet. Use «Generate with AI» to build it from the approved specification, the technical blueprint objects, the activities and the test scenarios."}
        </div>
      )}

      {edit && <EditModal es={es} value={edit} busy={busy} onClose={() => setEdit(null)} onSave={save} />}
    </div>
  );
}

function EditModal({ es, value, busy, onClose, onSave }) {
  const [lanes, setLanes] = useState(value.lanes);
  const [stages, setStages] = useState(value.stages);
  const upd = (i, patch) => setStages(ss => ss.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const move = (i, d) => setStages(ss => { const a = [...ss]; const j = i + d; if (j < 0 || j >= a.length) return a; [a[i], a[j]] = [a[j], a[i]]; return a; });
  const inputCls = "w-full rounded-md border border-gray-200 dark:border-white/10 bg-white dark:bg-gray-800 px-2 py-1 text-xs text-gray-900 dark:text-white";
  const listField = (i, k, label, num) => (
    <label className="block"><span className="text-[10px] text-gray-500">{label}</span>
      <input className={inputCls} value={(stages[i][k] ?? []).join(", ")}
        onChange={e => upd(i, { [k]: list(e.target.value).map(x => (num ? Number(String(x).replace(/^#/, "")) : x)).filter(x => (num ? Number.isFinite(x) : true)) })} />
    </label>
  );
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-start justify-center overflow-y-auto p-4">
      <div className="bg-white dark:bg-gray-900 rounded-2xl w-full max-w-4xl p-5 space-y-4 my-8">
        <div className="flex items-center"><div className="text-sm font-semibold flex-1 text-gray-900 dark:text-white">{es ? "Editar proceso" : "Edit process"}</div><button onClick={onClose}><X size={16} /></button></div>
        <div>
          <div className="text-[11px] font-semibold text-gray-500 mb-1">{es ? "Carriles" : "Lanes"}</div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">{lanes.map((l, i) => (
            <input key={l.id} className={inputCls} value={l.name} onChange={e => setLanes(ls => ls.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
          ))}</div>
        </div>
        {stages.map((s, i) => (
          <div key={i} className="rounded-xl border border-gray-200 dark:border-white/10 p-3 space-y-2">
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs text-gray-400">{i + 1}</span>
              <input className={inputCls} value={s.title} onChange={e => upd(i, { title: e.target.value })} />
              <label className="flex items-center gap-1 text-[11px] text-gray-500 shrink-0"><input type="checkbox" checked={!!s.external} onChange={e => upd(i, { external: e.target.checked })} />{es ? "externo" : "external"}</label>
              <button onClick={() => move(i, -1)} className="text-gray-400"><ArrowUp size={14} /></button>
              <button onClick={() => move(i, 1)} className="text-gray-400"><ArrowDown size={14} /></button>
              <button onClick={() => setStages(ss => ss.filter((_, j) => j !== i))} className="text-red-500"><Trash2 size={14} /></button>
            </div>
            <textarea rows={2} className={inputCls} value={s.summary} onChange={e => upd(i, { summary: e.target.value })} />
            <div className="grid md:grid-cols-2 gap-2">{lanes.map(l => (
              <label key={l.id} className="block"><span className="text-[10px] text-gray-500">{l.name}</span>
                <textarea rows={2} className={inputCls} value={s.steps?.[l.id] ?? ""}
                  onChange={e => { const steps = { ...(s.steps ?? {}), [l.id]: e.target.value }; if (!e.target.value.trim()) delete steps[l.id]; upd(i, { steps, lanes: Object.keys(steps) }); }} />
              </label>
            ))}</div>
            <div className="grid md:grid-cols-3 gap-2">
              {listField(i, "requirements", "REQ")}
              {listField(i, "objects", es ? "Objetos" : "Objects")}
              {listField(i, "activities", es ? "Actividades (#)" : "Activities (#)", true)}
              {listField(i, "scenarios", es ? "Escenarios (TP)" : "Scenarios (TP)")}
              {listField(i, "standard", es ? "Estándar SAP" : "SAP standard")}
              {listField(i, "questions", es ? "Preguntas" : "Questions")}
            </div>
          </div>
        ))}
        <button onClick={() => setStages(ss => [...ss, { id: `S${ss.length + 1}`, title: es ? "Nueva etapa" : "New stage", summary: "", lanes: [], steps: {}, requirements: [], objects: [], activities: [], scenarios: [], standard: [], questions: [], external: false }])}
          className="inline-flex items-center gap-1 text-xs text-blue-600"><Plus size={13} />{es ? "Agregar etapa" : "Add stage"}</button>
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="px-3 py-1.5 text-xs rounded-lg border border-gray-200 dark:border-white/10">{es ? "Cancelar" : "Cancel"}</button>
          <button disabled={busy} onClick={() => onSave({ lanes, stages: stages.map(s => ({ ...s, title: s.title.trim() })).filter(s => s.title) })}
            className="px-3 py-1.5 text-xs rounded-lg bg-blue-600 text-white disabled:opacity-60">{es ? "Guardar" : "Save"}</button>
        </div>
      </div>
    </div>
  );
}
