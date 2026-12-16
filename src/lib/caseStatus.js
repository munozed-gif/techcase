// Case → Status: the milestones that matter to the customer (outside the activity plan), the progress per phase of
// the plan, and the case status report sent to the customer like the other reports (/case-hours/:token): the hours of
// the approved proposal against the billable hours logged (never the plan's internal estimate, never amounts).
// Numbers come from the platform, never from the AI.
import { DEFAULT_ACTIVITY_PHASES } from "./businessConstants.js";
import { supabase } from "./supabase.js";
import { buildEmailHtml } from "./utils.js";
import { buildProposalHtml, specHoursFromNotes, preliminaryInfo } from "./proposals.js";
import { compliesFlag } from "./customerSpec.js";

const esc = s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const r1 = n => Math.round((Number(n) || 0) * 10) / 10;
const fmtD = (d, es) => { if (!d) return ""; try { return new Date(String(d).length === 10 ? `${d}T12:00:00` : d).toLocaleDateString(es ? "es" : "en", { day: "numeric", month: "short", year: "numeric" }); } catch { return String(d); } };
const parse = n => { if (!n) return {}; if (typeof n === "object") return n; try { return JSON.parse(n); } catch { return {}; } };
const DONE = ["completed", "closed", "approved", "resolved", "terminated"];

/** Everything the milestones need that the case screen does not load already. */
export async function loadCaseStatusData(caseId) {
  const safe = p => p.then(r => r.data ?? null).catch(() => null);
  const [spec, cc, ql, tr, props, asg] = await Promise.all([
    safe(supabase.from("case_specifications").select("status, notes, updated_at, created_at, approved_at").eq("case_id", caseId).order("created_at", { ascending: false }).limit(1).maybeSingle()),
    safe(supabase.from("clean_core_links").select("status, report, sent_at, decided_at, customer_name, created_at").eq("case_id", caseId).neq("status", "revoked").order("created_at", { ascending: false }).limit(1).maybeSingle()),
    safe(supabase.from("spec_question_links").select("status, questions, sent_at, answered_at, customer_name, created_at").eq("case_id", caseId).neq("status", "revoked").order("created_at", { ascending: false }).limit(1).maybeSingle()),
    safe(supabase.from("tech_test_reports").select("status, decision, sent_at, decided_at, created_at").eq("case_id", caseId).neq("status", "revoked").order("created_at", { ascending: false }).limit(1).maybeSingle()),
    safe(supabase.from("project_proposals").select("title, status, sent_at, decided_at, case_ids, totals").contains("case_ids", [caseId]).not("status", "in", "(draft,superseded)").order("created_at", { ascending: false }).limit(1)),
    safe(supabase.from("case_assignments").select("is_active, assigned_at, users:consultant_id(full_name)").eq("case_id", caseId)),
  ]);
  const proposal = (props ?? [])[0] ?? null;
  return { spec, cc, ql, tr, proposal, assignments: asg ?? [], approvedHours: approvedHoursOf(proposal, caseId) };
}

/** Arena hours of the case in the proposal sent to the customer (what the customer approved), or null. */
export function approvedHoursOf(proposal, caseId) {
  const h = Number(proposal?.totals?.cases?.[caseId]?.hoursArena);
  return proposal && proposal.status !== "rejected" && h > 0 ? h : null;
}

/**
 * Milestones for the customer, in the order the case lives them. Each row: { key, label, status, pill, detail }
 * status: ok | warning | pending | error (same look as the compiled-context pipeline).
 */
