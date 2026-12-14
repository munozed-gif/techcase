// Process blueprint of a case (tab "Proceso"): the functional view of the scope as a flow of
// stages across lanes (user / warehouse, SAP, middleware, external system). Each stage links the
// requirements, the blueprint objects (standard and custom), the plan activities and the test
// scenarios of that step of the process, so the functional consultant sees what happens where and
// what is built / tested for it.
//
// Sources: the APPROVED specification (spec C, or the one marked approved) with its requirements and
// open questions, the scenario matrix of that specification, the SAP blueprint objects and the case
// activities. Specs A and B are informative only and are never read here.
//
// Stored in system_settings.sap_process_blueprint[caseId] = { at, by, model, lang, lanes, stages, cut, edited_at }.
import { supabase } from "./supabase.js";
import { docLanguageFor } from "./specHours.js";
import { storedTestPlan, saveCaseDocument } from "./functionalTestPlan.js";

export const PROCESS_KEY = "sap_process_blueprint";

const parseNotes = v => { try { return typeof v === "string" ? JSON.parse(v) : (v ?? {}); } catch { return {}; } };
const clip = (s, n) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

// Rows of the "| TP-01 | scenario | data | expected | refs |" tables of a markdown specification.
export function parseScenarioRows(md) {
  const out = [], seen = new Set();
  for (const line of String(md ?? "").split("\n")) {
    const m = line.match(/^\s*\|\s*\**((?:TP|ESC|CP)-?\d+[a-z]?)\**\s*\|(.*)\|\s*$/i);
    if (!m) continue;
    const id = m[1].toUpperCase();
    if (seen.has(id)) continue;
    seen.add(id);
    const cells = m[2].split("|").map(c => c.trim());
    out.push({ id, title: clip(cells[0], 200), data: clip(cells[1], 300), expected: clip(cells[2], 300), refs: clip(cells[3], 200) });
  }
  return out;
}

