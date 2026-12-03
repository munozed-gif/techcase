// Functional / user test plan by SCENARIOS (Case → Activities → "Generate test plan").
// Sources: the technical tests report sent to the customer (its test checklist and the results the customer
// recorded), the last technical test run (expected results, test data), the runtime confirmations, the approved
// specification and its requirements checklist, and the blueprint objects. The AI designs as many scenarios as the
// scope needs (main flow, variants, validations, negative and boundary cases, regression) and a coverage matrix
// requirement → scenarios; the plan, its execution log (filled with the customer's results) and the test
// activities (one per scenario) are built from that answer.
import { supabase } from "./supabase.js";
import { docLanguageFor } from "./specHours.js";

// Settings → SAP MCP ADT Policy → Technical tests (sap_impl_policy).
export const TEST_PLAN_DEFAULTS = { test_plan_max_scenarios: 60, test_plan_max_tokens: 24000, test_plan_spec_chars: 30000 };
export function testPlanPolicy(settings) {
  const p = settings?.sap_impl_policy ?? {};
  const n = (k, min) => { const v = Number(p[k]); return Number.isFinite(v) && v >= min ? v : TEST_PLAN_DEFAULTS[k]; };
  return { maxScenarios: n("test_plan_max_scenarios", 1), maxTokens: n("test_plan_max_tokens", 4000), specChars: n("test_plan_spec_chars", 2000) };
}

const parseNotes = v => { try { return typeof v === "string" ? JSON.parse(v) : (v ?? {}); } catch { return {}; } };

// Everything the plan is built from, read now (not from what the screen has in memory).
export async function loadTestPlanInputs(caseId, settings, uiLang) {
  const [{ data: spec }, { data: reports }] = await Promise.all([
    supabase.from("case_specifications").select("status, notes").eq("case_id", caseId).maybeSingle(),
    supabase.from("tech_test_reports").select("id, status, content, test_results, tested_at, sent_at, created_at").eq("case_id", caseId)
      .neq("status", "revoked").order("created_at", { ascending: false }).limit(10),
  ]);
  const notes = parseNotes(spec?.notes);
  const specKey = notes.approvedSpec || notes.signoff?.specKey || (notes.specC ? "c" : notes.specA ? "a" : null);
  const specText = specKey ? String(notes[`spec${specKey.toUpperCase()}`] ?? "") : "";
  const requirements = (Array.isArray(notes.requirements) ? notes.requirements : [])
    .filter(r => r && r.id && String(r.status ?? "").toLowerCase() !== "out_of_scope")
    .map(r => ({ id: String(r.id), kind: String(r.kind ?? ""), text: String(r.text ?? "").slice(0, 600) }));
  // The report sent to the customer (its checklist is what the customer tests); else the latest draft.
  const report = (reports ?? []).find(r => ["sent", "decided"].includes(r.status)) ?? (reports ?? [])[0] ?? null;
  const tt = settings?.sap_tech_tests?.[caseId] ?? {};
  const run = (tt.runs ?? []).find(r => r.verdict && r.verdict !== "error") ?? null;
  const objects = (settings?.sap_blueprint?.[caseId]?.objects ?? []).filter(o => o?.name && o.status !== "skipped" && !o.obsolete && !o.mergedInto)
    .map(o => ({ name: o.name, type: o.type, description: String(o.description ?? "").replace(/\s+/g, " ").slice(0, 300) }));
  return {
    specKey, specText, specApproved: spec?.status === "approved", requirements, objects,
    report, checklist: (report?.content?.test_checklist ?? []).filter(t => String(t.item ?? "").trim()),
    results: report?.test_results ?? null, pending: (report?.content?.pending ?? []).filter(p => String(p).trim()),
    run, runtimeConfirmations: tt.runtimeConfirmations ?? [],
    lang: docLanguageFor(notes.docLang, settings, uiLang),
  };
}

const STAGE = {
  functional_test: "FUNCTIONAL tests by the functional consultant / key users: every business rule and requirement of the scope behaves as specified, with real data.",
  user_test: "USER ACCEPTANCE tests (UAT) by the end users: end-to-end business scenarios of their daily work, usability, and confirmation that every requirement of the scope is met for sign-off.",
};