/** Clean Core result to show: notes.cleanCoreImplemented (what is implemented) when it is newer than notes.cleanCoreCheck. */
export function latestCleanCore(notes) {
  const imp = notes?.cleanCoreImplemented, chk = notes?.cleanCoreCheck;
  return imp?.level && String(imp.at ?? "") >= String(chk?.at ?? "") ? imp : chk ?? null;
}
export function caseMilestones({ caseData, data, activities = [], blueprint = [], transports = [], testPlan = null, lang = "es", stageLabel }) {
  const es = lang === "es";
  const L = (en, sp) => (es ? sp : en);
  const rows = [];
  const notes = parse(data?.spec?.notes);
  // 1 · Clean Core
  {
    // The most recent result: the level of what is implemented (SAP review of the solution) once it is newer than the
    // verification of the request; a report already sent to the customer keeps its own level.
    const link = data?.cc, chk = latestCleanCore(notes);
    const sent = link?.sent_at ? link.report : null;
    const level = sent?.level ?? chk?.level ?? link?.report?.level;
    const ok = compliesFlag(sent?.complies ?? chk?.complies ?? link?.report?.complies);
    rows.push(!level ? { key: "clean_core", label: L("Clean Core report", "Informe Clean Core"), status: "pending", pill: L("Not run", "Sin ejecutar"), detail: "" }
      : { key: "clean_core", label: L("Clean Core report", "Informe Clean Core"),
          status: link?.status === "accepted" ? "ok" : link?.sent_at ? "warning" : "ok",
          pill: link?.status === "accepted" ? L("Accepted", "Aceptado") : link?.sent_at ? L("Waiting for acceptance", "Esperando aceptación") : L("Verified", "Verificado"),
          detail: `${L("Level", "Nivel")} ${level}${ok === true ? ` · ${L("meets the requested level", "cumple el nivel solicitado")}` : ok === false ? ` · ${L("does not meet the requested level", "no cumple el nivel solicitado")}` : ""}${link?.status === "accepted" ? ` · ${L("accepted by", "aceptado por")} ${link.customer_name ?? ""} ${fmtD(link.decided_at, es)}` : link?.sent_at ? ` · ${L("sent", "enviado")} ${fmtD(link.sent_at, es)}` : ""}` });
  }
  // 2 · Questions to the customer
  {
    const q = data?.ql, pre = preliminaryInfo(notes);
    const n = (q?.questions ?? []).length;
    if (q || pre.open.length || pre.answered) rows.push({ key: "questions", label: L("Questions to the customer", "Preguntas al cliente"),
      status: q?.status === "answered" || (!pre.open.length && pre.answered) ? "ok" : q?.sent_at ? "warning" : "pending",
      pill: q?.status === "answered" || (!pre.open.length && pre.answered) ? L("Answered", "Respondidas") : q?.sent_at ? L("Waiting for answers", "Esperando respuestas") : L("Not sent", "Sin enviar"),
      detail: q?.status === "answered" ? `${n} ${L("answered by", "respondidas por")} ${q.customer_name ?? ""} ${fmtD(q.answered_at, es)}`
        : !pre.open.length && pre.answered ? `${pre.answered} ${L("answered", "respondidas")}`
        : q?.sent_at ? `${n} ${L("questions sent", "preguntas enviadas")} ${fmtD(q.sent_at, es)}` : `${pre.open.length} ${L("open", "abiertas")} · ${pre.answered} ${L("answered", "respondidas")}` });
  }
  // 3 · Estimate: hours only (no amounts). Once there is a proposal, the hours of the case in it (what the customer
  // approved), not the current estimate of the specification.
  {
    const ap = data?.approvedHours ?? approvedHoursOf(data?.proposal, caseData?.id);
    const h = ap ? null : specHoursFromNotes(notes);
    const fmtH = n => r1(n).toLocaleString(es ? "es" : "en");
    rows.push(ap ? { key: "estimate", label: L("Time estimate", "Estimación de tiempo"), status: "ok", pill: L("Approved", "Aprobada"),
        detail: `${fmtH(ap)} h ${L("in the approved proposal", "en la propuesta aprobada")}` }
      : h ? { key: "estimate", label: L("Time estimate", "Estimación de tiempo"), status: "ok", pill: L("Estimated", "Estimado"), detail: `${fmtH(h.arena)} h` }
      : { key: "estimate", label: L("Time estimate", "Estimación de tiempo"), status: "pending", pill: L("Not estimated", "Sin estimar"), detail: "" });
  }
  // 4 · Proposal
  if (data?.proposal) {
    const p = data.proposal;
    const st = caseData?.status === "proposal_pending" ? "warning" : ["accepted"].includes(p.status) || !["open", "estimated", "proposal_pending"].includes(caseData?.status) ? "ok" : p.status === "rejected" ? "error" : "warning";
    rows.push({ key: "proposal", label: L("Proposal", "Propuesta"), status: st,
      pill: st === "ok" ? L("Approved", "Aprobada") : st === "error" ? L("Rejected", "Rechazada") : L("Waiting for decision", "Esperando decisión"),
      detail: `${p.title}${p.sent_at ? ` · ${L("sent", "enviada")} ${fmtD(p.sent_at, es)}` : ""}` });
  }
  // 5 · Consultant
  {
    const act = (data?.assignments ?? []).filter(a => a.is_active !== false);
    rows.push(act.length ? { key: "consultant", label: L("Consultant assigned", "Asignación del consultor"), status: "ok", pill: L("Assigned", "Asignado"),
        detail: act.map(a => a.users?.full_name).filter(Boolean).join(", ") }
      : { key: "consultant", label: L("Consultant assigned", "Asignación del consultor"), status: "pending", pill: L("Not assigned", "Sin asignar"), detail: "" });
  }
  // 6 · Specification
  {
    const s = data?.spec;
    rows.push(!s ? { key: "spec", label: L("Specification", "Especificación"), status: "pending", pill: L("Not generated", "Sin generar"), detail: "" }
      : { key: "spec", label: L("Specification", "Especificación"), status: s.status === "approved" ? "ok" : "warning",
          pill: s.status === "approved" ? L("Approved", "Aprobada") : s.status === "pending_review" || s.status === "submitted" ? L("In review", "En revisión") : L("Generated · draft", "Generada · borrador"),
          detail: s.status === "approved" ? `${L("approved", "aprobada")} ${fmtD(s.approved_at || s.updated_at, es)}` : `${L("updated", "actualizada")} ${fmtD(s.updated_at || s.created_at, es)}` });
  }
  // 7 · SAP implementation
  {
    // Objects to build (reused and skipped ones are not missing).
    const objs = (blueprint ?? []).filter(o => o && !["reuse", "use"].includes(o.action) && o.status !== "skipped");
    const done = objs.filter(o => o.status === "done").length;
    rows.push(!objs.length ? { key: "sap", label: L("SAP implementation", "Implementación SAP"), status: "pending", pill: L("Not started", "Sin iniciar"), detail: "" }
      : { key: "sap", label: L("SAP implementation", "Implementación SAP"), status: done === objs.length ? "ok" : "warning",
          pill: done === objs.length ? L("Complete", "Completa") : L("In progress", "En curso"),
          detail: `${done} ${L("of", "de")} ${objs.length} ${L("objects created", "objetos creados")} · ${objs.length - done} ${objs.length - done === 1 ? L("missing", "faltante") : L("missing", "faltantes")}` });
  }
  // 8 · Transports
  if ((transports ?? []).length) {
    const rel = transports.filter(t => t.released_at).length, qa = transports.filter(t => t.qa_imported_at).length, prd = transports.filter(t => t.prd_imported_at).length;
    rows.push({ key: "transports", label: L("Transports", "Transportes"), status: prd === transports.length ? "ok" : "warning",
      pill: prd === transports.length ? L("In production", "En producción") : qa ? L("In QA", "En QA") : rel ? L("Released", "Liberadas") : L("Open", "Abiertas"),
      detail: `${transports.length} ${L("orders", "órdenes")} · ${rel} ${L("released", "liberadas")} · ${qa} QA · ${prd} ${L("production", "producción")}` });
  }
  // 9 · Technical tests report
  {
    const t = data?.tr;
    if (t) rows.push({ key: "tech_report", label: L("Technical tests report", "Informe de pruebas técnicas"),
      status: t.status === "decided" ? "ok" : t.status === "sent" ? "warning" : "pending",
      pill: t.status === "decided" ? L("Decided", "Decidido") : t.status === "sent" ? L("Waiting for the customer", "Esperando al cliente") : L("Draft", "Borrador"),
      detail: t.status === "decided" ? `${L("decided", "decidido")} ${fmtD(t.decided_at, es)}` : t.sent_at ? `${L("sent", "enviado")} ${fmtD(t.sent_at, es)}` : "" });
    else rows.push({ key: "tech_report", label: L("Technical tests report", "Informe de pruebas técnicas"), status: "pending", pill: L("Not sent", "Sin enviar"), detail: "" });
  }
  // 10 · Test scenarios (functional / user)
  {
    const sc = (activities ?? []).filter(a => a.test_scenario && a.status !== "cancelled" && a.status !== "superseded");
    const total = sc.length || (testPlan?.plan?.scenarios ?? []).length;
    const passed = sc.filter(a => a.test_outcome === "passed").length, adj = sc.filter(a => a.test_outcome === "needs_adjustment").length;
    const doneN = passed + adj;
    rows.push(!total ? { key: "scenarios", label: L("Test scenarios", "Escenarios de prueba"), status: "pending", pill: L("No plan", "Sin plan"), detail: "" }
      : { key: "scenarios", label: L("Test scenarios", "Escenarios de prueba"), status: doneN >= total && !adj ? "ok" : adj ? "error" : doneN ? "warning" : "warning",
          pill: doneN >= total && !adj ? L("Passed", "Satisfactorias") : adj ? L("Need adjustment", "Requieren ajuste") : doneN ? L("In progress", "En curso") : L("Sent", "Enviados"),
          detail: `${doneN} ${L("of", "de")} ${total} ${L("completed", "completados")}${passed ? ` · ${passed} ${L("passed", "satisfactorios")}` : ""}${adj ? ` · ${adj} ${L("need adjustment", "requieren ajuste")}` : ""}${sc.some(a => a.customer_run) ? ` · ${L("run by the customer", "los ejecuta el cliente")}` : ""}` });
  }
  // 11 · Case closed
  {
    const st = caseData?.status;
    rows.push({ key: "closed", label: L("Case completed", "Caso completado"), status: DONE.includes(st) ? "ok" : st === "cancelled" ? "error" : "pending",
      pill: DONE.includes(st) ? L("Completed", "Completado") : st === "cancelled" ? L("Cancelled", "Cancelado") : (stageLabel?.(st) ?? st),
      detail: DONE.includes(st) ? "" : `${L("Current status", "Estatus actual")}: ${stageLabel?.(st) ?? st}` });
  }
  return rows;
}

