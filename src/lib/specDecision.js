// Customer decision after the technical tests (tech_test_reports, status 'decided'): the alternative the customer
// chose becomes the basis of the regenerated specification. Its read-only investigation in SAP (the exact objects
// and extension point of the chosen alternative) is stored in system_settings.sap_tech_tests[caseId].decision_investigation
// and both go into the compiled context of the spec (and so into the analysis and the generation).
import { supabase } from "./supabase.js";
import { UI_LAYER_RULE } from "./moduleHints.js";

export const DECISION_INVESTIGATION_KEY = "decision_investigation";

// Latest decided report of the case, with the chosen alternative and the stored investigation for it.
export async function loadSpecDecision(caseId, settings) {
  if (!caseId) return null;
  const { data } = await supabase.from("tech_test_reports").select("id, content, decision, decided_at")
    .eq("case_id", caseId).eq("status", "decided").order("decided_at", { ascending: false }).limit(1).maybeSingle();
  if (!data?.decision) return null;
  const alts = data.content?.alternatives ?? [];
  const chosen = alts.find(a => a.id === data.decision.alternative_id) ?? { title: data.decision.title };
  const inv = settings?.sap_tech_tests?.[caseId]?.[DECISION_INVESTIGATION_KEY] ?? null;
  return {
    id: data.id, decidedAt: data.decided_at, by: data.decision.name ?? null, comment: data.decision.comment ?? "",
    chosen, others: alts.filter(a => a !== chosen), discarded: data.content?.discarded ?? [],
    headline: data.content?.headline ?? "",
    investigation: inv && inv.report_id === data.id ? inv : null,
  };
}

// Block of the compiled context (and so of the analysis and the spec prompts).
export function decisionContextBlock(dec) {
  if (!dec) return "";
  const lines = [
    "",
    "CUSTOMER DECISION AFTER THE TECHNICAL TESTS — it OVERRIDES the approach of the previous specification and of the customer documents:",
    `- The customer chose (${String(dec.decidedAt ?? "").slice(0, 10)}${dec.by ? `, ${dec.by}` : ""}): ${dec.chosen.title}${dec.chosen.description ? ` — ${dec.chosen.description}` : ""}`,
    dec.chosen.clean_core ? `- Clean Core of the chosen alternative: ${dec.chosen.clean_core}${/^no/i.test(dec.chosen.clean_core) ? " (record the Clean Core exception and its justification in the spec)" : ""}` : null,
    dec.chosen.evidence ? `- Evidence in the system: ${dec.chosen.evidence}` : null,
    dec.comment ? `- Customer comment: ${dec.comment}` : null,
    dec.headline ? `- Why the previous solution did not work: ${dec.headline}` : null,
  ];
  const rejected = [...dec.others.map(a => ({ title: a.title, reason: "not chosen by the customer" })), ...dec.discarded];
  if (rejected.length) lines.push(`- Do NOT use these approaches: ${rejected.map(d => `${d.title}${d.reason ? ` (${d.reason})` : ""}`).join("; ")}.`);
  const inv = dec.investigation;
  if (inv) {
    lines.push(`- Read-only investigation of the chosen alternative in SAP (${String(inv.at ?? "").slice(0, 16).replace("T", " ")}): ${inv.summary ?? ""}`);
    const called = inv.runtime ? "yes (CONFIRMED AT RUNTIME by the consultant)" : inv.called;
    if (inv.extension_point) lines.push(`  Extension point: ${inv.extension_point}${called ? ` · executed by the standard: ${called}` : ""}${inv.clean_core ? ` · Clean Core: ${inv.clean_core}` : ""}`);
    if (inv.runtime) lines.push(`  Runtime confirmation (${String(inv.runtime.at ?? "").slice(0, 10)}${inv.runtime.by ? `, ${inv.runtime.by}` : ""}): ${inv.runtime.note} — this is a FACT: do not mark it as unverified.`);
    for (const o of inv.objects ?? []) {
      lines.push(`  · ${o.action ?? "?"} ${o.name} (${o.type ?? "?"}): ${o.purpose ?? ""}${o.evidence ? ` [evidence: ${o.evidence}]` : ""}`);
    }
    if (inv.inputs) lines.push(`  Input data: ${inv.inputs}`);
    if ((inv.risks ?? []).length) lines.push(`  Open points: ${inv.risks.join("; ")}`);
  }
  lines.push(`- Customer answers (Q-xx) given before this decision that assume a rejected approach (e.g. how or when the value is written by a discarded BAdI) are SUPERSEDED by this decision; answers about scope, data, formats and tests still apply. When an answer conflicts with the chosen alternative, follow the decision and list the conflict in the open points.`);
  lines.push("- The specification must describe ONLY the chosen alternative: its objects (with the Action New / Modify / Reuse / Remove), the extension point, the logic and the tests. The objects of the previous solution that the chosen alternative does not use are listed with Action \"Remove\" (cleanup before the transport).");
  return lines.filter(l => l !== null).join("\n");
}