export function testPlanPrompt(inp, caseData, phaseKey, pol) {
  const es = String(inp.lang ?? "es").startsWith("es");
  return `Design the ${phaseKey === "user_test" ? "USER ACCEPTANCE" : "FUNCTIONAL"} TEST PLAN of an SAP development case, BY SCENARIOS. Write every text in ${es ? "Spanish" : "English"}.
Goal: ${STAGE[phaseKey] ?? STAGE.functional_test}
Cover the COMPLETE required functionality: design as many scenarios as the scope needs (up to ${pol.maxScenarios}) so that every requirement, process variant and validation of the scope is tested:
- main flow of each requirement;
- process variants (document types / categories, organisational data, one vs. several items or stops, alternative paths the requirement mentions);
- validations and business rules (what must be shown, calculated, blocked or warned) and their messages;
- negative cases (missing master data, data that must not qualify, empty or invalid values: the solution must not fail and must behave as specified);
- boundary cases (lengths, truncation, many rows / volume, dates, refresh after a change);
- regression of what must keep working (standard behaviour and existing developments touched by the case);
- authorizations or roles only when the scope mentions them.
Do NOT test what the specification puts out of scope. Never invent requirements; each scenario names the requirement ids it covers. Use the concrete test data that the sources give (document numbers, locations, values); when a scenario needs data that is not given, describe the data to look for (e.g. "a freight unit whose last stop has no transportation zone").
${inp.checklist.length ? `The customer already received this TEST CHECKLIST in the technical tests report: keep each point as a scenario (same intent and expected result) and put its id in "checklist_ref"; add the other scenarios the scope needs.\n${inp.checklist.map(t => `- ${t.id}: ${t.item}${t.expected ? ` → expected: ${t.expected}` : ""}`).join("\n")}\n` : ""}
CASE: ${caseData.title ?? ""}${caseData.area_sap ? ` · SAP area ${caseData.area_sap}` : ""}
${caseData.description ? `Description: ${String(caseData.description).slice(0, 1500)}\n` : ""}
${inp.requirements.length ? `REQUIREMENTS OF THE SCOPE (requirements checklist of the specification):\n${inp.requirements.map(r => `- ${r.id}${r.kind ? ` [${r.kind}]` : ""}: ${r.text}`).join("\n")}\n` : ""}
${inp.specText ? `APPROVED SPECIFICATION (${inp.specKey?.toUpperCase()}${inp.specText.length > pol.specChars ? `, first ${pol.specChars} characters` : ""}):\n${inp.specText.slice(0, pol.specChars)}\n` : "No approved specification text is available: use the requirements and the case description.\n"}
${inp.objects.length ? `OBJECTS OF THE SOLUTION (what was built):\n${inp.objects.map(o => `- ${o.name} (${o.type}): ${o.description}`).join("\n")}\n` : ""}
${inp.run ? `LAST TECHNICAL TEST RUN (${String(inp.run.at ?? "").slice(0, 10)}, ${inp.run.env ?? ""}, verdict ${inp.run.verdict}):\nTest data and notes: ${String(inp.run.notes ?? "-").slice(0, 2000)}\nExpected results: ${JSON.stringify((inp.run.expected ?? []).slice(0, 15))}\n` : ""}
${inp.runtimeConfirmations.length ? `RUNTIME CONFIRMATIONS (facts seen in the system):\n${inp.runtimeConfirmations.slice(0, 10).map(c => `- ${String(c.at).slice(0, 10)}${c.client ? ` client ${c.client}` : ""}: ${c.note}`).join("\n")}\n` : ""}
${inp.pending.length ? `PENDING ITEMS OF THE IMPLEMENTATION (not scenarios; mention as preconditions or risks when they affect a test):\n${inp.pending.slice(0, 20).map(p => `- ${p}`).join("\n")}\n` : ""}
Answer ONLY with JSON:
{"objective":"2-3 sentences","scope":"what is tested and what is out of scope","preconditions":["environment, client, data and settings the tests need"],
 "scenarios":[{"id":"ESC-01","title":"","type":"main"|"variant"|"validation"|"negative"|"boundary"|"regression"|"authorization","requirements":["REQ-01"],"checklist_ref":"t1 or null","preconditions":"","test_data":"","steps":["step 1","step 2"],"expected":"result that counts as satisfactory","validations":["what to check on screen / in the data"],"priority":"high"|"medium"|"low"}],
 "coverage":[{"requirement":"REQ-01","scenarios":["ESC-01"],"status":"covered"|"partial"|"not_testable","note":""}],
 "risks":["test risk or dependency"]}
Keep each text short: steps of one sentence, at most 8 steps per scenario. Every requirement of the list appears in "coverage".`;
}