/** Progress per phase of the plan: customer tests count by their result, the rest by the hours worked against the estimate. */
export function phaseProgress({ activities = [], allActivities = null, timeEntries = [], phases = [], labelOf }) {
  const acts = activities.filter(a => a.status !== "cancelled" && a.status !== "superseded");
  const loggedOf = a => timeEntries.filter(e => e.activity_id === a.id).reduce((s, e) => s + (Number(e.hours) || 0), 0);
  const billableOf = a => timeEntries.filter(e => e.activity_id === a.id && e.is_billable !== false).reduce((s, e) => s + (Number(e.hours) || 0), 0);
  // Activities of a previous version of the plan (or cancelled later) with billable hours logged: the work was done and
  // billed, so they count in their phase like the current plan's — their estimate, their hours and their progress.
  const every = (allActivities ?? activities).filter(a => !a.customer_run);
  const currentIds = new Set(acts.map(a => a.id));
  const prev = every.filter(a => !currentIds.has(a.id) && (a.status === "cancelled" || a.status === "superseded") && billableOf(a) > 0)
    .map(a => ({ ...a, previous: true }));
  const byNo = (x, y) => (Number(x.task_no) || 0) - (Number(y.task_no) || 0);
  const pctOf = a => {
    if (a.customer_run) return a.test_outcome || a.status === "completed" ? 100 : 0;
    if (a.previous) return a.est_hours > 0 ? Math.min(100, Math.round((billableOf(a) / a.est_hours) * 100)) : 100;
    // Only the hours worked (billable or not) against the estimate; completed = 100 %. The manual % does not count.
    if (a.status === "completed") return 100;
    if (a.hours_pct != null) return Math.min(100, Math.round(Number(a.hours_pct) || 0));   // computed by the server (customer link)
    return a.est_hours > 0 ? Math.min(100, Math.round((loggedOf(a) / a.est_hours) * 100)) : 0;
  };
  const weight = a => (a.customer_run ? 1 : (Number(a.est_hours) || 1));
  const avg = list => (list.length ? Math.round(list.reduce((s, a) => s + pctOf(a) * weight(a), 0) / list.reduce((s, a) => s + weight(a), 0)) : 0);
  const out = phases.map(ph => {
    const pa = [...prev.filter(a => a.phase === ph.key).sort(byNo), ...acts.filter(a => a.phase === ph.key).sort(byNo)];
    if (!pa.length) return null;
    const customer = pa.every(a => a.customer_run);
    const billable = pa.filter(a => !a.customer_run);
    return { key: ph.key, label: labelOf?.(ph) ?? ph.label, color: ph.color, pct: avg(pa), count: pa.length, done: pa.filter(a => pctOf(a) === 100).length,
      estHours: r1(billable.reduce((s, a) => s + (Number(a.est_hours) || 0), 0)), hours: r1(billable.reduce((s, a) => s + billableOf(a), 0)),
      worked: r1(billable.reduce((s, a) => s + loggedOf(a), 0)), customer,
      // Detail per activity: first the previous plan's, then the current plan's, each in their order.
      items: pa.map(a => ({ id: a.id, no: a.task_no ?? null, title: a.title, status: a.status, previous: !!a.previous, customer: !!a.customer_run,
        outcome: a.test_outcome ?? null, pct: pctOf(a), estHours: a.customer_run ? null : r1(Number(a.est_hours) || 0), hours: a.customer_run ? null : r1(billableOf(a)),
        worked: a.customer_run ? null : r1(loggedOf(a)) })) };
  }).filter(Boolean);
  const plan = [...prev, ...acts.filter(a => !a.customer_run)];
  return { phases: out, overall: avg(plan), estHours: r1(plan.reduce((s, a) => s + (Number(a.est_hours) || 0), 0)),
    hours: r1(plan.reduce((s, a) => s + billableOf(a), 0)), worked: r1(plan.reduce((s, a) => s + loggedOf(a), 0)) };
}

