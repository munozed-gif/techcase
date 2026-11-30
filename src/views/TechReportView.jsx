// /tech-report/:token — technical tests report for the customer (no login): summary, status of the development,
// alternatives to choose from (the case waits on standby until the decision), pending items and the detail of
// the last run. ?full=1 opens every step. A draft is shown as a preview without the decision form.
import { useEffect, useState } from "react";
import { AlertTriangle, Archive, BarChart2, Check, CheckCircle2, ChevronDown, ChevronRight, Circle, Code2, Flag, Inbox, Loader2, Pause, Play, RotateCcw, SlidersHorizontal, Star, Target, UserCheck, Users, X, XCircle } from "lucide-react";
import { supabase } from "../lib/supabase.js";
import { NovaLandingMark } from "./LandingView.jsx";

const BG = { minHeight: "100dvh", background: "#0B0F1A", color: "#e5e7eb" };
const card = "rounded-2xl border border-white/10 bg-[#111827] p-4 mb-3";
const H2 = ({ children }) => <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">{children}</p>;
const PILL = {
  ok: ["Correcto", "bg-green-500/15 text-green-300"], fail: ["Falla", "bg-red-500/15 text-red-300"],
  partial: ["Parcial", "bg-amber-500/15 text-amber-300"], pending: ["Pendiente", "bg-slate-500/20 text-slate-300"],
  pass: ["Correcto", "bg-green-500/15 text-green-300"], warn: ["Advertencia", "bg-amber-500/15 text-amber-300"],
  skipped: ["Sin verificar", "bg-slate-500/20 text-slate-300"],
};
const Pill = ({ k }) => { const [l, c] = PILL[k] ?? PILL.pending; return <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${c}`}>{l}</span>; };
// Case statuses in Spanish (the stages of the case lifecycle; the label kept in the report is the fallback).
const STATUS_ES = {
  open: "Abierto", estimated: "Estimado", proposal_pending: "Propuesta pendiente", confirmed: "Confirmado", assigned: "Asignado",
  in_progress: "En progreso", technical_test: "Prueba técnica", tech_test: "Prueba técnica", functional_test: "Prueba funcional",
  user_test: "Prueba de usuario (UAT)", transport_pending: "Transporte pendiente", completed: "Completado",
  standby: "En espera", on_hold: "En espera", cancelled: "Cancelado", returned: "Devuelto", adjustments: "Ajustes",
  approved: "Aprobado", terminated: "Terminado", new: "Nuevo",
};
// Roadmap drawn like the case's lifecycle track: icon and colour per stage, the flow line, and the final statuses apart.
const STAGE_ICON = {
  new: Inbox, open: Inbox, confirmed: CheckCircle2, returned: RotateCcw, estimated: BarChart2, assigned: UserCheck,
  in_progress: Play, standby: Pause, on_hold: Pause, technical_test: Code2, tech_test: Code2, functional_test: Target,
  user_test: Users, adjustments: SlidersHorizontal, approved: Star, completed: CheckCircle2, terminated: Archive, cancelled: X,
};
const STAGE_COLOR = {
  open: "#6366f1", confirmed: "#0ea5e9", returned: "#f97316", estimated: "#8b5cf6", assigned: "#06b6d4", in_progress: "#3b82f6",
  standby: "#f59e0b", on_hold: "#f59e0b", technical_test: "#14b8a6", functional_test: "#10b981", user_test: "#22c55e",
  adjustments: "#eab308", approved: "#84cc16", completed: "#16a34a", terminated: "#64748b", cancelled: "#ef4444",
};
const TERMINAL_KEYS = ["completed", "terminated", "cancelled"];
// Detour stages: shown only when the case went through them (or is in them now).
const DETOUR_KEYS = ["returned", "standby", "on_hold"];
const PRIORITY_ES = { low: "Baja", medium: "Media", high: "Alta", critical: "Crítica", urgent: "Urgente" };
const DEFAULT_ROADMAP = ["open", "estimated", "assigned", "in_progress", "functional_test", "user_test", "completed"].map(key => ({ key, label: key }));
const VERDICT = {
  ready: ["Listo para las pruebas funcionales", "bg-green-500/15 text-green-300"],
  ready_with_warnings: ["Listo, con advertencias", "bg-amber-500/15 text-amber-300"],
  not_ready: ["No está listo para las pruebas funcionales", "bg-red-500/15 text-red-300"],
};

export default function TechReportView({ token }) {
  const wantFull = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("full") === "1";
  const [r, setR] = useState(undefined);
  const [err, setErr] = useState(null);
  const [alt, setAlt] = useState("");
  const [comment, setComment] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [open, setOpen] = useState(() => new Set());

  useEffect(() => {
    supabase.rpc("tech_report_by_token", { p_token: token }).then(({ data, error }) => {
      if (error) setErr(error.message);
      setR(data ?? null);
      const rec = (data?.content?.alternatives ?? []).find(a => a.recommended);
      if (rec) setAlt(rec.id);
    });
  }, [token]);

  if (r === undefined) return <div style={BG} className="flex items-center justify-center"><Loader2 className="animate-spin text-slate-400" /></div>;
  if (!r) return <div style={BG} className="flex items-center justify-center p-6 text-sm text-slate-300"><AlertTriangle size={16} className="text-amber-400 mr-2" />Este enlace no es válido.</div>;

  // Only admins and the case's owner (creator / manager), signed in, see the full run detail.
  const full = wantFull && !!r.can_full;
  const c = r.content ?? {};
  const run = c.run ?? {};
  const alts = c.alternatives ?? [];
  const isDraft = r.status === "draft";
  const decided = r.status === "decided" || done;
  const toggle = k => setOpen(p => { const n = new Set(p); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const [vl, vc] = VERDICT[c.verdict] ?? VERDICT.not_ready;
  const counts = k => (run.steps ?? []).filter(s => s.result === k).length;
  // Sections chosen by the consultant (case information and summary are always shown).
  const sec = { roadmap: true, dev_status: true, alternatives_detail: true, discarded: false, pending: true, run: true, ...(c.sections ?? {}) };
  const stLabel = (key, fallback) => STATUS_ES[key] ?? fallback ?? key;
  const visited = new Set([...(r.visited_statuses ?? []), r.case_status, r.prev_case_status].filter(Boolean));
  const stages = (c.roadmap?.length ? c.roadmap : DEFAULT_ROADMAP)
    .map(st => ({ ...st, color: st.color || STAGE_COLOR[st.key] || "#4F6EF7", is_terminal: st.is_terminal ?? TERMINAL_KEYS.includes(st.key) }))
    .filter(st => !DETOUR_KEYS.includes(st.key) || visited.has(st.key));
  const flow = stages.filter(st => !st.is_terminal);
  const terminals = stages.filter(st => st.is_terminal);
  const onHold = r.case_status === "standby" || r.case_status === "on_hold";
  const curIsTerminal = terminals.some(st => st.key === r.case_status);
  // A status outside the flow (e.g. standby not in this lifecycle): the stage before it stays current.
  const curKey = flow.some(st => st.key === r.case_status) ? r.case_status : (r.prev_case_status ?? r.case_status);
  const curIdx = Math.max(0, flow.findIndex(st => st.key === curKey));
  const progressPct = curIsTerminal ? 100 : flow.length <= 1 ? 0 : (curIdx / (flow.length - 1)) * 100;

  async function decide() {
    setBusy(true); setErr(null);
    const { error } = await supabase.rpc("tech_report_decide", { p_token: token, p_alternative: alt || "", p_comment: comment, p_name: name, p_email: email });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    setDone(true);
  }

  return (
    <div style={BG}>
      <div className="max-w-3xl mx-auto px-4 py-6">
        <div className="flex items-center gap-3 mb-4">
          <div style={{ position: "relative", zIndex: 0, isolation: "isolate" }}><NovaLandingMark size={56} /></div>
          <div className="flex items-baseline gap-2"><span className="text-xl font-extrabold text-[#4F6EF7] tracking-tight">{r.platform?.name?.split(" ")[0] ?? "Arena"}</span><span className="text-xs text-slate-400">{r.platform?.name?.split(" ").slice(1).join(" ") || "Solutions Platform"}</span></div>
        </div>
        {isDraft && <div className="mb-3 rounded-xl border border-dashed border-slate-500 bg-slate-800/60 px-3 py-2 text-xs text-slate-300">VISTA PREVIA — el informe todavía no se ha enviado; el cliente verá esta misma página.</div>}
        <h1 className="text-xl font-bold">Informe de pruebas técnicas{r.case_ref ? ` — ${r.case_ref}` : ""}</h1>
        <p className="text-sm text-slate-400 mb-4">{r.case_title}{r.project ? ` · Proyecto ${r.project}` : ""}{run.env ? ` · ${run.env}${run.client ? ` (mandante ${run.client})` : ""}` : ""}{r.creator_name ? ` · Preparado por ${r.creator_name}` : ""}</p>

        <div className={card}>
          <H2>Información del caso</H2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
            {[["Caso", `${r.case_ref ? r.case_ref + " — " : ""}${r.case_title ?? ""}`], ["Proyecto", r.project], ["Estado", stLabel(r.case_status) + (r.case_status === "standby" && r.prev_case_status ? ` (desde ${stLabel(r.prev_case_status)})` : "")],
              ["Prioridad", PRIORITY_ES[r.priority] ?? r.priority], ["Área SAP", r.area_sap], ["Consultor(es)", (r.consultants ?? []).join(", ") || r.creator_name],
              ["Ambiente de las pruebas", run.env ? `${run.env}${run.client ? ` · mandante ${run.client}` : ""}` : null], ["Fecha del informe", r.sent_at ? new Date(r.sent_at).toLocaleDateString("es") : null]]
              .filter(([, v]) => v).map(([l, v]) => (
                <div key={l}><span className="text-slate-400 text-xs block">{l}</span><span className="text-slate-100">{v}</span></div>
              ))}
          </div>
        </div>

        {sec.roadmap && <div className={card}>
          <H2>Recorrido de la solicitud</H2>
          <div className="overflow-x-auto -mx-1 px-1">
            <div className="relative flex items-start justify-between" style={{ minWidth: Math.max(480, flow.length * 72) }}>
              <div className="absolute top-4 left-4 right-4 h-0.5 z-0"
                style={{ background: `linear-gradient(to right, #4F6EF7 ${progressPct}%, #334155 ${progressPct}%)` }} />
              {flow.map((st, i) => {
                const done = curIsTerminal || i < curIdx;
                const active = !curIsTerminal && i === curIdx;
                const Icon = STAGE_ICON[st.key] ?? Flag;
                return (
                  <div key={st.key} className="relative z-10 flex flex-col items-center flex-1 gap-1.5">
                    <div className="w-8 h-8 rounded-full flex items-center justify-center"
                      style={{ background: done || active ? st.color : "#111827", border: done || active ? "none" : "2px solid #334155",
                               boxShadow: active ? `0 0 0 4px ${st.color}40` : undefined }}>
                      {done ? <Check size={13} color="#fff" /> : <Icon size={13} color={active ? "#fff" : "#64748b"} />}
                    </div>
                    <span className="text-[10.5px] leading-tight font-semibold text-center px-0.5"
                      style={{ color: active ? st.color : done ? "#cbd5e1" : "#64748b" }}>{stLabel(st.key, st.label)}</span>
                  </div>
                );
              })}
            </div>
          </div>
          {terminals.length > 0 && (
            <div className="flex items-center gap-2 pt-3 mt-3 border-t border-white/10 flex-wrap">
              <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide">Estados finales</span>
              {terminals.map(st => {
                const isCur = st.key === r.case_status;
                return (
                  <span key={st.key} className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold"
                    style={{ background: isCur ? st.color : st.color + "22", border: `1.5px solid ${isCur ? st.color : st.color + "66"}`, color: isCur ? "#fff" : st.color }}>
                    {isCur ? "● " : ""}{stLabel(st.key, st.label)}
                  </span>
                );
              })}
            </div>
          )}
          {onHold && <p className="text-xs text-amber-300 mt-2">La solicitud está en espera de su decisión sobre las alternativas de este informe para activar o continuar el caso.</p>}
        </div>}

        <div className={card}>
          <H2>Resumen</H2>
          <div className="flex flex-wrap gap-2 mb-2">
            <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${vc}`}>{vl}</span>
            {alts.length > 0 && !decided && <span className="rounded-full px-2.5 py-0.5 text-xs font-bold bg-amber-500/15 text-amber-300">En espera de su decisión</span>}
            {decided && <span className="rounded-full px-2.5 py-0.5 text-xs font-bold bg-blue-500/15 text-blue-300">Decisión recibida</span>}
          </div>
          {c.headline && (
            <div className="rounded-xl border border-[#4F6EF7]/40 bg-[#4F6EF7]/10 p-3 mb-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-blue-300 mb-0.5">Estado en breve</p>
              <p className="text-sm font-semibold text-slate-100">{c.headline}</p>
            </div>
          )}
          {String(c.summary ?? "").split("\n").filter(Boolean).map((p, i) => <p key={i} className="text-sm text-slate-300 mt-1.5">{p}</p>)}
          {run.steps?.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-3">
              {[["Corridas", c.runs_count ?? 1], ["Pasos correctos", counts("pass")], ["Pasos con falla", counts("fail")], ["Sin verificar", counts("skipped")]].map(([l, v]) => (
                <div key={l} className="rounded-xl border border-white/10 p-2 text-center"><p className="text-lg font-bold">{v}</p><p className="text-[11px] text-slate-400">{l}</p></div>
              ))}
            </div>
          )}
        </div>

        {sec.dev_status && c.dev_status?.length > 0 && (
          <div className={card}>
            <H2>Estado del desarrollo</H2>
            <div className="divide-y divide-white/10">
              {c.dev_status.map((d, i) => (
                <div key={i} className="py-2 flex flex-wrap items-start gap-2 text-sm">
                  <span className="flex-1 min-w-[10rem] text-slate-100">{d.item}</span>
                  <Pill k={d.status} />
                  {d.comment && <span className="w-full text-xs text-slate-400">{d.comment}</span>}
                </div>
              ))}
            </div>
          </div>
        )}

        {alts.length > 0 && (
          <div className={card}>
            <H2>{decided ? "Alternativas" : "Alternativas — elija una"}</H2>
            {alts.map(a => {
              const chosen = (r.decision?.alternative_id ?? alt) === a.id;
              return (
                <label key={a.id} className={`flex gap-3 rounded-xl border p-3 mb-2 ${chosen ? "border-[#4F6EF7] ring-1 ring-[#4F6EF7]" : "border-white/10"} ${decided || isDraft ? "" : "cursor-pointer"}`}>
                  <input type="radio" name="alt" className="mt-1 accent-[#4F6EF7]" checked={chosen} disabled={decided || isDraft} onChange={() => setAlt(a.id)} />
                  <div>
                    <p className="font-semibold text-slate-100">{a.title}{a.recommended && <span className="ml-2 text-[11px] font-semibold text-blue-300">Recomendada</span>}</p>
                    {sec.alternatives_detail && (
                      <button type="button" onClick={e => { e.preventDefault(); toggle(`alt:${a.id}`); }}
                        className="mt-1 text-xs text-blue-300 hover:text-blue-200 flex items-center gap-1">
                        {open.has(`alt:${a.id}`) ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                        {open.has(`alt:${a.id}`) ? "Ocultar detalle" : "Ver detalle"}</button>
                    )}
                    {sec.alternatives_detail && open.has(`alt:${a.id}`) && (<>
                      {a.description && <p className="text-sm text-slate-300 mt-1 whitespace-pre-line">{a.description}</p>}
                      {a.evidence && <p className="text-xs text-slate-400 mt-1"><span className="text-slate-300">Verificado en el sistema:</span> {a.evidence}</p>}
                      <p className="text-xs text-slate-400 mt-1">{[a.clean_core && `Clean Core: ${a.clean_core}`, `Esfuerzo: ${a.effort || "se estimará al actualizar la especificación con la alternativa elegida"}`, a.timeline && `Plazo: ${a.timeline}`].filter(Boolean).join(" · ")}</p>
                    </>)}
                  </div>
                </label>
              );
            })}
            {sec.discarded && c.discarded?.length > 0 && (
              <div className="mt-1">
                <button type="button" onClick={() => toggle("discarded")} className="text-xs text-slate-300 hover:text-slate-100 flex items-center gap-1">
                  {open.has("discarded") ? <ChevronDown size={12} /> : <ChevronRight size={12} />}Opciones descartadas ({c.discarded.length})</button>
                {open.has("discarded") && (
                  <ul className="mt-1 ml-4 list-disc text-xs text-slate-400 space-y-0.5">
                    {c.discarded.map((d, i) => <li key={i}><span className="text-slate-300">{d.title}</span>{d.reason ? `: ${d.reason}` : ""}</li>)}
                  </ul>
                )}
              </div>
            )}
            {decided ? (
              <p className="mt-3 text-sm text-green-300 flex items-center gap-1.5"><CheckCircle2 size={15} />Decisión registrada{r.decision?.name ? ` por ${r.decision.name}` : ""}: {r.decision?.title ?? alts.find(a => a.id === alt)?.title}. Gracias, el equipo continuará con el caso.</p>
            ) : isDraft ? null : (
              <div className="mt-3 space-y-2">
                <textarea rows={3} value={comment} onChange={e => setComment(e.target.value)} placeholder="Comentarios (opcional): condiciones, fecha límite, preguntas…" className="w-full rounded-xl border border-white/10 bg-slate-900 p-2 text-sm" />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input value={name} onChange={e => setName(e.target.value)} placeholder="Su nombre" className="rounded-xl border border-white/10 bg-slate-900 p-2 text-sm" />
                  <input value={email} onChange={e => setEmail(e.target.value)} placeholder="Su correo" className="rounded-xl border border-white/10 bg-slate-900 p-2 text-sm" />
                </div>
                <button type="button" disabled={busy || !alt || !name.trim()} onClick={decide} className="rounded-xl bg-[#4F6EF7] px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
                  {busy ? <Loader2 size={14} className="animate-spin inline" /> : "Confirmar decisión"}</button>
                {r.expired && <p className="text-xs text-red-300">Este enlace venció. Pida uno nuevo al consultor.</p>}
              </div>
            )}
          </div>
        )}

        {sec.pending && c.pending?.filter(p => String(p).trim()).length > 0 && (
          <div className={card}>
            <H2>Pendientes de la implementación</H2>
            <ul className="list-disc pl-5 space-y-1 text-sm text-slate-300">{c.pending.filter(p => String(p).trim()).map((p, i) => <li key={i}>{p}</li>)}</ul>
          </div>
        )}

        {(sec.run || full) && run.steps?.length > 0 && (
          <div className={card}>
            <H2>Detalle de la última corrida</H2>
            <p className="text-xs text-slate-400 mb-2">
              {run.at ? new Date(run.at).toLocaleString("es") : ""}{run.env ? ` · ${run.env}` : ""} · Solo lectura en SAP
              {r.can_full && !full && <> · <a href="?full=1" target="_blank" rel="noreferrer" className="text-blue-300 underline">Ver el detalle completo en otra página</a></>}
            </p>
            {run.notes && (
              <div className="rounded-xl border border-white/10 p-2 mb-2">
                <button type="button" onClick={() => toggle("data")} className="w-full text-left text-sm font-semibold flex items-center gap-1">{open.has("data") || full ? <ChevronDown size={13} /> : <ChevronRight size={13} />}Datos de prueba utilizados</button>
                {(open.has("data") || full) && <p className="text-xs text-slate-300 mt-1 whitespace-pre-wrap">{run.notes}</p>}
              </div>
            )}
            {run.runtime && <p className={`text-xs font-semibold mb-2 ${run.runtime.called === "yes" ? "text-green-300" : run.runtime.called === "no" ? "text-red-300" : "text-amber-300"}`}>Ejecución por el estándar: {run.runtime.called === "yes" ? "confirmada" : run.runtime.called === "no" ? "no se ejecuta" : "no confirmada"}</p>}
            {run.steps.map((s, i) => {
              const k = `s${i}`; const o = full || open.has(k);
              const Ic = s.result === "pass" ? CheckCircle2 : s.result === "fail" ? XCircle : s.result === "warn" ? AlertTriangle : Circle;
              return (
                <div key={k} className="rounded-xl border border-white/10 p-2 mb-1.5">
                  <button type="button" onClick={() => toggle(k)} className="w-full text-left text-sm flex items-start gap-1.5">
                    <Ic size={14} className={`mt-0.5 shrink-0 ${s.result === "pass" ? "text-green-400" : s.result === "fail" ? "text-red-400" : s.result === "warn" ? "text-amber-400" : "text-slate-400"}`} />
                    <span className="flex-1">{s.n}. {s.title}</span><Pill k={s.result} />
                  </button>
                  {o && (
                    <div className="pl-5 mt-1 space-y-1 text-xs text-slate-300">
                      {s.objective && <p><b>Verifica:</b> {s.objective}</p>}
                      {s.evidence && <p><b>Evidencia:</b> {s.evidence}</p>}
                      {s.detail && s.result !== "pass" && <p><b>Qué hacer:</b> {s.detail}</p>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {err && <p className="text-sm text-red-300">{err}</p>}
        <p className="text-[11px] text-slate-500 mt-4">Informe preparado a partir de pruebas de solo lectura en SAP y revisado por el consultor.{r.expires_at ? ` Enlace válido hasta el ${new Date(r.expires_at).toLocaleDateString("es")}.` : ""}</p>
      </div>
    </div>
  );
}