// JSON of the answer, also when text follows it or it was cut (closes what is open).
export function parsePlanJson(text) {
  const t = String(text ?? "");
  const st = t.indexOf("{");
  if (st < 0) return null;
  const stack = []; let inStr = false, esc = false, end = -1;
  for (let i = st; i < t.length; i++) {
    const ch = t[i];
    if (inStr) { if (esc) esc = false; else if (ch === "\\") esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === "{" || ch === "[") stack.push(ch === "{" ? "}" : "]");
    else if (ch === "}" || ch === "]") { stack.pop(); if (!stack.length) { end = i; break; } }
  }
  let cand = end >= 0 ? t.slice(st, end + 1) : t.slice(st);
  if (end < 0) cand = (inStr ? cand + '"' : cand).replace(/,\s*("[^"]*"\s*:?\s*)?$/, "").replace(/:\s*$/, ": null") + stack.reverse().join("");
  try { const o = JSON.parse(cand); if (o && typeof o === "object") { if (end < 0) o._cut = true; return o; } } catch { /* unreadable */ }
  return null;
}

const T = es => es ? {
  obj: "Objetivo y alcance", src: "Fuentes del plan", pre: "Precondiciones", cov: "Matriz de cobertura (requerimiento → escenarios)",
  scn: "Escenarios de prueba", log: "Registro de ejecución", inc: "Resultados e incidencias reportadas", risk: "Riesgos y dependencias", pend: "Pendientes de la implementación",
  sign: "Aprobación", type: { main: "Flujo principal", variant: "Variante", validation: "Validación", negative: "Negativo", boundary: "Límite", regression: "Regresión", authorization: "Autorización" },
  prio: { high: "Alta", medium: "Media", low: "Baja" }, st: { covered: "Cubierto", partial: "Parcial", not_testable: "No probable" },
  res: { ok: "Satisfactorio", fail: "No satisfactorio", na: "No probado" }, overall: { ok: "Satisfactorias", incidents: "Con incidencias", failed: "No satisfactorias" },
  reqs: "Requerimientos", data: "Datos de prueba", steps: "Pasos", exp: "Resultado esperado", val: "Validaciones", ck: "Punto de la lista del informe",
  cut: "Aviso: la respuesta de la IA se cortó; pueden faltar escenarios. Genera el plan otra vez o sube el límite de tokens en la configuración.",
  uncovered: "Requerimientos sin escenario", noResults: "Aún no hay resultados registrados por el cliente en el informe.",
} : {
  obj: "Objective and scope", src: "Sources of the plan", pre: "Preconditions", cov: "Coverage matrix (requirement → scenarios)",
  scn: "Test scenarios", log: "Execution log", inc: "Results and incidents reported", risk: "Risks and dependencies", pend: "Pending items of the implementation",
  sign: "Sign-off", type: { main: "Main flow", variant: "Variant", validation: "Validation", negative: "Negative", boundary: "Boundary", regression: "Regression", authorization: "Authorization" },
  prio: { high: "High", medium: "Medium", low: "Low" }, st: { covered: "Covered", partial: "Partial", not_testable: "Not testable" },
  res: { ok: "Satisfactory", fail: "Not satisfactory", na: "Not tested" }, overall: { ok: "Satisfactory", incidents: "With incidents", failed: "Not satisfactory" },
  reqs: "Requirements", data: "Test data", steps: "Steps", exp: "Expected result", val: "Validations", ck: "Point of the report checklist",
  cut: "Note: the AI answer was cut; scenarios may be missing. Generate the plan again or raise the token limit in the settings.",
  uncovered: "Requirements without a scenario", noResults: "No results recorded by the customer in the report yet.",
};
const cell = s => String(s ?? "").replace(/\|/g, "/").replace(/\s+/g, " ").trim();

// Markdown of the plan (rendered by the case's document builder) and the test activities, one per scenario.
export function buildTestPlan(plan, inp, phaseKey) {
  const es = String(inp.lang ?? "es").startsWith("es");
  const L = T(es);
  const scenarios = (plan.scenarios ?? []).filter(s => s && s.title);
  const byCk = Object.fromEntries((inp.results?.items ?? []).map(it => [it.id, it]));
  const md = [];
  if (plan._cut) md.push(`**${L.cut}**`, "");
  md.push(`## 1. ${L.obj}`, cell(plan.objective), "", cell(plan.scope), "");
  md.push(`## 2. ${L.src}`,
    `- ${es ? "Especificación" : "Specification"}: ${inp.specKey ? `Spec ${inp.specKey.toUpperCase()}${inp.specApproved ? (es ? " (aprobada)" : " (approved)") : ""}` : "-"} · ${inp.requirements.length} ${es ? "requerimientos" : "requirements"}`,
    `- ${es ? "Informe de pruebas técnicas" : "Technical tests report"}: ${inp.report ? `${inp.checklist.length} ${es ? "puntos de prueba" : "test points"}${inp.results ? (es ? ", con resultados del cliente" : ", with customer results") : ""}` : "-"}`,
    `- ${es ? "Última corrida de pruebas técnicas" : "Last technical test run"}: ${inp.run ? `${String(inp.run.at ?? "").slice(0, 10)} · ${inp.run.env ?? ""}` : "-"}`,
    `- ${es ? "Confirmaciones en ejecución" : "Runtime confirmations"}: ${inp.runtimeConfirmations.length}`, "");
  if ((plan.preconditions ?? []).length) md.push(`## 3. ${L.pre}`, ...plan.preconditions.map(p => `- ${cell(p)}`), "");
  md.push(`## 4. ${L.cov}`, `| ${es ? "Requerimiento" : "Requirement"} | ${es ? "Escenarios" : "Scenarios"} | ${es ? "Estado" : "Status"} | ${es ? "Nota" : "Note"} |`, "|---|---|---|---|");
  const cov = new Map((plan.coverage ?? []).map(c => [String(c.requirement), c]));
  for (const r of inp.requirements) {
    const c = cov.get(r.id) ?? { scenarios: scenarios.filter(s => (s.requirements ?? []).includes(r.id)).map(s => s.id), status: null };
    const st = c.status ?? (c.scenarios?.length ? "covered" : null);
    md.push(`| ${r.id} — ${cell(r.text).slice(0, 110)} | ${(c.scenarios ?? []).join(", ") || "—"} | ${st ? L.st[st] ?? st : "—"} | ${cell(c.note)} |`);
  }
  const uncovered = inp.requirements.filter(r => !(cov.get(r.id)?.scenarios?.length) && !scenarios.some(s => (s.requirements ?? []).includes(r.id)));
  if (uncovered.length) md.push("", `**${L.uncovered}: ${uncovered.map(r => r.id).join(", ")}**`);
  md.push("", `## 5. ${L.scn} (${scenarios.length})`);
  for (const s of scenarios) {
    md.push(`### ${s.id} · ${cell(s.title)}`,
      `**${L.type[s.type] ?? s.type ?? ""}${s.priority ? ` · ${es ? "Prioridad" : "Priority"} ${L.prio[s.priority] ?? s.priority}` : ""}${(s.requirements ?? []).length ? ` · ${L.reqs}: ${s.requirements.join(", ")}` : ""}${s.checklist_ref ? ` · ${L.ck}: ${s.checklist_ref}` : ""}**`);
    if (s.preconditions) md.push(`${L.pre}: ${cell(s.preconditions)}`);
    if (s.test_data) md.push(`${L.data}: ${cell(s.test_data)}`);
    (s.steps ?? []).forEach((st, i) => md.push(`${i + 1}. ${cell(st)}`));
    md.push(`${L.exp}: ${cell(s.expected)}`);
    if ((s.validations ?? []).length) md.push(...s.validations.map(v => `- ${cell(v)}`));
    md.push("");
  }
  md.push(`## 6. ${L.log}`, `| # | ${es ? "Escenario" : "Scenario"} | ${es ? "Quién probó" : "Tester"} | ${es ? "Fecha" : "Date"} | ${es ? "Resultado" : "Result"} | ${es ? "Observaciones" : "Observations"} |`, "|---|---|---|---|---|---|");
  for (const s of scenarios) {
    const it = s.checklist_ref ? byCk[s.checklist_ref] : null;
    md.push(`| ${s.id} | ${cell(s.title).slice(0, 80)} | ${it ? cell(inp.results.name) : ""} | ${it ? String(inp.results.at ?? "").slice(0, 10) : ""} | ${it ? L.res[it.result] ?? it.result : ""} | ${it ? cell(it.comment) : ""} |`);
  }
  md.push("", `## 7. ${L.inc}`);
  if (!inp.results) md.push(L.noResults);
  else {
    md.push(`**${es ? "Resultado general" : "Overall result"}: ${L.overall[inp.results.result] ?? inp.results.result} — ${cell(inp.results.name)} (${cell(inp.results.email)}), ${String(inp.results.at ?? "").slice(0, 10)}**`);
    const fails = (inp.results.items ?? []).filter(it => it.result === "fail");
    if (fails.length) md.push(...fails.map(it => `- ${L.res.fail}: ${cell(it.item)} — ${cell(it.comment)}`));
    if (inp.results.incidents) md.push(`${es ? "Incidencias" : "Incidents"}: ${cell(inp.results.incidents)}`);
    if (inp.results.comment) md.push(`${es ? "Comentarios" : "Comments"}: ${cell(inp.results.comment)}`);
    if ((inp.results.files ?? []).length) md.push(`${es ? "Adjuntos" : "Attachments"}: ${inp.results.files.map(f => cell(f.name)).join(", ")}`);
    if (fails.length || inp.results.result !== "ok") md.push("", es ? "Las incidencias se corrigen en la fase de ajustes y sus escenarios se prueban de nuevo." : "Incidents are fixed in the adjustment phase and their scenarios are tested again.");
  }
  if ((plan.risks ?? []).length) md.push("", `## 8. ${L.risk}`, ...plan.risks.map(r => `- ${cell(r)}`));
  if (inp.pending.length) md.push("", `## 9. ${L.pend}`, ...inp.pending.map(p => `- ${cell(p).replace(/^\[[^\]]+\]\s*/, "")}`));
  md.push("", `## ${L.sign}`, es ? "Consultor funcional: ____________________   Fecha: __________" : "Functional consultant: ____________________   Date: __________",
    es ? "Usuario clave / cliente: ____________________   Fecha: __________" : "Key user / customer: ____________________   Date: __________");

  const activities = scenarios.map(s => {
    const it = s.checklist_ref ? byCk[s.checklist_ref] : null;
    return {
      title: `${s.id} · ${cell(s.title)}`.slice(0, 200),
      description: [`${L.type[s.type] ?? s.type ?? ""}${(s.requirements ?? []).length ? ` · ${L.reqs}: ${s.requirements.join(", ")}` : ""}`,
        s.test_data ? `${L.data}: ${cell(s.test_data)}` : "", (s.steps ?? []).length ? `${L.steps}:\n${s.steps.map((st, i) => `${i + 1}. ${cell(st)}`).join("\n")}` : "",
        it ? `${es ? "Resultado del cliente" : "Customer result"}: ${L.res[it.result] ?? it.result}${it.comment ? ` — ${cell(it.comment)}` : ""}` : ""].filter(Boolean).join("\n\n"),
      acceptance_criteria: [cell(s.expected), ...(s.validations ?? []).map(cell)].filter(Boolean).join("\n"),
      est_hours: s.priority === "high" ? 1.5 : 1,
      _selected: true,
    };
  });
  return { markdown: md.join("\n"), activities, scenarios: scenarios.length, uncovered: uncovered.map(r => r.id), cut: !!plan._cut, lang: es ? "es" : "en" };
}