// Prompt of the read-only investigation of the chosen alternative.
export function decisionInvestigationPrompt(dec, caseData, { instructions = "", previousObjects = [], maxCalls = 40, moduleHints = "", uiRule = UI_LAYER_RULE } = {}) {
  return `INVESTIGATE, in the live SAP system and with READ-ONLY tools only (runQuery / tableContents / searchObject / objectStructure / getObjectSource / syntaxCheck / ddicElement; never create, change, lock or activate anything; at most ${maxCalls} tool calls), HOW TO BUILD the alternative the customer chose for this case, so the specification can be regenerated on facts.

Case: ${caseData.title ?? ""}
${caseData.description ? `Case description: ${String(caseData.description).slice(0, 1500)}\n` : ""}
CHOSEN ALTERNATIVE: ${dec.chosen.title}${dec.chosen.description ? `\n${dec.chosen.description}` : ""}${dec.chosen.evidence ? `\nEvidence so far: ${dec.chosen.evidence}` : ""}
${dec.comment ? `Customer comment: ${dec.comment}\n` : ""}${previousObjects.length ? `OBJECTS OF THE PREVIOUS SOLUTION (already in the system; say for each one whether the chosen alternative reuses it, modifies it or it must be removed):\n${previousObjects.map(o => `- ${o.name} (${o.type})${o.description ? `: ${String(o.description).slice(0, 160)}` : ""}`).join("\n")}\n` : ""}${moduleHints}${instructions.trim() ? `\nCONSULTANT INSTRUCTIONS (follow them; claims in them are to be CHECKED, not trusted):\n${instructions.trim()}\n` : ""}
Find and VERIFY, with the query that showed each fact:
1. The exact extension point of the chosen alternative (BAdI, enhancement spot, feeder / UI class method, BOPF determination…): its name, whether it is released (ARS_W_API_STATE) and whether the standard really executes it for this case (read the calling code; a call that is commented out means it is NOT executed).
2. The objects to build or change (name proposals in the customer namespace, following the names of the previous solution), and for the previous objects whether they are reused, modified or removed.
3. The input data available at that point and how the result is derived (tables / CDS / fields).
4. The Clean Core level of the approach and what must still be confirmed (open points, manual checks).
Rules:
- The customer already chose this alternative${/^no/i.test(String(dec.chosen.clean_core ?? "")) ? " knowing it is NOT Clean Core (an approved exception)" : ""}. Do not conclude that it cannot be built only because no RELEASED extension point exists: when the alternative is an exception (Post-Exit, implicit enhancement, modification of a standard method's result), find the exact standard class and method where it goes (the method that fills the data the requirement needs), check that the method can take an implicit enhancement (not a kernel / SAP-internal module) and report it as the extension point with clean_core "No". Say it cannot be built only when no such point exists at all.
- Keep the objects the chosen alternative still needs (e.g. custom fields that are the columns shown on screen are Reuse, even when their value is no longer stored). Mark Remove only what the chosen alternative really does not use.
- Leave out what the specification puts out of scope.
- ${uiRule}
Never invent a name: list only what the tools returned; if something could not be read, say which query failed.

Answer ONLY with JSON:
{"summary":"3-5 sentences: how the chosen alternative is built and whether it will run","extension_point":"name and kind","called":"yes"|"no"|"unknown","clean_core":"Nivel 1"|"Nivel 2"|"Nivel 3"|"No","objects":[{"name":"","type":"","action":"New"|"Modify"|"Reuse"|"Remove","purpose":"","evidence":""}],"inputs":"input data and derivation","risks":["open point"]}`;
}

export function parseDecisionInvestigation(text) {
  const m = String(text ?? "").match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const o = JSON.parse(m[0]);
    return {
      summary: String(o.summary ?? ""), extension_point: String(o.extension_point ?? ""), called: String(o.called ?? ""),
      clean_core: String(o.clean_core ?? ""), inputs: String(o.inputs ?? ""),
      objects: (Array.isArray(o.objects) ? o.objects : []).slice(0, 30).map(x => ({ name: String(x.name ?? ""), type: String(x.type ?? ""), action: String(x.action ?? ""), purpose: String(x.purpose ?? ""), evidence: String(x.evidence ?? "") })).filter(x => x.name),
      risks: (Array.isArray(o.risks) ? o.risks : []).map(String).slice(0, 12),
    };
  } catch { return null; }
}

// Part of the analysis freshness key: a new decision or a new investigation makes the analysis outdated.
export const decisionHashPart = dec => (dec ? `\ndecision:${dec.id}:${dec.investigation?.at ?? ""}:${dec.investigation?.runtime?.at ?? ""}` : "");