/** Hours shown to the customer: the approved proposal's when there is one, else the plan's estimate. */
export const customerHours = (progress, approvedHours) => (Number(approvedHours) > 0 ? r1(approvedHours) : progress.estHours);

/** Formal document of the case status report. */
export function caseHoursDocumentHtml({ caseData, milestones, progress, activities, lang = "es", note = "", preparedBy, customer, project, approvedHours = null }) {
  const es = lang === "es";
  const L = (en, sp) => (es ? sp : en);
  const md = [];
  const est = customerHours(progress, approvedHours);
  const estLabel = Number(approvedHours) > 0 ? L("approved", "aprobadas") : L("estimated", "estimadas");
  md.push(`## ${L("Summary", "Resumen")}`);
  if (note?.trim()) md.push(note.trim(), "");
  md.push(L(`Overall progress **${progress.overall}%** · **${progress.hours} h** logged of **${est} h** ${estLabel}.`,
            `Avance general **${progress.overall} %** · **${progress.hours} h** registradas de **${est} h** ${estLabel}.`), "");
  md.push(`## ${L("Milestones", "Hitos del caso")}`, `| ${L("Milestone", "Hito")} | ${L("Status", "Estatus")} | ${L("Detail", "Detalle")} |`, "|---|---|---|");
  for (const m of milestones) md.push(`| ${m.label} | ${m.pill ?? ""} | ${String(m.detail ?? "").replace(/\|/g, "/")} |`);
  // Same content as the customer link: the progress per phase with the detail of its activities (previous plan
  // first), then the test scenarios the customer runs. No time-entry log.
  const cell = x => String(x ?? "").replace(/\|/g, "/");
  const outcomeText = o => (o === "passed" ? L("Passed", "Satisfactoria") : o === "needs_adjustment" ? L("Needs adjustment", "Requiere ajuste") : L("Pending", "Pendiente"));
  md.push("", `## ${L("Progress per phase", "Avance por fase")}`, `| ${L("Phase", "Fase")} | ${L("Progress", "Avance")} | ${L("Activities", "Actividades")} | ${L("Hours", "Horas")} |`, "|---|---|---|---|");
  // Per phase and activity only the billable hours logged: the estimate is the approved total, not the plan's split.
  for (const p of progress.phases) md.push(`| ${cell(p.label)} | ${p.pct} % | ${p.done}/${p.count} | ${p.customer ? L("your team", "su equipo") : `${p.hours} h`} |`);
  md.push(`| **Total** | **${progress.overall} %** | | **${progress.hours} / ${est} h** |`);
  for (const p of progress.phases.filter(x => !x.customer && (x.items?.length ?? 0) > 0)) {
    md.push("", `### ${cell(p.label)} · ${p.pct} %`, `| # | ${L("Activity", "Actividad")} | ${L("Progress", "Avance")} | ${L("Hours", "Horas")} |`, "|---|---|---|---|");
    for (const it of p.items) md.push(`| ${it.no ?? ""} | ${cell(it.title)}${it.previous ? ` (${L("previous plan", "plan anterior")})` : ""} | ${it.customer ? outcomeText(it.outcome) : `${it.pct ?? 0} %`} | ${it.customer ? "—" : `${it.hours ?? 0} h`} |`);
  }
  const live = x => x.status !== "cancelled" && x.status !== "superseded";
  const ct = activities.filter(x => x.customer_run && !x.basis_task && live(x));
  const bt = activities.filter(x => x.customer_run && x.basis_task && live(x));
  if (bt.length) {
    md.push("", `## ${L("Basis activities of your team", "Actividades Basis de su equipo")} · ${bt.filter(a => a.test_outcome === "passed").length}/${bt.length}`,
      L("Done by your Basis team: no hours; we verify them.", "Las realiza su equipo Basis: sin horas; nosotros las verificamos."), "",
      `| ${L("Activity", "Actividad")} | ${L("Verification", "Verificación")} |`, "|---|---|");
    for (const a of bt) md.push(`| ${cell(a.title)} | ${a.test_outcome === "passed" ? L("Verified", "Verificada") : a.test_outcome === "needs_adjustment" ? L("Needs correction", "Requiere corrección") : L("Pending", "Pendiente")} |`);
  }
  if (ct.length) {
    md.push("", `## ${L("Test scenarios", "Escenarios de prueba")} · ${ct.filter(a => a.test_outcome === "passed").length}/${ct.length}`,
      L("Scenarios your team runs: no hours, only their result.", "Escenarios que ejecuta su equipo: sin horas, solo su resultado."), "",
      `| ${L("Scenario", "Escenario")} | ${L("Result", "Resultado")} |`, "|---|---|");
    for (const a of ct) md.push(`| ${cell(a.title)} | ${outcomeText(a.test_outcome)} |`);
  }
  return buildProposalHtml({
    lang, title: L("Case status", "Estatus del caso"), subtitle: caseData?.title ?? "", eyebrow: `${project ?? ""} · ${L("Case", "Caso")}`,
    meta: [{ label: L("Customer", "Cliente"), value: customer || "—" }, { label: L("Progress", "Avance"), value: `${progress.overall} %` },
      { label: Number(approvedHours) > 0 ? L("Approved", "Aprobadas") : L("Estimated", "Estimadas"), value: `${est} h` }, { label: L("Logged", "Registradas"), value: `${progress.hours} h` },
      { label: L("Date", "Fecha"), value: fmtD(new Date().toISOString(), es) }],
    markdown: md.join("\n"), preparedBy: preparedBy ?? "", customerName: customer ?? "",
    kindLabel: L("Case status", "Estatus del caso"), acceptLabel: L("Received by", "Recibido por"),
  });
}

