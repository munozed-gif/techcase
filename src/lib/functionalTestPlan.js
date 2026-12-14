// Functional / user test plan by SCENARIOS (Case → Activities → "Generate test plan").
// Sources: the technical tests report sent to the customer (its test checklist and the results the customer
// recorded), the last technical test run (expected results, test data), the runtime confirmations, the approved
// specification and its requirements checklist, and the blueprint objects. The AI designs as many scenarios as the
// scope needs (main flow, variants, validations, negative and boundary cases, regression) and a coverage matrix
// requirement → scenarios; the plan, its execution log (filled with the customer's results) and the test
// activities (one per scenario) are built from that answer.
import { supabase } from "./supabase.js";
import { docLanguageFor } from "./specHours.js";
import { parseScenarioRows } from "./specScenarios.js";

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
    supabase.from("case_specifications").select("status, notes").eq("case_id", caseId).order("created_at", { ascending: false }).limit(1).maybeSingle(),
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
  const bp = settings?.sap_blueprint?.[caseId]?.objects ?? [];
  const objects = bp.filter(o => o?.name && o.status !== "skipped" && !o.obsolete && !o.mergedInto)
    .map(o => ({ name: o.name, type: o.type, description: String(o.description ?? "").replace(/\s+/g, " ").slice(0, 600) }));
  // AS-BUILT facts that prevail over the specification text: deviations accepted in the coverage check of the
  // built objects, objects of the previous design that were removed, and how the built code really works.
  const asBuilt = [];
  for (const o of bp) {
    if (!o?.name) continue;
    if (o.obsolete || o.status === "skipped") { asBuilt.push(`${o.name} (${o.type}) is NOT part of the built solution (removed / excluded): do not test it or the design it belonged to.`); continue; }
    const acc = o.coverage?.accepted;
    if (acc?.note) asBuilt.push(`${o.name}: deviations from the specification accepted by ${acc.by ?? "the consultant"} — ${String(acc.note).slice(0, 600)}`);
    for (const d of (o.coverage?.deviations ?? []).slice(0, 6)) asBuilt.push(`${o.name}: built differently from the specification — ${String(d).slice(0, 400)}`);
  }
  return {
    specKey, specText, specApproved: spec?.status === "approved", requirements, objects, asBuilt: asBuilt.slice(0, 40),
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
AS-BUILT PREVAILS: the specification and its requirements may still describe an earlier design. When they differ from what was built (OBJECTS OF THE SOLUTION, AS-BUILT FACTS, RUNTIME CONFIRMATIONS, technical test run), test the BUILT behaviour and say so in the scenario; never write scenarios for objects or mechanisms of a previous design that were removed or replaced (e.g. a subclass or registration that is not used, a BAdI / BOPF approach that was discarded). Mark the requirements that only describe the replaced design as "not_testable" in the coverage with the reason.
FUNCTIONAL ONLY: what the functional consultant / key user checks in the business screens and data. Leave out technical checks (code, classes, enhancement mechanism, ABAP language version, package, naming, Code Inspector, appends, transport requests): they belong to the technical tests. ${phaseKey === "user_test" ? "Tests in the QA system after the transport belong here." : "Repeating the tests in QA after the transport belongs to the user tests, not here."} Requirements about people, dates, approvals, estimates, change requests or documentation are not tested: mark them "not_testable".
SCOPE: when the specification reduced the scope (e.g. a requirement text says "(actualizado por …; antes: …)" or "fuera de alcance"), the requirements of the removed scope are not tested: mark them "out_of_scope" in the coverage.
Do NOT test what the specification puts out of scope. Never invent requirements; each scenario names the requirement ids it covers. Use the concrete test data that the sources give (document numbers, locations, values); when a scenario needs data that is not given, describe the data to look for (e.g. "a freight unit whose last stop has no transportation zone").
${(() => { const m = parseScenarioRows(inp.specText); return m.length ? `SCENARIO MATRIX OF THE SPECIFICATION: keep every functional scenario of it as a scenario with the SAME id (${m[0].id}…); the process blueprint and the traceability use these ids. New scenarios you add use ids ESC-01, ESC-02…\n${m.map(x => `- ${x.id}: ${x.title} → expected: ${x.expected}${x.data ? ` (data: ${x.data})` : ""}`).join("\n")}\n` : ""; })()}
${inp.checklist.length && !inp.checklist.some(t => String(t.id ?? "").startsWith("ESC")) ? `The customer already received this TEST CHECKLIST in the technical tests report: keep each point that is a functional check as a scenario (same intent and expected result) and put its id in "checklist_ref"; points that are only data checks or technical checks become preconditions instead; add the other scenarios the scope needs.\n${inp.checklist.map(t => `- ${t.id}: ${t.item}${t.expected ? ` → expected: ${t.expected}` : ""}`).join("\n")}\n` : ""}
CASE: ${caseData.title ?? ""}${caseData.area_sap ? ` · SAP area ${caseData.area_sap}` : ""}
${caseData.description ? `Description: ${String(caseData.description).slice(0, 1500)}\n` : ""}
${inp.requirements.length ? `REQUIREMENTS OF THE SCOPE (requirements checklist of the specification):\n${inp.requirements.map(r => `- ${r.id}${r.kind ? ` [${r.kind}]` : ""}: ${r.text}`).join("\n")}\n` : ""}
${inp.specText ? `APPROVED SPECIFICATION (${inp.specKey?.toUpperCase()}${inp.specText.length > pol.specChars ? `, first ${pol.specChars} characters` : ""}):\n${inp.specText.slice(0, pol.specChars)}\n` : "No approved specification text is available: use the requirements and the case description.\n"}
${inp.objects.length ? `OBJECTS OF THE SOLUTION (what was built):\n${inp.objects.map(o => `- ${o.name} (${o.type}): ${o.description}`).join("\n")}\n` : ""}${inp.asBuilt?.length ? `AS-BUILT FACTS (prevail over the specification):\n${inp.asBuilt.map(x => `- ${x}`).join("\n")}\n` : ""}
${inp.run ? `LAST TECHNICAL TEST RUN (${String(inp.run.at ?? "").slice(0, 10)}, ${inp.run.env ?? ""}, verdict ${inp.run.verdict}):\nTest data and notes: ${String(inp.run.notes ?? "-").slice(0, 2000)}\nExpected results: ${JSON.stringify((inp.run.expected ?? []).slice(0, 15))}\n` : ""}
${inp.runtimeConfirmations.length ? `RUNTIME CONFIRMATIONS (facts seen in the system):\n${inp.runtimeConfirmations.slice(0, 10).map(c => `- ${String(c.at).slice(0, 10)}${c.client ? ` client ${c.client}` : ""}: ${c.note}`).join("\n")}\n` : ""}
${inp.pending.length ? `PENDING ITEMS OF THE IMPLEMENTATION (not scenarios; mention as preconditions or risks when they affect a test):\n${inp.pending.slice(0, 20).map(p => `- ${p}`).join("\n")}\n` : ""}
Answer ONLY with JSON:
{"objective":"2-3 sentences","scope":"what is tested and what is out of scope","preconditions":["environment, client, data and settings the tests need"],
 "scenarios":[{"id":"ESC-01","title":"","type":"main"|"variant"|"validation"|"negative"|"boundary"|"regression"|"authorization","requirements":["REQ-01"],"checklist_ref":"t1 or null","preconditions":"","test_data":"","steps":["step 1","step 2"],"expected":"result that counts as satisfactory","validations":["what to check on screen / in the data"],"priority":"high"|"medium"|"low"}],
 "coverage":[{"requirement":"REQ-01","scenarios":["ESC-01"],"status":"covered"|"partial"|"not_testable"|"out_of_scope","note":"why, when not covered"}],
 "risks":["test risk or dependency"]}
Keep each text short: steps of one sentence, at most 8 steps per scenario. Every requirement of the list appears in "coverage" (not_testable / out_of_scope ones with their reason).`;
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
  prio: { high: "Alta", medium: "Media", low: "Baja" }, st: { covered: "Cubierto", partial: "Parcial", not_testable: "No aplica a pruebas funcionales", out_of_scope: "Fuera de alcance" },
  res: { ok: "Satisfactorio", fail: "No satisfactorio", na: "No probado" }, overall: { ok: "Satisfactorias", incidents: "Con incidencias", failed: "No satisfactorias" },
  reqs: "Requerimientos", data: "Datos de prueba", steps: "Pasos", exp: "Resultado esperado", val: "Validaciones", ck: "Punto de la lista del informe",
  cut: "Aviso: la respuesta de la IA se cortó; pueden faltar escenarios. Genera el plan otra vez o sube el límite de tokens en la configuración.",
  uncovered: "Requerimientos sin escenario", noResults: "Aún no hay resultados registrados por el cliente en el informe.",
} : {
  obj: "Objective and scope", src: "Sources of the plan", pre: "Preconditions", cov: "Coverage matrix (requirement → scenarios)",
  scn: "Test scenarios", log: "Execution log", inc: "Results and incidents reported", risk: "Risks and dependencies", pend: "Pending items of the implementation",
  sign: "Sign-off", type: { main: "Main flow", variant: "Variant", validation: "Validation", negative: "Negative", boundary: "Boundary", regression: "Regression", authorization: "Authorization" },
  prio: { high: "High", medium: "Medium", low: "Low" }, st: { covered: "Covered", partial: "Partial", not_testable: "Not for functional tests", out_of_scope: "Out of scope" },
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
  const uncovered = inp.requirements.filter(r => !(cov.get(r.id)?.scenarios?.length) && !scenarios.some(s => (s.requirements ?? []).includes(r.id))
    && !["not_testable", "out_of_scope"].includes(cov.get(r.id)?.status));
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

// ── One flow for the test plan, the report and the results ──────────────────────────────────────────────────
// 1. The plan by scenarios is generated after the technical tests (Activities or the technical tests report).
// 2. Its scenarios are the checklist of the technical tests report; the plan document is linked in the report.
// 3. The functional consultant runs the scenarios and records the results on the report page.
// 4. "Update the execution log" writes those results into a new version of the plan and into the test activities,
//    without calling the AI again.
// The plan is kept with the case's technical tests: settings.sap_tech_tests[caseId].test_plan.
export const TEST_PLAN_KEY = "test_plan";
export const storedTestPlan = (settings, caseId) => settings?.sap_tech_tests?.[caseId]?.[TEST_PLAN_KEY] ?? null;

export async function saveCaseDocument(caseId, file, notes) {
  const { data: { user } } = await supabase.auth.getUser();
  const safe = file.name.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z0-9.\-_]/g, "_");
  const path = `${caseId}/${Date.now()}-${safe}`;
  const { error: upErr } = await supabase.storage.from("case-documents").upload(path, file, { upsert: false });
  if (upErr) throw upErr;
  const { data: { publicUrl } } = supabase.storage.from("case-documents").getPublicUrl(path);
  const { error } = await supabase.from("case_documents").insert({ case_id: caseId, uploaded_by: user?.id ?? null, file_name: file.name, file_url: publicUrl,
    file_type: file.type || "text/html", file_size_kb: Math.round(file.size / 1024), notes });
  if (error) throw error;
  return publicUrl;
}

function planDocument(buildMarkdownHtmlDoc, built, inp, caseData, phaseKey, { updated = false } = {}) {
  const es = built.lang === "es";
  const date = new Date().toLocaleDateString(es ? "es" : "en-US", { year: "numeric", month: "long", day: "numeric" });
  const title = es ? (phaseKey === "user_test" ? "Plan de pruebas de usuario (UAT)" : "Plan de pruebas funcionales") : (phaseKey === "user_test" ? "User acceptance test plan" : "Functional test plan");
  const html = buildMarkdownHtmlDoc({
    eyebrow: es ? "CONSULTORÍA SAP — PLAN DE PRUEBAS POR ESCENARIOS" : "SAP CONSULTING — TEST PLAN BY SCENARIOS",
    title, caseTitle: caseData.title ?? "", date, accentRgb: [26, 75, 140],
    metaRows: [[es ? "Caso" : "Case", caseData.title ?? ""], [es ? "Módulo SAP" : "SAP Module", caseData.area_sap ?? ""],
      [es ? "Escenarios" : "Scenarios", String(built.scenarios)], [es ? "Requerimientos" : "Requirements", String(inp.requirements.length)],
      ...(built.uncovered.length ? [[es ? "Sin escenario" : "Without a scenario", built.uncovered.join(", ")]] : []),
      ...(updated ? [[es ? "Registro de ejecución" : "Execution log", es ? `actualizado con los resultados de ${inp.results?.name ?? "-"}` : `updated with the results of ${inp.results?.name ?? "-"}`]] : []),
      [es ? "Fecha" : "Date", date]],
    markdown: built.markdown,
  }).replace('<html lang="en">', `<html lang="${built.lang}">`);
  const safeName = (caseData.title ?? "Case").replace(/[^a-z0-9]/gi, "_");
  const file = new File([html], `TestPlan_${phaseKey}_${safeName}_${new Date().toISOString().slice(0, 10)}${updated ? "_resultados" : ""}.html`, { type: "text/html" });
  return { file, title };
}

// Generates the plan by scenarios, saves its document and keeps the plan with the case.
// Returns { built, stored } (built.activities: one test activity per scenario, for the consultant to confirm).
export async function generateScenarioTestPlan({ caseData, settings, setSettingEntry, uiLang, phaseKey = "functional_test", model, callClaude, buildMarkdownHtmlDoc }) {
  const inp = await loadTestPlanInputs(caseData.id, settings, uiLang);
  const pol = testPlanPolicy(settings);
  const es = String(inp.lang).startsWith("es");
  let stop = null;
  const args = { feature: "activities_ai", model,
    system: "You are an SAP test manager. You design test plans by scenarios that cover every requirement, process variant and validation of the scope, using only the facts in the sources. Answer only with JSON.",
    messages: [{ role: "user", content: testPlanPrompt(inp, caseData, phaseKey, pol) }], max_tokens: pol.maxTokens, onStop: r => { stop = r; } };
  const textOf = resp => typeof resp === "string" ? resp : (resp?.content ?? []).filter(b => b.type === "text").map(b => b.text).join("\n");
  let text = textOf(await callClaude(args));
  if (stop === "max_tokens") { args.max_tokens = Math.min(64000, pol.maxTokens * 2); stop = null; text = textOf(await callClaude(args)); }
  const plan = parsePlanJson(text);
  if (!plan || !(plan.scenarios ?? []).length) throw new Error(es ? "La IA no devolvió escenarios legibles. Intente de nuevo." : "The AI returned no readable scenarios. Try again.");
  const built = buildTestPlan(plan, inp, phaseKey);
  const { file, title } = planDocument(buildMarkdownHtmlDoc, built, inp, caseData, phaseKey);
  const url = await saveCaseDocument(caseData.id, file, es ? `${title} — por escenarios (${built.scenarios})` : `${title} — by scenarios (${built.scenarios})`);
  const { _cut, ...planData } = plan;
  const prev = storedTestPlan(settings, caseData.id);
  const stored = { at: new Date().toISOString(), phase: phaseKey, lang: built.lang, title, cut: !!_cut, uncovered: built.uncovered,
    doc: { name: file.name, url }, plan: { ...planData, scenarios: (planData.scenarios ?? []).filter(s => s && s.title) }, activity_ids: {},
    // Activities of the plan this one replaces: cancelled when the new activities are created.
    previous_activity_ids: [...new Set([...(prev?.previous_activity_ids ?? []), ...Object.values(prev?.activity_ids ?? {})])] };
  await setSettingEntry("sap_tech_tests", caseData.id, { ...(settings?.sap_tech_tests?.[caseData.id] ?? {}), [TEST_PLAN_KEY]: stored });
  return { built, stored, inp };
}

// Test activities of the scenarios (phase of the plan), each after the previous one; the ids are kept with the plan.
export async function createScenarioActivities({ caseId, activities, phase, settings, setSettingEntry, existingActivities = [], es = true }) {
  let maxNo = existingActivities.reduce((m, a) => Math.max(m, a.task_no ?? 0), 0);
  if (!existingActivities.length) {
    const { data: last } = await supabase.from("case_activities").select("task_no").eq("case_id", caseId).order("task_no", { ascending: false, nullsFirst: false }).limit(1);
    maxNo = last?.[0]?.task_no ?? 0;
  }
  const ids = {}; let prev = null;
  for (let i = 0; i < activities.length; i++) {
    const a = activities[i];
    const { data, error } = await supabase.from("case_activities").insert({
      case_id: caseId, task_no: maxNo + i + 1, sort_order: maxNo + i + 1, title: a.title,
      description: `${a.description}${a.acceptance_criteria ? `\n\n${es ? "Criterio de aceptación" : "Acceptance criteria"}: ${a.acceptance_criteria}` : ""}`,
      detail: "", est_hours: a.est_hours, activity_type: "task", status: "pending", progress_pct: 0, phase, predecessor_ids: prev ? [prev] : null,
      test_scenario: true,   // the database marks it customer_run when the customer runs this phase (no hours, only its result)
    }).select("id").single();
    if (error) throw error;
    prev = data.id;
    const sid = String(a.title).split(" · ")[0];
    if (sid) ids[sid] = data.id;
  }
  const cur = storedTestPlan(settings, caseId);
  // The activities of the plan this one replaced (not started or not finished) are cancelled, never deleted.
  if (cur?.previous_activity_ids?.length) {
    await supabase.from("case_activities").update({ status: "cancelled" }).in("id", cur.previous_activity_ids).in("status", ["pending", "in_progress"]);
  }
  if (cur) await setSettingEntry("sap_tech_tests", caseId, { ...(settings?.sap_tech_tests?.[caseId] ?? {}), [TEST_PLAN_KEY]: { ...cur, activity_ids: { ...(cur.activity_ids ?? {}), ...ids }, previous_activity_ids: [] } });
  return ids;
}

// Checklist of the technical tests report from the plan's scenarios (same ids, so the results map back).
export function checklistFromPlan(stored) {
  return (stored?.plan?.scenarios ?? []).map(s => ({ id: String(s.id), item: String(s.title ?? ""), expected: String(s.expected ?? ""),
    type: s.type ?? null, requirements: s.requirements ?? [], test_data: String(s.test_data ?? ""), steps: (s.steps ?? []).map(String).slice(0, 12),
    validations: (s.validations ?? []).map(String).slice(0, 8), priority: s.priority ?? null }));
}

// Results recorded on the report page → new version of the plan document (execution log, incidents) and the
// test activities (passed / needs adjustment with the reason). No AI call.
export async function applyResultsToPlan({ caseData, settings, setSettingEntry, uiLang, buildMarkdownHtmlDoc }) {
  const stored = storedTestPlan(settings, caseData.id);
  if (!stored?.plan) throw new Error("No hay un plan de pruebas por escenarios para este caso.");
  const inp = await loadTestPlanInputs(caseData.id, settings, uiLang);
  if (!inp.results) throw new Error(String(inp.lang).startsWith("es") ? "El informe todavía no tiene resultados del funcional." : "The report has no results yet.");
  // The checklist of the report is the plan's scenarios: map by scenario id.
  const scen = stored.plan.scenarios ?? [];
  const plan = { ...stored.plan, scenarios: scen.map(s => ({ ...s, checklist_ref: s.id })) };
  const built = buildTestPlan(plan, inp, stored.phase);
  const { file, title } = planDocument(buildMarkdownHtmlDoc, built, inp, caseData, stored.phase, { updated: true });
  const url = await saveCaseDocument(caseData.id, file, built.lang === "es" ? `${title} — registro de ejecución con resultados` : `${title} — execution log with results`);
  let passed = 0, failed = 0;
  const byId = Object.fromEntries((inp.results.items ?? []).map(it => [String(it.id), it]));
  const actIds = stored.activity_ids ?? {};
  const { data: acts } = await supabase.from("case_activities").select("id, title, phase").eq("case_id", caseData.id).eq("phase", stored.phase);
  for (const s of scen) {
    const it = byId[String(s.id)];
    if (!it || it.result === "na") continue;
    const actId = actIds[s.id] ?? (acts ?? []).find(a => String(a.title).startsWith(`${s.id} ·`))?.id;
    if (!actId) continue;
    const patch = it.result === "ok"
      ? { test_outcome: "passed", status: "completed", progress_pct: 100 }
      : { test_outcome: "needs_adjustment", adjustment_notes: String(it.comment ?? "").slice(0, 2000) };
    const { error } = await supabase.from("case_activities").update(patch).eq("id", actId);
    if (!error) { if (it.result === "ok") passed++; else failed++; }
  }
  await setSettingEntry("sap_tech_tests", caseData.id, { ...(settings?.sap_tech_tests?.[caseData.id] ?? {}),
    [TEST_PLAN_KEY]: { ...stored, results_doc: { name: file.name, url, at: new Date().toISOString(), by: inp.results.name } } });
  return { url, passed, failed, overall: inp.results.result };
}