// REQ → blueprint objects, from the traceability of the approved spec: reqCoverage[spec].items[].where names the
// objects by their number in the "Objetos técnicos" table ("objetos 10, 11") or by name.
export function requirementObjects(specText, covItems, objects) {
  const names = new Map(objects.map(o => [o.name.toUpperCase(), o.name]));
  const byNo = {};
  const sec = String(specText ?? "").split(/\n## /).find(x => /^\d+\.\s*Objetos/i.test(x)) ?? "";
  for (const line of sec.split("\n")) {
    const m = line.match(/^\|\s*(\d+)\s*\|([^|]*)\|/);
    if (!m) continue;
    byNo[m[1]] = [...new Set((m[2].toUpperCase().match(/[\/A-Z0-9_]{4,}/g) ?? []).map(t => names.get(t)).filter(Boolean))];
  }
  const out = {};
  for (const it of covItems ?? []) {
    if (!it?.id) continue;
    const where = String(it.where ?? "");
    const set = new Set();
    for (const m of where.matchAll(/objetos?\s+((?:\d+\s*(?:,|y|e)?\s*)+)/gi)) for (const n of m[1].match(/\d+/g) ?? []) (byNo[n] ?? []).forEach(x => set.add(x));
    for (const t of where.toUpperCase().match(/[\/A-Z0-9_]{4,}/g) ?? []) if (names.has(t)) set.add(names.get(t));
    out[String(it.id)] = { objects: [...set], status: String(it.status ?? ""), note: String(it.note ?? "") };
  }
  return out;
}

// Coverage of each requirement of a stage: covered when the spec designs it and the objects that implement it are built
// (its own traced objects; without them, the objects of the stage).
export function requirementStatus(id, stage, inp) {
  const tr = inp?.reqObjects?.[id];
  if (tr && ["missing", "not_covered", "uncovered", "open"].includes(tr.status)) return { covered: false, reason: "spec", pending: [] };
  const names = tr?.objects?.length ? tr.objects : (stage?.objects ?? []);
  const objs = names.map(n => inp.objects.find(o => o.name === n)).filter(Boolean);
  const pending = objs.filter(o => !DONE_OBJ.has(String(o.status))).map(o => o.name);
  return { covered: pending.length === 0, pending, traced: !!tr?.objects?.length, partial: tr?.status === "partial" };
}

export function storedProcess(settings, caseId) {
  return settings?.[PROCESS_KEY]?.[caseId] ?? null;
}

export async function loadProcessInputs(caseId, settings, uiLang) {
  const [{ data: spec }, { data: acts }] = await Promise.all([
    supabase.from("case_specifications").select("status, notes").eq("case_id", caseId).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("case_activities").select("id, task_no, title, status, phase, est_hours, superseded_at").eq("case_id", caseId),
  ]);
  const notes = parseNotes(spec?.notes);
  // Only the approved / final specification: A and B are informative.
  const specKey = notes.approvedSpec || notes.signoff?.specKey || (notes.specC ? "c" : notes.specD ? "d" : null);
  const specText = specKey ? String(notes[`spec${String(specKey).toUpperCase()}`] ?? "") : "";
  const requirements = (Array.isArray(notes.requirements) ? notes.requirements : [])
    .filter(r => r && r.id && String(r.status ?? "").toLowerCase() !== "out_of_scope")
    .map(r => ({ id: String(r.id), kind: String(r.kind ?? ""), text: clip(r.text, 400) }));
  // Every question with its answer; the open ones are what the AI links to the stages when the blueprint is generated.
  const allQuestions = (Array.isArray(notes.questions) ? notes.questions : []).filter(Boolean)
    .map((q, i) => {
      const answered = !!String(q.answer ?? "").trim() || String(q.status ?? "").toLowerCase() === "answered" || !!q.answered;
      return { id: String(q.id ?? `Q${i + 1}`), text: clip(q.text ?? q.question, 300), answered,
        answer: clip(q.answer, 400), answeredAt: answered ? (q.answered_at ?? q.answeredAt ?? q.at ?? null) : null };
    })
    .filter(q => q.text);
  const questions = allQuestions.filter(q => !q.answered);
  const scenarios = parseScenarioRows(specText);
  const objects = (settings?.sap_blueprint?.[caseId]?.objects ?? [])
    .filter(o => o?.name && o.status !== "skipped" && !o.obsolete && !o.mergedInto)
    .map(o => ({ id: o.id, name: o.name, type: o.type, status: o.status, description: clip(o.description, 300) }));
  const activities = (acts ?? []).filter(a => !a.superseded_at && a.status !== "cancelled")
    .sort((a, b) => (a.task_no ?? 0) - (b.task_no ?? 0))
    .map(a => ({ id: a.id, task_no: a.task_no, title: clip(a.title, 160), status: a.status, phase: a.phase, est_hours: a.est_hours }));
  // Scenario test plan of the case (functional tests) and the results the functional recorded on the report.
  const tp = storedTestPlan(settings, caseId);
  const planScenarios = (tp?.plan?.scenarios ?? []).filter(x => x?.id && x.title).map(x => ({
    id: String(x.id), title: clip(x.title, 200), expected: clip(x.expected, 400), test_data: clip(x.test_data, 300),
    requirements: (x.requirements ?? []).map(String), steps: (x.steps ?? []).map(t => clip(t, 200)).slice(0, 12) }));
  let report = null;
  if (planScenarios.length) {
    const { data: reps } = await supabase.from("tech_test_reports").select("status, test_results, created_at").eq("case_id", caseId)
      .neq("status", "revoked").order("created_at", { ascending: false }).limit(10);
    const rep = (reps ?? []).find(r => r.test_results?.items?.length) ?? null;
    if (rep) report = { name: rep.test_results.name ?? "", at: rep.test_results.at ?? null,
      items: Object.fromEntries((rep.test_results.items ?? []).map(it => [String(it.id), { result: it.result, comment: it.comment ?? "" }])) };
  }
  const reqObjects = requirementObjects(specText, notes.reqCoverage?.[specKey]?.items, objects);
  return { specKey, specText, requirements, questions, allQuestions, scenarios, objects, activities, planScenarios, reqObjects, planPhase: tp?.phase ?? null, report,
    lang: docLanguageFor(notes.docLang, settings, uiLang) };
}

export const DEFAULT_LANES = (es) => [
  { id: "user", name: es ? "Usuario / almacén" : "User / warehouse" },
  { id: "sap", name: "SAP TM" },
  { id: "cpi", name: "SAP CPI" },
  { id: "ext", name: "Planner Pro" },
];

export function processPrompt(inp, caseData, lanes) {
  const es = String(inp.lang ?? "es").startsWith("es");
  const spec = inp.specText.length > 60000 ? inp.specText.slice(0, 60000) + "\n…(truncated)" : inp.specText;
  return `Build the PROCESS BLUEPRINT (functional end-to-end flow) of an SAP development case, as swimlanes. Write every text in ${es ? "Spanish" : "English"}.

Case: ${caseData.code ?? ""} ${caseData.title ?? ""}

LANES (use exactly these ids): ${lanes.map(l => `${l.id} = ${l.name}`).join("; ")}.

Rules:
- 4 to 10 stages in business order, from the trigger of the process to its end (including the return / response flows).
- Each stage is one functional step a functional consultant recognises. Name it with business words, not object names.
- "lanes": the lane ids that take part in the stage; "steps": what happens in each lane in that stage (one short sentence each).
- Link the facts of the sources only: "requirements" = REQ ids, "objects" = exact object names from the list, "activities" = task numbers from the list, "scenarios" = scenario ids from the matrix. Every requirement, object and scenario should appear in at least one stage; leave out what does not belong to the flow (e.g. housekeeping objects).
- "standard": standard SAP elements used in the stage (transactions, apps, PPF, BOPF / business objects, standard tables, services) — only those the specification names or implies.
- "questions": open questions of the list that affect the stage (ids).
- "external": true when the stage happens mostly outside SAP.
- Do not invent systems, objects or requirements.

Answer only with JSON:
{"stages":[{"id":"S1","title":"…","summary":"…","lanes":["user","sap"],"steps":{"user":"…","sap":"…"},"requirements":["REQ-01"],"objects":["ZCL_…"],"activities":[12],"scenarios":["TP-01"],"standard":["…"],"questions":["Q1"],"external":false}]}

REQUIREMENTS (${inp.requirements.length}):
${inp.requirements.map(r => `${r.id} [${r.kind}] ${r.text}`).join("\n")}

BLUEPRINT OBJECTS (${inp.objects.length}):
${inp.objects.map(o => `${o.name} (${o.type}) — ${o.description}`).join("\n")}

PLAN ACTIVITIES:
${inp.activities.map(a => `#${a.task_no} [${a.phase ?? ""}] ${a.title}`).join("\n")}

TEST SCENARIOS:
${inp.scenarios.map(s => `${s.id} ${s.title} → ${s.expected} (${s.refs})`).join("\n") || "(none)"}

OPEN QUESTIONS:
${inp.questions.map(q => `${q.id} ${q.text}`).join("\n") || "(none)"}

APPROVED SPECIFICATION:
${spec}`;
}

// Loose JSON: the first object of the text, closed when the answer was cut.
export function parseLooseJson(text) {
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

const arr = v => (Array.isArray(v) ? v : v == null || v === "" ? [] : [v]);

// Keeps only the references that exist in the sources.
export function normalizeStages(stages, inp, lanes) {
  const laneIds = new Set(lanes.map(l => l.id));
  const reqIds = new Set(inp.requirements.map(r => r.id));
  const objNames = new Map(inp.objects.map(o => [o.name.toUpperCase(), o.name]));
  const taskNos = new Set(inp.activities.map(a => a.task_no));
  const scnIds = new Set(inp.scenarios.map(s => s.id));
  const qIds = new Set(inp.questions.map(q => q.id));
  return arr(stages).filter(s => s && s.title).map((s, i) => {
    const steps = {};
    for (const [k, v] of Object.entries(s.steps ?? {})) if (laneIds.has(k) && String(v ?? "").trim()) steps[k] = clip(v, 500);
    const sl = arr(s.lanes).filter(l => laneIds.has(l));
    return {
      id: String(s.id || `S${i + 1}`), title: clip(s.title, 120), summary: clip(s.summary, 800),
      lanes: [...new Set([...sl, ...Object.keys(steps)])], steps,
      requirements: [...new Set(arr(s.requirements).map(String).filter(r => reqIds.has(r)))],
      objects: [...new Set(arr(s.objects).map(o => objNames.get(String(o).toUpperCase())).filter(Boolean))],
      activities: [...new Set(arr(s.activities).map(n => Number(String(n).replace(/^#/, ""))).filter(n => taskNos.has(n)))],
      scenarios: [...new Set(arr(s.scenarios).map(x => String(x).toUpperCase()).filter(x => scnIds.has(x)))],
      standard: arr(s.standard).map(x => clip(x, 120)).filter(Boolean).slice(0, 12),
      questions: [...new Set(arr(s.questions).map(String).filter(q => qIds.has(q)))],
      external: !!s.external,
    };
  });
}

export async function generateProcessBlueprint({ caseData, settings, setSettingEntry, uiLang, model, callClaude, by }) {
  const inp = await loadProcessInputs(caseData.id, settings, uiLang);
  const es = String(inp.lang).startsWith("es");
  if (!inp.specText) throw new Error(es ? "El caso no tiene una especificación aprobada (C) de la cual partir." : "The case has no approved specification (C) to start from.");
  const prev = storedProcess(settings, caseData.id);
  const lanes = prev?.lanes?.length ? prev.lanes : DEFAULT_LANES(es);
  let stop = null;
  const args = { feature: "process_blueprint", model, caseId: caseData.id, projectId: caseData.project_id,
    system: "You are a senior SAP functional consultant. You describe the end-to-end business process of a development scope as swimlanes, using only the facts in the sources. Answer only with JSON.",
    messages: [{ role: "user", content: processPrompt(inp, caseData, lanes) }], max_tokens: 16000, onStop: r => { stop = r; } };
  const textOf = resp => typeof resp === "string" ? resp : (resp?.content ?? []).filter(b => b.type === "text").map(b => b.text).join("\n");
  let text = textOf(await callClaude(args));
  if (stop === "max_tokens") { args.max_tokens = 32000; stop = null; text = textOf(await callClaude(args)); }
  const out = parseLooseJson(text);
  const stages = normalizeStages(out?.stages, inp, lanes);
  if (!stages.length) throw new Error(es ? "La IA no devolvió etapas legibles. Intente de nuevo." : "The AI returned no readable stages. Try again.");
  const stored = { at: new Date().toISOString(), by: by ?? null, model: model ?? null, lang: inp.lang, specKey: inp.specKey, lanes, stages, cut: !!out?._cut };
  await setSettingEntry(PROCESS_KEY, caseData.id, stored);
  return { stored, inp };
}

export async function saveProcessBlueprint({ caseId, settings, setSettingEntry, patch, by }) {
  const prev = storedProcess(settings, caseId) ?? {};
  const next = { ...prev, ...patch, edited_at: new Date().toISOString(), edited_by: by ?? null };
  await setSettingEntry(PROCESS_KEY, caseId, next);
  return next;
}

// What of the scope is not placed in any stage.
export function processCoverage(stages, inp) {
  const used = k => new Set((stages ?? []).flatMap(s => s[k] ?? []));
  const r = used("requirements"), o = used("objects"), s = used("scenarios");
  return {
    requirements: inp.requirements.filter(x => !r.has(x.id)),
    objects: inp.objects.filter(x => !o.has(x.name)),
    scenarios: inp.scenarios.filter(x => !s.has(x.id)),
  };
}

const DONE_OBJ = new Set(["done", "applied", "verified"]);
const DONE_ACT = new Set(["completed", "done"]);

// Live progress of a stage from its objects and activities.
export function stageProgress(stage, inp) {
  const objs = (stage.objects ?? []).map(n => inp.objects.find(o => o.name === n)).filter(Boolean);
  const acts = (stage.activities ?? []).map(n => inp.activities.find(a => a.task_no === n)).filter(Boolean);
  const total = objs.length + acts.length;
  const done = objs.filter(o => DONE_OBJ.has(String(o.status))).length + acts.filter(a => DONE_ACT.has(String(a.status))).length;
  return { total, done, pct: total ? Math.round((done / total) * 100) : null, objs, acts };
}
export const isObjDone = o => DONE_OBJ.has(String(o?.status));
export const isActDone = a => DONE_ACT.has(String(a?.status));

// ── Phase 3: functional tests by stage and the document for the functional consultant ──────────────────────

export const RESULT_KEYS = ["ok", "fail", "blocked", "na"];
export const RESULT_LABEL = es => (es
  ? { ok: "Satisfactorio", fail: "No satisfactorio", blocked: "Bloqueado", na: "No probado" }
  : { ok: "Satisfactory", fail: "Not satisfactory", blocked: "Blocked", na: "Not tested" });

// Records the result of a scenario of the specification matrix (CP-xx / TP-xx) run from the Process tab.
export async function saveScenarioResult({ caseId, settings, setSettingEntry, scenarioId, result, comment, by, byName }) {
  const prev = storedProcess(settings, caseId) ?? {};
  const results = { ...(prev.results ?? {}) };
  if (!result) delete results[scenarioId];
  else results[scenarioId] = { result, comment: String(comment ?? "").slice(0, 1000), by: by ?? null, name: byName ?? "", at: new Date().toISOString() };
  await setSettingEntry(PROCESS_KEY, caseId, { ...prev, results });
  return results;
}

// Scenarios of the scenario test plan placed in the stage that shares the most requirements with them.
export function planScenariosByStage(stages, inp) {
  const out = (stages ?? []).map(() => []);
  for (const sc of inp?.planScenarios ?? []) {
    let best = -1, bestN = 0;
    (stages ?? []).forEach((st, i) => {
      const n = sc.requirements.filter(r => (st.requirements ?? []).includes(r)).length;
      if (n > bestN) { best = i; bestN = n; }
    });
    if (best >= 0) out[best].push(sc);
  }
  return out;
}

// Test status of a stage: spec scenarios with results recorded here, plan scenarios with the report results.
export function stageTests(stage, stored, planScns, inp) {
  const rows = [
    ...(stage.scenarios ?? []).map(id => {
      const s = inp?.scenarios?.find(x => x.id === id);
      const r = stored?.results?.[id];
      return { id, source: "spec", title: s?.title ?? "", data: s?.data ?? "", expected: s?.expected ?? "", dataStatus: s?.refs ?? "", result: r?.result ?? null, comment: r?.comment ?? "", name: r?.name ?? "", at: r?.at ?? null };
    }),
    ...(planScns ?? []).map(s => {
      const r = inp?.report?.items?.[s.id];
      return { id: s.id, source: "plan", title: s.title, data: s.test_data, expected: s.expected, steps: s.steps, result: r?.result ?? null, comment: r?.comment ?? "", name: r ? inp.report.name : "", at: r ? inp.report.at : null };
    }),
  ];
  const count = k => rows.filter(r => r.result === k).length;
  return { rows, total: rows.length, ok: count("ok"), fail: count("fail"), blocked: count("blocked"), run: rows.filter(r => r.result && r.result !== "na").length };
}

const cellMd = v => String(v ?? "").replace(/\|/g, "/").replace(/\s+/g, " ").trim();

// Markdown of the functional view: no hours, no internal statuses, no activities.
export function processDocMarkdown(stored, inp, { es = true, withResults = true } = {}) {
  const lanes = stored?.lanes ?? DEFAULT_LANES(es);
  const stages = stored?.stages ?? [];
  const byStage = planScenariosByStage(stages, inp);
  const RL = RESULT_LABEL(es);
  const md = [];
  md.push(`## 1. ${es ? "Objetivo" : "Purpose"}`,
    es ? "Este documento describe el proceso de punta a punta que cubre el desarrollo: las etapas, qué ocurre en cada sistema, qué requerimientos atiende cada etapa, qué elementos estándar y desarrollos intervienen, y con qué escenarios se prueba. Sirve de guía para ejecutar las pruebas funcionales por etapa."
       : "This document describes the end-to-end process covered by the development: its stages, what happens in each system, which requirements each stage serves, which standard elements and developments take part, and which scenarios test it. It is the guide to run the functional tests stage by stage.", "");
  md.push(`## 2. ${es ? "Vista general del proceso" : "Process overview"}`,
    `| # | ${es ? "Etapa" : "Stage"} | ${lanes.map(l => cellMd(l.name)).join(" | ")} |`, `|---|---|${lanes.map(() => "---").join("|")}|`);
  stages.forEach((s, i) => md.push(`| ${i + 1} | ${cellMd(s.title)}${s.external ? (es ? " (externo)" : " (external)") : ""} | ${lanes.map(l => cellMd(s.steps?.[l.id]) || "—").join(" | ")} |`));
  md.push("", `## 3. ${es ? "Detalle por etapa" : "Stage detail"}`);
  stages.forEach((s, i) => {
    md.push(`### ${i + 1}. ${cellMd(s.title)}`, cellMd(s.summary), "");
    for (const l of lanes) if (s.steps?.[l.id]) md.push(`- ${cellMd(l.name)}: ${cellMd(s.steps[l.id])}`);
    if ((s.requirements ?? []).length) {
      md.push("", `**${es ? "Requerimientos que cubre" : "Requirements covered"}**`);
      for (const id of s.requirements) md.push(`- ${id}: ${cellMd(inp.requirements.find(r => r.id === id)?.text)}`);
    }
    if ((s.standard ?? []).length) md.push("", `**${es ? "Elementos estándar SAP" : "SAP standard elements"}**`, ...s.standard.map(x => `- ${cellMd(x)}`));
    const objs = (s.objects ?? []).map(n => inp.objects.find(o => o.name === n)).filter(Boolean);
    if (objs.length) md.push("", `**${es ? "Desarrollos y configuración del caso" : "Developments and configuration of the case"}**`, ...objs.map(o => `- ${o.name} (${o.type})`));
    const t = stageTests(s, stored, byStage[i], inp);
    if (t.rows.length) {
      md.push("", `**${es ? "Escenarios de prueba" : "Test scenarios"}**`,
        `| ID | ${es ? "Escenario" : "Scenario"} | ${es ? "Datos" : "Data"} | ${es ? "Resultado esperado" : "Expected result"} | ${es ? "Resultado" : "Result"} |`, "|---|---|---|---|---|");
      for (const r of t.rows) md.push(`| ${r.id} | ${cellMd(r.title)} | ${cellMd(r.data) || "—"} | ${cellMd(r.expected)} | ${withResults && r.result ? RL[r.result] ?? r.result : ""} |`);
    }
    if ((s.questions ?? []).length) md.push("", `**${es ? "Puntos abiertos" : "Open points"}**`, ...s.questions.map(q => { const x = (inp.allQuestions ?? inp.questions).find(y => y.id === q);
      return `- ${q}: ${cellMd(x?.text)}${x?.answered ? ` — ${es ? "Respondida" : "Answered"}${x.answeredAt ? ` (${String(x.answeredAt).slice(0, 10)})` : ""}: ${cellMd(x.answer)}` : ""}`; }));
    md.push("");
  });
  const all = stages.flatMap((s, i) => stageTests(s, stored, byStage[i], inp).rows.map(r => ({ ...r, stage: i + 1 })));
  md.push(`## 4. ${es ? "Registro de ejecución de pruebas" : "Test execution log"}`,
    `| ${es ? "Etapa" : "Stage"} | ID | ${es ? "Escenario" : "Scenario"} | ${es ? "Quién probó" : "Tester"} | ${es ? "Fecha" : "Date"} | ${es ? "Resultado" : "Result"} | ${es ? "Observaciones" : "Observations"} |`, "|---|---|---|---|---|---|---|");
  for (const r of all) md.push(`| ${r.stage} | ${r.id} | ${cellMd(r.title).slice(0, 90)} | ${withResults ? cellMd(r.name) : ""} | ${withResults && r.at ? String(r.at).slice(0, 10) : ""} | ${withResults && r.result ? RL[r.result] ?? r.result : ""} | ${withResults ? cellMd(r.comment) : ""} |`);
  md.push("", `## ${es ? "Aprobación" : "Sign-off"}`,
    es ? "Consultor funcional: ____________________   Fecha: __________" : "Functional consultant: ____________________   Date: __________",
    es ? "Usuario clave / cliente: ____________________   Fecha: __________" : "Key user / customer: ____________________   Date: __________");
  const uniq = [...new Map(all.map(r => [r.source + r.id, r])).values()];
  return { markdown: md.join("\n"), scenarios: uniq.length, run: uniq.filter(r => r.result && r.result !== "na").length };
}