/** E-mail with the progress already shown and the link to the report. */
export function caseHoursEmail({ caseData, progress, milestones, lang = "es", note = "", senderName, platformName, approvedHours = null }) {
  const es = lang === "es";
  const est = customerHours(progress, approvedHours);
  const ap = Number(approvedHours) > 0;
  const title = es ? `Estatus del caso — ${caseData?.title ?? ""}` : `Case status — ${caseData?.title ?? ""}`;
  const waiting = milestones.filter(m => m.status === "warning" && /esperando|waiting/i.test(m.pill ?? ""));
  const html = buildEmailHtml({
    title, preheader: es ? `Avance ${progress.overall} % · ${progress.hours} h de ${est} h` : `Progress ${progress.overall}% · ${progress.hours} h of ${est} h`,
    bodyHtml: `<p>${es ? "Hola" : "Hello"} {{name}},</p>`
      + `<p>${es ? `Le compartimos el estatus del caso <b>${esc(caseData?.title)}</b>: avance general <b>${progress.overall} %</b>, ${progress.hours} h registradas de ${est} h ${ap ? "aprobadas" : "estimadas"}.` : `Here is the status of the case <b>${esc(caseData?.title)}</b>: overall progress <b>${progress.overall}%</b>, ${progress.hours} h logged of ${est} h ${ap ? "approved" : "estimated"}.`}</p>`
      + (note?.trim() ? `<p>${esc(note.trim())}</p>` : "")
      + `<table role="presentation" style="border-collapse:collapse;margin:6px 0 12px;font-size:14px">${progress.phases.map(p => `<tr><td style="padding:3px 12px 3px 0">${esc(p.label)}</td><td style="padding:3px 0;text-align:right;font-weight:700">${p.pct}%</td></tr>`).join("")}</table>`
      + (waiting.length ? `<p style="background:#fffbeb;border:1px solid #fcd34d;border-radius:8px;padding:10px 12px;color:#92400e">${es ? "Pendiente de su parte" : "Pending on your side"}: ${waiting.map(m => esc(m.label)).join(", ")}.</p>` : ""),
    ctaText: es ? "Ver el estatus del caso" : "See the case status", ctaUrl: "{{link_url}}",
    platformName: platformName || "Arena Solutions Platform",
    bottomNote: es ? `Enviado por ${senderName || "el equipo del proyecto"} para el caso "${caseData?.title ?? ""}".` : `Sent by ${senderName || "the project team"} for the case "${caseData?.title ?? ""}".`,
  });
  return { title, html };
}

