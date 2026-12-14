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
  const questions = (Array.isArray(notes.questions) ? notes.questions : [])
    .filter(q => q && !q.answer && String(q.status ?? "").toLowerCase() !== "answered" && !q.answered)
    .map((q, i) => ({ id: String(q.id ?? `Q${i + 1}`), text: clip(q.text ?? q.question, 300) }))
    .filter(q => q.text);
  const scenarios = parseScenarioRows(specText);
  const objects = (settings?.sap_blueprint?.[caseId]?.objects ?? [])
    .filter(o => o?.name && o.status !== "skipped" && !o.obsolete && !o.mergedInto)
    .map(o => ({ id: o.id, name: o.name, type: o.type, status: o.status, description: clip(o.description, 300) }));
  const activities = (acts ?? []).filter(a => !a.superseded_at && a.status !== "cancelled")
    .sort((a, b) => (a.task_no ?? 0) - (b.task_no ?? 0))
    .map(a => ({ id: a.id, task_no: a.task_no, title: clip(a.title, 160), status: a.status, phase: a.phase, est_hours: a.est_hours }));
  return { specKey, specText, requirements, questions, scenarios, objects, activities, lang: docLanguageFor(notes.docLang, settings, uiLang) };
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
