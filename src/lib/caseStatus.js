// Case → Status: the milestones that matter to the customer (outside the activity plan), the progress per phase of
// the plan, and the hours report (estimated vs billable hours logged) sent to the customer like the other reports
// (/case-hours/:token). Numbers come from the platform, never from the AI.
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
    safe(supabase.from("project_proposals").select("title, status, sent_at, decided_at, case_ids").contains("case_ids", [caseId]).not("status", "in", "(draft,superseded)").order("created_at", { ascending: false }).limit(1)),
    safe(supabase.from("case_assignments").select("is_active, assigned_at, users:consultant_id(full_name)").eq("case_id", caseId)),
  ]);
  return { spec, cc, ql, tr, proposal: (props ?? [])[0] ?? null, assignments: asg ?? [] };
}

/**
 * Milestones for the customer, in the order the case lives them. Each row: { key, label, status, pill, detail }
 * status: ok | warning | pending | error (same look as the compiled-context pipeline).
 */
export function caseMilestones({ caseData, data, activities = [], blueprint = [], transports = [], testPlan = null, lang = "es", stageLabel }) {
  const es = lang === "es";
  const L = (en, sp) => (es ? sp : en);
  const rows = [];
  const notes = parse(data?.spec?.notes);
  // 1 · Clean Core
  {
    const link = data?.cc, chk = notes.cleanCoreCheck;
    const level = link?.report?.level ?? chk?.level;
    const ok = compliesFlag(link?.report?.complies ?? chk?.complies);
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
  // 3 · Estimate
  {
    const h = specHoursFromNotes(notes);
    rows.push(h ? { key: "estimate", label: L("Time estimate", "Estimación de tiempo"), status: "ok", pill: L("Estimated", "Estimado"),
        detail: `${L("Arena", "Arena")} ${r1(h.arena)} h · ${L("standard", "estándar")} ${r1(h.standard)} h${caseData?.budget ? ` · ${L("budget", "presupuesto")} ${Number(caseData.budget).toLocaleString(es ? "es" : "en", { maximumFractionDigits: 2 })} ${caseData.currency ?? ""}` : ""}` }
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

/** Progress per phase of the plan: customer tests count by their result, the rest by hours / progress. */
export function phaseProgress({ activities = [], allActivities = null, timeEntries = [], phases = [], labelOf }) {
  const acts = activities.filter(a => a.status !== "cancelled" && a.status !== "superseded");
  const loggedOf = a => timeEntries.filter(e => e.activity_id === a.id).reduce((s, e) => s + (Number(e.hours) || 0), 0);
  // Billable hours of a phase: those of the current plan plus those logged on a previous version of the plan (or on
  // activities cancelled later) of the same phase — the work was done and billed.
  const every = (allActivities ?? activities).filter(a => !a.customer_run);
  const billableOfPhase = key => every.filter(a => a.phase === key).reduce((s, a) =>
    s + timeEntries.filter(e => e.activity_id === a.id && e.is_billable !== false).reduce((x, e) => x + (Number(e.hours) || 0), 0), 0);
  const pctOf = a => {
    if (a.customer_run) return a.test_outcome || a.status === "completed" ? 100 : 0;
    const logged = loggedOf(a);
    const t = a.est_hours > 0 ? Math.min(100, Math.round((logged / a.est_hours) * 100)) : 0;
    return a.status === "completed" ? 100 : Math.max(a.progress_pct ?? 0, t);
  };
  const out = phases.map(ph => {
    const pa = acts.filter(a => a.phase === ph.key);
    if (!pa.length) return null;
    const customer = pa.every(a => a.customer_run);
    const weight = a => (a.customer_run ? 1 : (Number(a.est_hours) || 1));
    const pct = Math.round(pa.reduce((s, a) => s + pctOf(a) * weight(a), 0) / pa.reduce((s, a) => s + weight(a), 0));
    const billable = pa.filter(a => !a.customer_run);
    return { key: ph.key, label: labelOf?.(ph) ?? ph.label, color: ph.color, pct, count: pa.length, done: pa.filter(a => pctOf(a) === 100).length,
      estHours: r1(billable.reduce((s, a) => s + (Number(a.est_hours) || 0), 0)), hours: r1(billableOfPhase(ph.key)), customer,
      // Detail per activity: the current plan, then previous-plan activities of the phase that carry billable hours.
      items: [
        ...pa.map(a => ({ id: a.id, no: a.task_no ?? null, title: a.title, status: a.status, customer: !!a.customer_run, outcome: a.test_outcome ?? null,
          pct: pctOf(a), estHours: a.customer_run ? null : r1(Number(a.est_hours) || 0),
          hours: a.customer_run ? null : r1(timeEntries.filter(e => e.activity_id === a.id && e.is_billable !== false).reduce((x, e) => x + (Number(e.hours) || 0), 0)) })),
        ...every.filter(a => a.phase === ph.key && (a.status === "cancelled" || a.status === "superseded")).map(a => ({ a, h: timeEntries.filter(e => e.activity_id === a.id && e.is_billable !== false).reduce((x, e) => x + (Number(e.hours) || 0), 0) }))
          .filter(x => x.h > 0).map(({ a, h }) => ({ id: a.id, no: a.task_no ?? null, title: a.title, status: a.status, previous: true, pct: null, estHours: null, hours: r1(h) })),
      ] };
  }).filter(Boolean);
  const plan = acts.filter(a => !a.customer_run);
  const overall = plan.length ? Math.round(plan.reduce((s, a) => s + pctOf(a) * (Number(a.est_hours) || 1), 0) / plan.reduce((s, a) => s + (Number(a.est_hours) || 1), 0)) : 0;
  const hours = every.reduce((s, a) => s + timeEntries.filter(e => e.activity_id === a.id && e.is_billable !== false).reduce((x, e) => x + (Number(e.hours) || 0), 0), 0);
  return { phases: out, overall, estHours: r1(plan.reduce((s, a) => s + (Number(a.est_hours) || 0), 0)), hours: r1(hours) };
}

/** Formal document of the hours report. */
export function caseHoursDocumentHtml({ caseData, milestones, progress, activities, entries, lang = "es", note = "", preparedBy, customer, project }) {
  const es = lang === "es";
  const L = (en, sp) => (es ? sp : en);
  const md = [];
  md.push(`## ${L("Summary", "Resumen")}`);
  if (note?.trim()) md.push(note.trim(), "");
  md.push(L(`Overall progress **${progress.overall}%** · **${progress.hours} h** logged of **${progress.estHours} h** estimated.`,
            `Avance general **${progress.overall} %** · **${progress.hours} h** registradas de **${progress.estHours} h** estimadas.`), "");
  md.push(`## ${L("Milestones", "Hitos del caso")}`, `| ${L("Milestone", "Hito")} | ${L("Status", "Estatus")} | ${L("Detail", "Detalle")} |`, "|---|---|---|");
  for (const m of milestones) md.push(`| ${m.label} | ${m.pill ?? ""} | ${String(m.detail ?? "").replace(/\|/g, "/")} |`);
  md.push("", `## ${L("Progress per phase", "Avance por fase")}`, `| ${L("Phase", "Fase")} | ${L("Progress", "Avance")} | ${L("Hours", "Horas")} |`, "|---|---|---|");
  for (const p of progress.phases) md.push(`| ${p.label} | ${p.pct} % | ${p.customer ? L("run by the customer", "la ejecuta el cliente") : `${p.hours} / ${p.estHours} h`} |`);
  md.push("", `## ${L("Hours per activity", "Horas por actividad")}`, `| # | ${L("Activity", "Actividad")} | ${L("Estimated", "Estimadas")} | ${L("Logged", "Registradas")} |`, "|---|---|---|---|");
  for (const a of activities.filter(x => !x.customer_run && x.status !== "cancelled" && x.status !== "superseded"))
    md.push(`| ${a.task_no ?? a.no ?? ""} | ${String(a.title).replace(/\|/g, "/")} | ${r1(a.est_hours)} h | ${r1(a.logged ?? 0)} h |`);
  for (const a of activities.filter(x => !x.customer_run && (x.status === "superseded" || x.status === "cancelled") && Number(x.logged) > 0))
    md.push(`| ${a.task_no ?? a.no ?? ""} | ${String(a.title).replace(/\|/g, "/")} (${L("previous plan", "plan anterior")}) | — | ${r1(a.logged)} h |`);
  md.push(`| | **Total** | **${progress.estHours} h** | **${progress.hours} h** |`);
  const ct = activities.filter(x => x.customer_run && x.status !== "cancelled");
  if (ct.length) {
    md.push("", `## ${L("Tests run by the customer", "Pruebas ejecutadas por el cliente")}`, L("No hours: only their result.", "Sin horas: solo su resultado."), "",
      `| ${L("Scenario", "Escenario")} | ${L("Result", "Resultado")} |`, "|---|---|");
    for (const a of ct) md.push(`| ${String(a.title).replace(/\|/g, "/")} | ${a.test_outcome === "passed" ? L("Passed", "Satisfactoria") : a.test_outcome === "needs_adjustment" ? L("Needs adjustment", "Requiere ajuste") : L("Pending", "Pendiente")} |`);
  }
  if (entries?.length) {
    md.push("", `## ${L("Time entries", "Registro de horas")}`, `| ${L("Date", "Fecha")} | ${L("Consultant", "Consultor")} | ${L("Activity", "Actividad")} | ${L("Hours", "Horas")} |`, "|---|---|---|---|");
    for (const e of entries) md.push(`| ${fmtD(e.date, es)} | ${e.consultant ?? ""} | ${String(e.activity ?? e.description ?? "").replace(/\|/g, "/").slice(0, 80)}${e.previous ? ` (${L("previous plan", "plan anterior")})` : ""} | ${r1(e.hours)} h |`);
    const prev = r1(entries.filter(e => e.previous).reduce((s, e) => s + (Number(e.hours) || 0), 0));
    if (prev) md.push("", L(`Includes ${prev} h logged on a previous version of the plan (replaced activities).`, `Incluye ${prev} h registradas en una versión anterior del plan (actividades reemplazadas).`));
  }
  return buildProposalHtml({
    lang, title: L("Hours report", "Informe de horas"), subtitle: caseData?.title ?? "", eyebrow: `${project ?? ""} · ${L("Case", "Caso")}`,
    meta: [{ label: L("Customer", "Cliente"), value: customer || "—" }, { label: L("Progress", "Avance"), value: `${progress.overall} %` },
      { label: L("Estimated", "Estimadas"), value: `${progress.estHours} h` }, { label: L("Logged", "Registradas"), value: `${progress.hours} h` },
      { label: L("Date", "Fecha"), value: fmtD(new Date().toISOString(), es) }],
    markdown: md.join("\n"), preparedBy: preparedBy ?? "", customerName: customer ?? "",
    kindLabel: L("Hours report", "Informe de horas"), acceptLabel: L("Received by", "Recibido por"),
  });
}

/** E-mail with the progress already shown and the link to the report. */
export function caseHoursEmail({ caseData, progress, milestones, lang = "es", note = "", senderName, platformName }) {
  const es = lang === "es";
  const title = es ? `Informe de horas — ${caseData?.title ?? ""}` : `Hours report — ${caseData?.title ?? ""}`;
  const waiting = milestones.filter(m => m.status === "warning" && /esperando|waiting/i.test(m.pill ?? ""));
  const html = buildEmailHtml({
    title, preheader: es ? `Avance ${progress.overall} % · ${progress.hours} h de ${progress.estHours} h` : `Progress ${progress.overall}% · ${progress.hours} h of ${progress.estHours} h`,
    bodyHtml: `<p>${es ? "Hola" : "Hello"} {{name}},</p>`
      + `<p>${es ? `Le compartimos el informe de horas del caso <b>${esc(caseData?.title)}</b>: avance general <b>${progress.overall} %</b>, ${progress.hours} h registradas de ${progress.estHours} h estimadas.` : `Here is the hours report of the case <b>${esc(caseData?.title)}</b>: overall progress <b>${progress.overall}%</b>, ${progress.hours} h logged of ${progress.estHours} h estimated.`}</p>`
      + (note?.trim() ? `<p>${esc(note.trim())}</p>` : "")
      + `<table role="presentation" style="border-collapse:collapse;margin:6px 0 12px;font-size:14px">${progress.phases.map(p => `<tr><td style="padding:3px 12px 3px 0">${esc(p.label)}</td><td style="padding:3px 0;text-align:right;font-weight:700">${p.pct}%</td></tr>`).join("")}</table>`
      + (waiting.length ? `<p style="background:#fffbeb;border:1px solid #fcd34d;border-radius:8px;padding:10px 12px;color:#92400e">${es ? "Pendiente de su parte" : "Pending on your side"}: ${waiting.map(m => esc(m.label)).join(", ")}.</p>` : ""),
    ctaText: es ? "Ver el informe de horas" : "See the hours report", ctaUrl: "{{link_url}}",
    platformName: platformName || "Arena Solutions Platform",
    bottomNote: es ? `Enviado por ${senderName || "el equipo del proyecto"} para el caso "${caseData?.title ?? ""}".` : `Sent by ${senderName || "the project team"} for the case "${caseData?.title ?? ""}".`,
  });
  return { title, html };
}