// Builds the HTML document for the functional consultant and saves it in the case documents.
export async function generateProcessDocument({ caseData, settings, uiLang, buildMarkdownHtmlDoc, withResults = true, save = true }) {
  const stored = storedProcess(settings, caseData.id);
  if (!stored?.stages?.length) throw new Error("No hay blueprint de proceso para este caso.");
  const inp = await loadProcessInputs(caseData.id, settings, uiLang);
  const es = String(stored.lang ?? inp.lang ?? "es").startsWith("es");
  const built = processDocMarkdown(stored, inp, { es, withResults });
  const date = new Date().toLocaleDateString(es ? "es" : "en-US", { year: "numeric", month: "long", day: "numeric" });
  const title = es ? "Blueprint del proceso y guía de pruebas funcionales" : "Process blueprint and functional test guide";
  const html = buildMarkdownHtmlDoc({
    eyebrow: es ? "CONSULTORÍA SAP — BLUEPRINT DEL PROCESO" : "SAP CONSULTING — PROCESS BLUEPRINT",
    title, caseTitle: caseData.title ?? "", date, accentRgb: [26, 75, 140],
    metaRows: [[es ? "Caso" : "Case", `${caseData.code ?? ""} ${caseData.title ?? ""}`.trim()], [es ? "Módulo SAP" : "SAP Module", caseData.area_sap ?? ""],
      [es ? "Etapas" : "Stages", String(stored.stages.length)], [es ? "Requerimientos" : "Requirements", String(inp.requirements.length)],
      [es ? "Escenarios de prueba" : "Test scenarios", `${built.scenarios}${withResults ? ` (${built.run} ${es ? "ejecutados" : "run"})` : ""}`],
      [es ? "Fecha" : "Date", date]],
    markdown: built.markdown,
  }).replace('<html lang="en">', `<html lang="${es ? "es" : "en"}">`);
  const safeName = (caseData.title ?? "Case").replace(/[^a-z0-9]/gi, "_");
  const file = new File([html], `Proceso_${safeName}_${new Date().toISOString().slice(0, 10)}.html`, { type: "text/html" });
  const url = save ? await saveCaseDocument(caseData.id, file, es ? `${title} (${stored.stages.length} etapas, ${built.scenarios} escenarios)` : `${title} (${stored.stages.length} stages, ${built.scenarios} scenarios)`) : null;
  return { html, url, file, built };
}