// ── Progress per phase of one case from its activity rows (project / customer status, in the app and on the links) ──
const PHASE_ES = { design: "Diseño", development: "Desarrollo", technical_test: "Prueba Técnica", technical_adjustment: "Ajuste Técnico",
  functional_test: "Prueba Funcional", functional_adjustment: "Ajuste Funcional", user_test: "Prueba de Usuario", user_adjustment: "Ajuste de Usuario" };

/** Rows { id, no, title, phase, status, est_hours, progress, customer_run, test_outcome, billable, logged } → progress per phase. */
export function progressFromRows(rows, es) {
  const all = (rows ?? []).map(r => ({ id: r.id, task_no: r.no, title: r.title, phase: r.phase, status: r.status, est_hours: r.est_hours,
    progress_pct: r.progress, customer_run: !!r.customer_run, basis_task: !!r.basis_task, test_outcome: r.test_outcome }));
  const entries = (rows ?? []).flatMap(r => {
    const b = Number(r.billable) || 0, nb = Math.max(0, (Number(r.logged) || 0) - b);
    return [b ? { activity_id: r.id, hours: b, is_billable: true } : null, nb ? { activity_id: r.id, hours: nb, is_billable: false } : null].filter(Boolean);
  });
  const phases = [...DEFAULT_ACTIVITY_PHASES];
  for (const a of all) if (a.phase && !phases.some(p => p.key === a.phase)) phases.push({ key: a.phase, label: a.phase, color: "#64748b" });
  return phaseProgress({ activities: all.filter(a => a.status !== "superseded" && a.status !== "cancelled"), allActivities: all, timeEntries: entries,
    phases, labelOf: p => (es ? PHASE_ES[p.key] : null) ?? p.label });
}

/** In the app: the rows of a case read with the user's access. */
export async function loadCaseActivityRows(caseId) {
  const [{ data: acts }, { data: tes }] = await Promise.all([
    supabase.from("case_activities").select("id, task_no, title, phase, status, est_hours, progress_pct, customer_run, basis_task, test_outcome").eq("case_id", caseId),
    supabase.from("time_entries").select("activity_id, hours, is_billable").eq("case_id", caseId),
  ]);
  const sum = (id, billOnly) => (tes ?? []).filter(t => t.activity_id === id && (!billOnly || t.is_billable !== false)).reduce((s, t) => s + (Number(t.hours) || 0), 0);
  return (acts ?? []).map(a => ({ id: a.id, no: a.task_no, title: a.title, phase: a.phase, status: a.status,
    est_hours: a.customer_run ? null : a.est_hours, progress: a.progress_pct, customer_run: a.customer_run, basis_task: a.basis_task, test_outcome: a.test_outcome,
    billable: sum(a.id, true), logged: sum(a.id, false) }))
    .filter(r => !["superseded", "cancelled"].includes(r.status) || (!r.customer_run && r.billable > 0))
    .sort((x, y) => (Number(x.no) || 0) - (Number(y.no) || 0));
}

