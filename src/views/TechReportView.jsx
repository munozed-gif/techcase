// /tech-report/:token — technical tests report for the customer (no login): summary, status of the development,
// alternatives to choose from (the case waits on standby until the decision), pending items and the detail of
// the last run. ?full=1 opens every step. A draft is shown as a preview without the decision form.
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Archive, Database, KeyRound, Paperclip, Truck, Upload, BarChart2, Check, CheckCircle2, ChevronDown, ChevronRight, Circle, Code2, Flag, Inbox, Loader2, Pause, Play, RotateCcw, SlidersHorizontal, Star, Target, UserCheck, Users, X, XCircle } from "lucide-react";
import { supabase } from "../lib/supabase.js";
import { NovaLandingMark } from "./LandingView.jsx";
import { CardCarousel } from "../components/CardCarousel.jsx";
import { NovaLogo } from "../components/Sidebar.jsx";
import { Tm } from "../components/BrandMark.jsx";
import { BG, BG_LIGHT, LIGHT_CSS, SIDEBAR_BG, usePublicTheme } from "../components/PublicPageTheme.js";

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

// Tiles inside the cards: lighter than the card so each point stands out.
const tile = "rounded-xl border border-white/15 bg-slate-700/40 p-3 shadow-sm";
const DEV_ST = {
  ok: [CheckCircle2, "Correcto", "border-green-500/60 bg-green-500/15 text-green-300"], fail: [XCircle, "Falla", "border-red-500/60 bg-red-500/15 text-red-300"],
  partial: [AlertTriangle, "Parcial", "border-amber-500/60 bg-amber-500/15 text-amber-300"], pending: [Circle, "Pendiente", "border-slate-400/60 bg-slate-500/20 text-slate-200"],
};
// Blueprint-style cards: coloured by status, folded until opened.
const TONE = {
  ok: ["border-green-500/50 bg-green-500/10", "text-green-300", CheckCircle2],
  fail: ["border-red-500/50 bg-red-500/10", "text-red-300", XCircle],
  partial: ["border-amber-500/50 bg-amber-500/10", "text-amber-300", AlertTriangle],
  pending: ["border-white/15 bg-slate-700/40", "text-slate-300", Circle],
};
function Fold({ tone = "pending", title, sub, right, isOpen, onToggle, children, lead }) {
  const [box, txt, Ic] = TONE[tone] ?? TONE.pending;
  const foldable = !!children;
  return (
    <div className={`rounded-xl border ${box} mb-2 shadow-sm`}>
      <button type="button" onClick={foldable ? onToggle : undefined} className={`w-full text-left flex items-start gap-2 p-3 ${foldable ? "" : "cursor-default"}`}>
        {lead ?? <Ic size={15} className={`mt-0.5 shrink-0 ${txt}`} />}
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-semibold text-slate-100">{title}</span>
          {sub && <span className="block text-[11px] text-slate-400 mt-0.5">{sub}</span>}
        </span>
        {right && <span className={`shrink-0 text-xs font-semibold ${txt}`}>{right}</span>}
        {foldable && <ChevronDown size={15} className={`shrink-0 mt-0.5 text-slate-400 transition-transform ${isOpen ? "rotate-180" : ""}`} />}
      </button>
      {foldable && isOpen && <div className="px-3 pb-3 -mt-1 pl-8 space-y-1.5 text-xs text-slate-300">{children}</div>}
    </div>
  );
}
// Tone of a group from the results of its items: all satisfactory, some failed, some answered, none.
const groupTone = rs => !rs.length ? "pending" : rs.some(x => x === "fail") ? "fail" : rs.every(x => x === "ok") ? "ok" : rs.some(Boolean) ? "partial" : "pending";
const RES_TONE = { ok: "ok", fail: "fail", na: "pending" };
const RES_LBL = { ok: "Satisfactorio", fail: "No satisfactorio", na: "No probado" };

// Categories of the pending items: "[Category] text" in the report, or guessed from the words of the item.
const PEND_CAT = {
  "Transporte": [Truck, "#60a5fa"], "Datos de prueba": [Database, "#fbbf24"], "Configuración": [SlidersHorizontal, "#a78bfa"],
  "Código": [Code2, "#2dd4bf"], "Accesos y autorizaciones": [KeyRound, "#f87171"], "Limpieza": [Archive, "#94a3b8"],
  "Pruebas funcionales": [Target, "#34d399"], "Otros": [Circle, "#cbd5e1"],
};
const SCN_TYPE = { main: "Flujo principal", variant: "Variante", validation: "Validación", negative: "Negativo", boundary: "Límite", regression: "Regresión", authorization: "Autorización" };
const PEND_RULES = [
  ["Accesos y autorizaciones", /autoriza|acceso|permiso|rol(es)? /i], ["Limpieza", /elimin|limpieza|obsolet|bopf|borrad/i],
  ["Transporte", /transport|orden(es)? |liberar|\bV01\b|\bQA\b|paquete|DS4K/i], ["Datos de prueba", /\bFU\b|unidad(es)? de flete|dato|maestro|ubicaci[oó]n|DELETE_IND/i],
  ["Configuración", /layout|perfil|customizing|cockpit|filtro|configura/i], ["Código", /abap|c[oó]digo|clase|avisos|sintaxis|m[eé]todo/i],
  ["Pruebas funcionales", /prueba|repetir|verificar en pantalla|CT-\d/i],
];
// cats: the categories saved with the report (Settings → Technical tests report), else the defaults above.
function pendingCategory(text, cats) {
  const m = String(text).match(/^\s*\[([^\]]+)\]\s*(.*)$/s);
  if (cats?.length) {
    if (m) return [cats.find(c => c.name.toLowerCase() === m[1].trim().toLowerCase())?.name ?? m[1].trim(), m[2]];
    const t = String(text).toLowerCase();
    const hit = cats.find(c => (c.words ?? []).some(w => w && t.includes(w.toLowerCase())));
    return [hit?.name ?? cats[cats.length - 1].name, String(text)];
  }
  if (m) return [Object.keys(PEND_CAT).find(k => k.toLowerCase() === m[1].trim().toLowerCase()) ?? m[1].trim(), m[2]];
  return [(PEND_RULES.find(([, re]) => re.test(text)) ?? ["Otros"])[0], String(text)];
}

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
  // Functional test results (report without alternatives): checklist answers, overall result, incidents, comments, files.
  const [tAns, setTAns] = useState({});          // { [id]: { result: 'ok'|'fail'|'na', comment } }
  const [tResult, setTResult] = useState("");
  const [tInc, setTInc] = useState("");
  const [tCom, setTCom] = useState("");
  const [tFiles, setTFiles] = useState([]);      // [{ path, name, size }]
  const [upBusy, setUpBusy] = useState(false);
  const [tDone, setTDone] = useState(false);
  const [tEdit, setTEdit] = useState(false);
  const [slide, setSlide] = useState(null);
  // Follow the viewer's appearance (system / browser): dark or light; <html> follows it while the report is open.
  const dark = usePublicTheme();
  // Height of the area between the fixed header and footer, for the cards.
  const mainRef = useRef(null);
  const [mainH, setMainH] = useState(600);
  useEffect(() => {
    const el = mainRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setMainH(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [!!r]); // eslint-disable-line react-hooks/exhaustive-deps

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

  const checklist = (c.test_checklist ?? []).filter(t => String(t.item ?? "").trim());
  const results = r.test_results;
  const showResultsForm = !isDraft && !alts.length && !r.expired && (!results || tEdit) && !tDone;
  async function upload(e) {
    const files = [...(e.target.files ?? [])].slice(0, Math.max(0, maxFiles - tFiles.length));
    e.target.value = "";
    if (!files.length) return;
    setUpBusy(true); setErr(null);
    for (const f of files) {
      if (f.size > maxMb * 1024 * 1024) { setErr(`${f.name}: el archivo supera ${maxMb} MB.`); continue; }
      const path = `${token}/${Date.now()}_${f.name.replace(/[^\w.\-]+/g, "_").slice(-80)}`;
      const { error } = await supabase.storage.from("tech-report-files").upload(path, f, { contentType: f.type || undefined });
      if (error) { setErr(`${f.name}: ${error.message}`); continue; }
      setTFiles(p => [...p, { path, name: f.name, size: f.size }]);
    }
    setUpBusy(false);
  }
  async function submitResults() {
    setBusy(true); setErr(null);
    const items = checklist.map((t, i) => ({ id: t.id ?? `t${i + 1}`, item: t.item, result: tAns[t.id ?? `t${i + 1}`]?.result ?? "", comment: tAns[t.id ?? `t${i + 1}`]?.comment ?? "" }));
    const { error } = await supabase.rpc("tech_report_submit_results", { p_token: token, p_result: tResult, p_items: items, p_incidents: tInc, p_comment: tCom, p_name: name, p_email: email, p_files: tFiles });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    setTDone(true); setTEdit(false);
    const { data } = await supabase.rpc("tech_report_by_token", { p_token: token });
    if (data) setR(data);
  }
  const ansOf = (t, i) => tAns[t.id ?? `t${i + 1}`] ?? {};
  const setAns = (t, i, patch) => setTAns(p => ({ ...p, [t.id ?? `t${i + 1}`]: { ...(p[t.id ?? `t${i + 1}`] ?? {}), ...patch } }));
  const missingAns = checklist.some((t, i) => !ansOf(t, i).result || (ansOf(t, i).result === "fail" && !String(ansOf(t, i).comment ?? "").trim()));
  const RES = { ok: ["Satisfactorias", "text-green-300"], incidents: ["Con incidencias", "text-amber-300"], failed: ["No satisfactorias", "text-red-300"] };

  async function decide() {
    setBusy(true); setErr(null);
    const { error } = await supabase.rpc("tech_report_decide", { p_token: token, p_alternative: alt || "", p_comment: comment, p_name: name, p_email: email });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    setDone(true);
  }

  // Which action the fixed footer offers: the decision on the alternatives, or the results of the functional tests.
  const footerMode = alts.length ? (!decided && !isDraft && !r.expired ? "decide" : null) : (showResultsForm || isDraft ? "results" : null);
  const emailOk = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim());
  const resultsBlocked = busy || upBusy || !tResult || missingAns || !name.trim() || !emailOk || (tResult !== "ok" && !tInc.trim() && !checklist.some((t, i) => ansOf(t, i).result === "fail"));
  const catOrder = (c.pending_categories?.length ? c.pending_categories.map(x => x.name) : Object.keys(PEND_CAT));
  // Icon and colour of a category: the saved colour, the default icon of a known name, else a circle.
  const catLook = cat => { const sv = (c.pending_categories ?? []).find(x => x.name === cat); const d = PEND_CAT[cat]; return [d?.[0] ?? Circle, sv?.color ?? d?.[1] ?? "#cbd5e1"]; };
  const maxFiles = Math.max(0, c.limits?.files ?? 10), maxMb = Math.min(10, Math.max(1, c.limits?.mb ?? 10));
  const pendingGroups = Object.entries((c.pending ?? []).filter(p => String(p).trim()).reduce((acc, p) => {
    const [cat, t] = pendingCategory(p, c.pending_categories); (acc[cat] = acc[cat] ?? []).push(t); return acc;
  }, {})).sort((a, b) => catOrder.indexOf(a[0]) - catOrder.indexOf(b[0]));
  // Process stages (from the process blueprint of the case, when the report was saved): the scenarios are grouped by stage.
  const proc = c.process?.stages?.length ? c.process : null;
  const resOf = (t, i) => (results && !tEdit) ? ((results.items ?? []).find(it => String(it.id) === String(t.id ?? `t${i + 1}`))?.result ?? "") : (ansOf(t, i).result ?? "");
  const scnGroups = (() => {
    const gs = (proc?.stages ?? []).map((st, k) => ({ key: `st:${st.id}:${k}`, n: k + 1, st, items: [] }));
    const other = { key: "st:other", n: null, st: null, items: [] };
    checklist.forEach((t, i) => {
      let gi = gs.findIndex(g => (g.st.scenarios ?? []).includes(String(t.id)));
      if (gi < 0) {
        let best = 0;
        gs.forEach((g, k) => { const n = (t.requirements ?? []).filter(x => (g.st.requirements ?? []).includes(x)).length; if (n > best) { best = n; gi = k; } });
      }
      (gi >= 0 ? gs[gi] : other).items.push({ t, i });
    });
    return [...gs.filter(g => g.items.length), ...(other.items.length ? [other] : [])];
  })();
  const allKeys = keys => setOpen(p => { const n = new Set(p); const on = keys.every(k => n.has(k)); keys.forEach(k => on ? n.delete(k) : n.add(k)); return n; });
  const devCount = k => (c.dev_status ?? []).filter(d => d.status === k).length;
  const ExpandAll = ({ keys }) => keys.length > 1 ? (
    <button type="button" onClick={() => allKeys(keys)} className="text-xs text-blue-300 hover:text-blue-200 mb-2">
      {keys.every(k => open.has(k)) ? "Contraer todo" : "Expandir todo"}</button>) : null;

  // One scenario of the checklist: coloured by its result; the answer buttons while results are recorded.
  const scenarioCard = ({ t, i }) => {
    const k = `scn:${t.id ?? i}`;
    const res = resOf(t, i);
    const a = ansOf(t, i);
    const item = (results?.items ?? []).find(it => String(it.id) === String(t.id ?? `t${i + 1}`));
    const form = showResultsForm || (isDraft && checklist.length > 0);
    return (
      <Fold key={k} tone={RES_TONE[res] ?? "pending"} isOpen={open.has(k)} onToggle={() => toggle(k)}
        title={`${String(t.id ?? "").match(/^(ESC|CP|TP)/i) ? `${t.id} · ` : `${i + 1}. `}${t.item}`}
        sub={[SCN_TYPE[t.type] ?? t.type, (t.requirements ?? []).length ? `Requerimientos: ${t.requirements.join(", ")}` : null].filter(Boolean).join(" · ") || null}
        right={res ? RES_LBL[res] : form ? "Por probar" : "Sin resultado"}>
        {t.test_data && <p><span className="text-slate-400">Datos de prueba:</span> {t.test_data}</p>}
        {(t.steps ?? []).length > 0 && <div><p className="text-slate-400">Pasos:</p><ol className="list-decimal pl-4 space-y-0.5">{t.steps.map((st, x) => <li key={x}>{st}</li>)}</ol></div>}
        {(t.validations ?? []).length > 0 && <div><p className="text-slate-400">Qué revisar:</p><ul className="list-disc pl-4 space-y-0.5">{t.validations.map((v, x) => <li key={x}>{v}</li>)}</ul></div>}
        {t.expected && <p><span className="text-slate-400">Resultado esperado:</span> {t.expected}</p>}
        {!form && item?.comment && <p><span className="text-slate-400">Observaciones:</span> {item.comment}</p>}
        {form && (<>
          <div className="flex flex-wrap gap-2 pt-1">
            {[["ok", "Satisfactorio", CheckCircle2, "border-green-500 bg-green-500/15 text-green-300"], ["fail", "No satisfactorio", XCircle, "border-red-500 bg-red-500/15 text-red-300"], ["na", "No probado", Circle, "border-slate-400 bg-slate-500/20 text-slate-200"]].map(([v, l, Ic, on]) => (
              <button key={v} type="button" onClick={() => setAns(t, i, { result: a.result === v ? "" : v })}
                className={`flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${a.result === v ? on : "border-white/15 text-slate-300 hover:bg-white/5"}`}>
                <Ic size={13} />{l}</button>
            ))}
          </div>
          {a.result && a.result !== "ok" && (
            <textarea rows={2} value={a.comment ?? ""} onChange={e => setAns(t, i, { comment: e.target.value })}
              placeholder={a.result === "fail" ? "Explique qué pasó (obligatorio)" : "Motivo (opcional)"} className="w-full rounded-xl border border-white/10 bg-slate-900 p-2 text-sm" />
          )}
        </>)}
      </Fold>
    );
  };
  const groupTitle = g => g.st ? `${g.n}. ${g.st.title}` : (proc ? "Otros escenarios" : "Escenarios");

  const slides = [
    { id: "summary", label: "Resumen", Icon: Target, content: (<div>
          <div className={`rounded-xl border p-3 mb-2 ${c.verdict === "ready" ? TONE.ok[0] : c.verdict === "ready_with_warnings" ? TONE.partial[0] : TONE.fail[0]}`}>
            <div className="flex flex-wrap items-center gap-2">
              {(() => { const [, t, Ic] = c.verdict === "ready" ? TONE.ok : c.verdict === "ready_with_warnings" ? TONE.partial : TONE.fail; return <Ic size={16} className={t} />; })()}
              <span className="text-sm font-bold text-slate-100">{vl}</span>
              {alts.length > 0 && !decided && <span className="rounded-full px-2.5 py-0.5 text-xs font-bold bg-amber-500/15 text-amber-300">En espera de su decisión</span>}
              {decided && <span className="rounded-full px-2.5 py-0.5 text-xs font-bold bg-blue-500/15 text-blue-300">Decisión recibida</span>}
            </div>
            {c.headline && <p className="text-sm text-slate-200 mt-1.5">{c.headline}</p>}
          </div>
          {String(c.summary ?? "").split("\n").filter(Boolean).length > 0 && (
            <Fold title="Resumen del estado" isOpen={open.has("sum")} onToggle={() => toggle("sum")} lead={<Target size={15} className="mt-0.5 shrink-0 text-blue-300" />}>
              {String(c.summary ?? "").split("\n").filter(Boolean).map((p, i) => <p key={i} className="text-sm text-slate-300">{p}</p>)}
            </Fold>
          )}
          {run.steps?.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-2">
              {[["Corridas", c.runs_count ?? 1, "pending"], ["Pasos correctos", counts("pass"), "ok"], ["Pasos con falla", counts("fail"), counts("fail") ? "fail" : "pending"], ["Sin verificar", counts("skipped"), counts("skipped") ? "partial" : "pending"]].map(([l, v, tn]) => (
                <div key={l} className={`rounded-xl border p-2 text-center ${TONE[tn][0]}`}><p className={`text-lg font-bold ${TONE[tn][1]}`}>{v}</p><p className="text-[11px] text-slate-400">{l}</p></div>
              ))}
            </div>
          )}
          {checklist.length > 0 && !alts.length && (() => {
            const rs = checklist.map((t, i) => resOf(t, i));
            return (
              <div className="grid grid-cols-3 gap-2 mt-2">
                {[["Escenarios", checklist.length, "pending"], ["Satisfactorios", rs.filter(x => x === "ok").length, "ok"], ["Con falla", rs.filter(x => x === "fail").length, rs.some(x => x === "fail") ? "fail" : "pending"]].map(([l, v, tn]) => (
                  <div key={l} className={`rounded-xl border p-2 text-center ${TONE[tn][0]}`}><p className={`text-lg font-bold ${TONE[tn][1]}`}>{v}</p><p className="text-[11px] text-slate-400">{l}</p></div>
                ))}
              </div>
            );
          })()}
    </div>) },
    proc && { id: "process", label: "Proceso", Icon: Flag, content: (<div>
          <p className="text-xs text-slate-400 mb-2">Etapas del proceso que cubre el desarrollo, qué ocurre en cada sistema y qué escenarios de prueba corresponden a cada una.</p>
          <ExpandAll keys={proc.stages.map((st, k) => `proc:${k}`)} />
          {proc.stages.map((st, k) => {
            const g = scnGroups.find(x => x.st === st);
            const rs = (g?.items ?? []).map(({ t, i }) => resOf(t, i));
            const lanes = proc.lanes ?? [];
            return (
              <Fold key={k} tone={g ? groupTone(rs) : "pending"} isOpen={open.has(`proc:${k}`)} onToggle={() => toggle(`proc:${k}`)}
                lead={<span className={`mt-0.5 shrink-0 w-5 h-5 rounded-full text-[11px] font-bold flex items-center justify-center bg-slate-500/20 ${(TONE[g ? groupTone(rs) : "pending"])[1]}`}>{k + 1}</span>}
                title={st.title} sub={[st.external ? "Fuera de SAP" : null, (st.requirements ?? []).length ? `${st.requirements.length} requerimientos` : null, g ? `${g.items.length} escenarios` : null].filter(Boolean).join(" · ") || null}
                right={g ? `${rs.filter(x => x === "ok").length}/${rs.length}` : null}>
                {st.summary && <p className="text-sm text-slate-300">{st.summary}</p>}
                {lanes.filter(l => st.steps?.[l.id]).map(l => (
                  <div key={l.id} className="rounded-lg border border-white/10 p-2"><p className="text-[10px] uppercase tracking-wide text-slate-400">{l.name}</p><p className="text-xs text-slate-200">{st.steps[l.id]}</p></div>
                ))}
                {(st.requirements ?? []).length > 0 && <p><span className="text-slate-400">Requerimientos:</span> {st.requirements.join(", ")}</p>}
                {(st.standard ?? []).length > 0 && <p><span className="text-slate-400">Estándar SAP:</span> {st.standard.join(" · ")}</p>}
                {g && <div className="space-y-0.5">{g.items.map(({ t, i }) => { const rr = resOf(t, i); const [, tx, Ic] = TONE[RES_TONE[rr] ?? "pending"]; return <p key={t.id ?? i} className="flex items-start gap-1.5"><Ic size={12} className={`mt-0.5 shrink-0 ${tx}`} />{t.id ? `${t.id} · ` : ""}{t.item}</p>; })}</div>}
              </Fold>
            );
          })}
    </div>) },
    sec.dev_status && c.dev_status?.length > 0 && { id: "dev", label: "Estado del desarrollo", Icon: Code2, content: (<div>
            <div className="flex flex-wrap gap-2 mb-2 text-xs">
              {[["ok", "correctos"], ["partial", "parciales"], ["fail", "con falla"], ["pending", "pendientes"]].filter(([k]) => devCount(k)).map(([k, l]) => (
                <span key={k} className={`rounded-full border px-2.5 py-0.5 font-semibold ${TONE[k][0]} ${TONE[k][1]}`}>{devCount(k)} {l}</span>
              ))}
            </div>
            <ExpandAll keys={c.dev_status.map((d, i) => `dev:${i}`).filter((_, i) => c.dev_status[i].comment)} />
            {c.dev_status.map((d, i) => {
              const [, lbl] = DEV_ST[d.status] ?? DEV_ST.pending;
              return (
                <Fold key={i} tone={TONE[d.status] ? d.status : "pending"} title={d.item} right={lbl} isOpen={open.has(`dev:${i}`)} onToggle={() => toggle(`dev:${i}`)}>
                  {d.comment ? <p className="text-xs text-slate-300">{d.comment}</p> : null}
                </Fold>
              );
            })}
    </div>) },
    alts.length > 0 && { id: "alts", label: decided ? "Alternativas" : "Alternativas — elija una", Icon: Flag, content: (<div>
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
                {r.expired && <p className="text-xs text-red-300">Este enlace venció. Pida uno nuevo al consultor.</p>}
              </div>
            )}
    </div>) },
    !alts.length && (checklist.length > 0 || !isDraft) && { id: "tests", label: "Pruebas funcionales", Icon: CheckCircle2, content: (<div>
            {isDraft && <p className="text-xs text-slate-400 mb-2">En la página enviada, quien haga las pruebas responderá cada escenario y registrará el resultado, las incidencias, los comentarios y los adjuntos.</p>}
            {results && !tEdit && (
              <div className={`rounded-xl border p-3 mb-2 ${results.result === "ok" ? TONE.ok[0] : results.result === "failed" ? TONE.fail[0] : TONE.partial[0]}`}>
                <p className={`text-sm font-semibold ${(RES[results.result] ?? RES.incidents)[1]}`}>Resultado: {(RES[results.result] ?? RES.incidents)[0]}</p>
                <p className="text-xs text-slate-400">Registrado por {results.name} ({results.email}){results.at ? ` · ${new Date(results.at).toLocaleString("es")}` : ""}</p>
                {results.incidents && <p className="text-sm text-slate-300 mt-1"><b>Incidencias:</b> {results.incidents}</p>}
                {results.comment && <p className="text-sm text-slate-300 mt-1"><b>Comentarios:</b> {results.comment}</p>}
                {(results.files ?? []).length > 0 && <p className="text-xs text-slate-400 mt-1"><Paperclip size={12} className="inline mr-1" />{results.files.map(f => f.name).join(", ")}</p>}
                {!r.expired && <button type="button" onClick={() => { setTEdit(true); setTDone(false); setTResult(results.result ?? ""); setTInc(results.incidents ?? ""); setTCom(results.comment ?? ""); setName(results.name ?? ""); setEmail(results.email ?? "");
                  setTAns(Object.fromEntries((results.items ?? []).map(it => [it.id, { result: it.result, comment: it.comment }]))); setTFiles(results.files ?? []); }}
                  className="mt-2 text-xs text-blue-300 hover:text-blue-200">Actualizar los resultados</button>}
              </div>
            )}
            {checklist.length > 0 && (results && !tEdit ? true : (showResultsForm || isDraft)) && (<>
              <p className="text-sm text-slate-300 mb-1">{(showResultsForm || isDraft)
                ? (c.test_plan ? "Escenarios del plan de pruebas funcionales, agrupados por etapa del proceso: abra cada uno, ejecútelo con sus pasos y datos, e indique si el resultado fue satisfactorio." : "Lista de pruebas: abra cada punto e indique si el resultado fue satisfactorio.")
                : "Resultado de cada escenario, por etapa del proceso."}</p>
              {c.test_plan?.url && <p className="text-xs text-slate-400 mb-2">Plan completo ({c.test_plan.count} escenarios, con la matriz de cobertura de los requerimientos): <a href={`/doc?u=${encodeURIComponent(c.test_plan.url)}`} target="_blank" rel="noreferrer" className="text-blue-300 underline">abrir el plan de pruebas</a></p>}
              <ExpandAll keys={scnGroups.map(g => g.key)} />
              {scnGroups.map(g => {
                const rs = g.items.map(({ t, i }) => resOf(t, i));
                const single = scnGroups.length === 1 && !g.st;
                if (single) return <div key={g.key}>{g.items.map(scenarioCard)}</div>;
                return (
                  <Fold key={g.key} tone={groupTone(rs)} isOpen={open.has(g.key)} onToggle={() => toggle(g.key)}
                    lead={g.n ? <span className={`mt-0.5 shrink-0 w-5 h-5 rounded-full text-[11px] font-bold flex items-center justify-center bg-slate-500/20 ${TONE[groupTone(rs)][1]}`}>{g.n}</span> : undefined}
                    title={groupTitle(g)} sub={g.st?.summary ? String(g.st.summary).slice(0, 160) + (String(g.st.summary).length > 160 ? "…" : "") : null}
                    right={`${rs.filter(x => x === "ok").length}/${rs.length}${rs.some(x => x === "fail") ? ` · ${rs.filter(x => x === "fail").length} ✗` : ""}`}>
                    <div className="-ml-5 space-y-0">{g.items.map(scenarioCard)}</div>
                  </Fold>
                );
              })}
            </>)}
            {tDone && <p className="mt-2 text-sm text-green-300 flex items-center gap-1.5"><CheckCircle2 size={15} />Resultados registrados. Gracias, el equipo los revisará.</p>}
            {!isDraft && !results && r.expired && <p className="text-xs text-red-300">Este enlace venció. Pida uno nuevo al consultor.</p>}
    </div>) },
    !alts.length && (checklist.length > 0 || !isDraft) && (showResultsForm || isDraft) && { id: "results", label: "Resultado general y adjuntos", Icon: Paperclip, content: (<div className="space-y-3">
                  <div className={tile}>
                    <p className="text-sm font-semibold text-slate-100 mb-2">Resultado general de las pruebas</p>
                    <div className="flex flex-wrap gap-2">
                      {[["ok", "Satisfactorias", CheckCircle2, "border-green-500 bg-green-500/15 text-green-300"], ["incidents", "Con incidencias", AlertTriangle, "border-amber-500 bg-amber-500/15 text-amber-300"], ["failed", "No satisfactorias", XCircle, "border-red-500 bg-red-500/15 text-red-300"]].map(([v, l, Ic, on]) => (
                        <button key={v} type="button" onClick={() => setTResult(v)}
                          className={`flex items-center gap-1.5 rounded-xl border px-3 py-2 text-sm font-semibold transition-colors ${tResult === v ? on : "border-white/15 text-slate-300 hover:bg-white/5"}`}>
                          <Ic size={14} />{l}</button>
                      ))}
                    </div>
                  </div>
                  {tResult && tResult !== "ok" && (
                    <textarea rows={4} value={tInc} onChange={e => setTInc(e.target.value)} placeholder="Incidencias: indique cuáles (pasos, datos usados, qué se esperaba y qué se obtuvo)" className="w-full rounded-xl border border-white/10 bg-slate-900 p-2 text-sm" />
                  )}
                  <textarea rows={3} value={tCom} onChange={e => setTCom(e.target.value)} placeholder="Comentarios sobre las pruebas (opcional)" className="w-full rounded-xl border border-white/10 bg-slate-900 p-2 text-sm" />
                  <div className={tile}>
                    <p className="text-sm font-semibold text-slate-100 mb-2 flex items-center gap-1.5"><Paperclip size={14} />Archivos adjuntos</p>
                    <label className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 px-3 py-1.5 text-xs text-slate-200 cursor-pointer hover:bg-white/5">
                      {upBusy ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />}Adjuntar notas o pantallas
                      <input type="file" multiple className="hidden" disabled={isDraft || upBusy || tFiles.length >= maxFiles} onChange={upload}
                        accept="image/*,.pdf,.txt,.csv,.doc,.docx,.xls,.xlsx,.pptx" />
                    </label>
                    {isDraft && <span className="ml-2 text-[11px] text-amber-300">Disponible en el informe enviado.</span>}
                    <span className="block mt-1 text-[11px] text-slate-500">Notas de las pruebas o pantallas: hasta {maxFiles} archivos de {maxMb} MB (imágenes, PDF, Word, Excel, texto).</span>
                    {tFiles.length > 0 && (
                      <ul className="mt-1 text-xs text-slate-300 space-y-0.5">
                        {tFiles.map((f, i) => <li key={f.path} className="flex items-center gap-1"><Paperclip size={11} />{f.name}<button type="button" onClick={() => setTFiles(p => p.filter((_, k) => k !== i))} className="text-slate-500 hover:text-red-300 ml-1"><X size={11} /></button></li>)}
                      </ul>
                    )}
                  </div>
    </div>) },
    sec.pending && c.pending?.filter(p => String(p).trim()).length > 0 && { id: "pending", label: "Pendientes", Icon: AlertTriangle, content: (<div>
            <ExpandAll keys={pendingGroups.map(([cat]) => `pend:${cat}`)} />
            {pendingGroups.map(([cat, items]) => {
              const [Ic, color] = catLook(cat);
              const k = `pend:${cat}`;
              return (
                <div key={cat} className="rounded-xl border mb-2 shadow-sm" style={{ borderColor: color + "66", background: color + "14" }}>
                  <button type="button" onClick={() => toggle(k)} className="w-full text-left flex items-center gap-2 p-3">
                    <span className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0" style={{ background: color + "22", color }}><Ic size={15} /></span>
                    <span className="flex-1 text-sm font-semibold" style={{ color }}>{cat}</span>
                    <span className="text-[11px] text-slate-400">{items.length}</span>
                    <ChevronDown size={15} className={`text-slate-400 transition-transform ${open.has(k) ? "rotate-180" : ""}`} />
                  </button>
                  {open.has(k) && <ul className="list-disc pl-12 pr-3 pb-3 space-y-1 text-sm text-slate-200">{items.map((t, x) => <li key={x}>{t}</li>)}</ul>}
                </div>
              );
            })}
    </div>) },
    (sec.run || full) && run.steps?.length > 0 && { id: "run", label: "Detalle de la última corrida", Icon: Play, content: (<div>
            <p className="text-xs text-slate-400 mb-2">
              {run.at ? new Date(run.at).toLocaleString("es") : ""}{run.env ? ` · ${run.env}` : ""} · Solo lectura en SAP
              {r.can_full && !full && <> · <a href="?full=1" target="_blank" rel="noreferrer" className="text-blue-300 underline">Ver el detalle completo en otra página</a></>}
            </p>
            {run.runtime && (
              <div className={`rounded-xl border p-2 mb-2 text-xs font-semibold ${run.runtime.called === "yes" ? `${TONE.ok[0]} text-green-300` : run.runtime.called === "no" ? `${TONE.fail[0]} text-red-300` : `${TONE.partial[0]} text-amber-300`}`}>
                Ejecución por el estándar: {run.runtime.called === "yes" ? "confirmada" : run.runtime.called === "no" ? "no se ejecuta" : "no confirmada"}</div>
            )}
            {run.notes && (
              <Fold title="Datos de prueba utilizados" isOpen={open.has("data") || full} onToggle={() => toggle("data")} lead={<Database size={15} className="mt-0.5 shrink-0 text-blue-300" />}>
                <p className="whitespace-pre-wrap">{run.notes}</p>
              </Fold>
            )}
            <ExpandAll keys={run.steps.map((s, i) => `s${i}`)} />
            {run.steps.map((s, i) => {
              const k = `s${i}`;
              const tn = s.result === "pass" ? "ok" : s.result === "fail" ? "fail" : s.result === "warn" ? "partial" : "pending";
              const body = s.objective || s.evidence || (s.detail && s.result !== "pass");
              return (
                <Fold key={k} tone={tn} title={`${s.n}. ${s.title}`} right={(PILL[s.result] ?? PILL.pending)[0]} isOpen={full || open.has(k)} onToggle={() => toggle(k)}>
                  {body ? (<>
                    {s.objective && <p><b>Verifica:</b> {s.objective}</p>}
                    {s.evidence && <p><b>Evidencia:</b> {s.evidence}</p>}
                    {s.detail && s.result !== "pass" && <p><b>Qué hacer:</b> {s.detail}</p>}
                  </>) : null}
                </Fold>
              );
            })}
    </div>) },
  ].filter(Boolean);
  const infoRows = [["Caso", `${r.case_ref ? r.case_ref + " — " : ""}${r.case_title ?? ""}`], ["Proyecto", r.project],
    ["Estado", stLabel(r.case_status) + (r.case_status === "standby" && r.prev_case_status ? ` (desde ${stLabel(r.prev_case_status)})` : "")],
    ["Prioridad", PRIORITY_ES[r.priority] ?? r.priority], ["Área SAP", r.area_sap], ["Consultor(es)", (r.consultants ?? []).join(", ") || r.creator_name],
    ["Ambiente de las pruebas", run.env ? `${run.env}${run.client ? ` · mandante ${run.client}` : ""}` : null],
    ["Fecha del informe", r.sent_at ? new Date(r.sent_at).toLocaleDateString("es") : null], ["Preparado por", r.creator_name], ["Veredicto", vl],
    ["Enlace válido hasta", r.expires_at ? new Date(r.expires_at).toLocaleDateString("es") : null]].filter(([, v]) => v);
  const firstSlide = slides[0]?.id;   // the report opens on the summary

  return (
    <div className={dark ? "arena-dark" : "tr-light"} style={{ ...(dark ? BG : BG_LIGHT), height: "100dvh", display: "flex", overflow: "hidden" }}>
      {!dark && <style>{LIGHT_CSS}</style>}
      {/* Side bar (full height): logo and name of the platform, case information */}
      <aside className="tr-dark arena-dark hidden sm:flex flex-col w-56 lg:w-64 flex-shrink-0 border-r border-white/10 text-white"
        style={SIDEBAR_BG}>
        <div className="py-5 px-4 border-b border-blue-900 flex flex-col items-center gap-2 flex-shrink-0">
          <NovaLogo size={80} />
          <div className="text-center">
            <div className="font-bold text-sm">
              {(() => { const parts = String(r.platform?.name || "Arena Solutions Platform").split(" ");
                return parts.length > 1 ? <><span style={{ color: "#4F6EF7" }}>{parts[0]}</span> <span className="text-white">{parts.slice(1).join(" ")}<Tm /></span></> : <span style={{ color: "#4F6EF7" }}>{parts[0]}<Tm /></span>; })()}
            </div>
            <div className="text-xs text-blue-300">Informe de pruebas técnicas</div>
          </div>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">Información del caso</p>
          <div className="space-y-2.5 text-sm">
            {infoRows.map(([l, v]) => (
              <div key={l}><span className="text-slate-500 block text-[10px] uppercase tracking-wide">{l}</span>
                <span className={`block break-words ${l === "Veredicto" ? vc + " inline-block rounded-full px-2 py-0.5 text-xs font-bold mt-0.5" : "text-slate-100"}`}>{v}</span></div>
            ))}
          </div>
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col">
      {/* Fixed header: report, case detail and lifecycle */}
      <header className="flex-shrink-0 border-b border-white/10 bg-[#0B0F1A]/95">
        <div className="px-4 sm:px-[72px] pt-3 pb-2">
          <div className="flex items-center gap-3">
            <div className="sm:hidden" style={{ position: "relative", zIndex: 0, isolation: "isolate" }}><NovaLandingMark size={36} /></div>
            <div className="min-w-0 flex-1">
              <h1 className="text-base sm:text-lg font-bold leading-tight truncate">Informe de pruebas técnicas{r.case_ref ? ` — ${r.case_ref}` : ""}</h1>
              <p className="text-xs text-slate-400 truncate">{r.case_title}{r.project ? ` · Proyecto ${r.project}` : ""}{r.creator_name ? ` · Preparado por ${r.creator_name}` : ""}</p>
            </div>
            <span className={`hidden sm:inline rounded-full px-2.5 py-0.5 text-xs font-bold whitespace-nowrap ${vc}`}>{vl}</span>
            <button type="button" onClick={() => toggle("hdr")} className="sm:hidden text-xs text-blue-300 flex items-center gap-1">{open.has("hdr") ? <ChevronDown size={13} /> : <ChevronRight size={13} />}Detalle</button>
          </div>
          {isDraft && <div className="mt-2 rounded-lg border border-dashed border-slate-500 bg-slate-800/60 px-3 py-1 text-[11px] text-slate-300">VISTA PREVIA — el informe todavía no se ha enviado; el cliente verá esta misma página.</div>}
          {/* Case information on phones (on wider screens it is in the side bar) */}
          <div className={`${open.has("hdr") ? "grid" : "hidden"} sm:hidden grid-cols-2 gap-x-4 gap-y-1.5 mt-2 text-xs`}>
            {infoRows.map(([l, v]) => (
              <div key={l} className="min-w-0"><span className="text-slate-500 block text-[10px] uppercase tracking-wide">{l}</span><span className="text-slate-100 block break-words">{v}</span></div>
            ))}
          </div>
          {sec.roadmap && <div className={`${open.has("hdr") ? "block" : "hidden"} sm:block mt-2`}>
          <div className="overflow-x-auto -mx-1 px-1">
            <div className="relative flex items-start justify-between" style={{ minWidth: Math.max(480, flow.length * 72) }}>
              <div className="absolute top-3 left-3 right-3 h-0.5 z-0"
                style={{ background: `linear-gradient(to right, #4F6EF7 ${progressPct}%, ${dark ? "#334155" : "#cbd5e1"} ${progressPct}%)` }} />
              {flow.map((st, i) => {
                const done = curIsTerminal || i < curIdx;
                const active = !curIsTerminal && i === curIdx;
                const Icon = STAGE_ICON[st.key] ?? Flag;
                return (
                  <div key={st.key} className="relative z-10 flex flex-col items-center flex-1 gap-1">
                    <div className="w-6 h-6 rounded-full flex items-center justify-center"
                      style={{ background: done || active ? st.color : (dark ? "#111827" : "#ffffff"), border: done || active ? "none" : `2px solid ${dark ? "#334155" : "#cbd5e1"}`,
                               boxShadow: active ? `0 0 0 4px ${st.color}40` : undefined }}>
                      {done ? <Check size={11} color="#fff" /> : <Icon size={11} color={active ? "#fff" : "#64748b"} />}
                    </div>
                    <span className="text-[10.5px] leading-tight font-semibold text-center px-0.5"
                      style={{ color: active ? st.color : done ? (dark ? "#cbd5e1" : "#334155") : "#64748b" }}>{stLabel(st.key, st.label)}</span>
                  </div>
                );
              })}
            </div>
          </div>
          {terminals.length > 0 && (
            <div className="flex items-center gap-2 pt-1.5 mt-1.5 flex-wrap">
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
        </div>
      </header>

        <div className="flex-1 min-h-0 flex">
        {/* Cards */}
        <main ref={mainRef} className="flex-1 min-w-0 min-h-0 overflow-y-auto sm:overflow-hidden pt-3">
          <div className="px-2 sm:px-3">
            <CardCarousel slides={slides} active={slide ?? firstSlide} onActiveChange={setSlide} height={Math.max(320, mainH - 56)} />
          </div>
        </main>
        </div>

      {/* Fixed footer: who answers and the send button */}
      <footer className="flex-shrink-0 border-t border-white/10 bg-[#0B0F1A]/95">
        <div className="px-3 sm:px-[72px] py-2 grid grid-cols-2 sm:flex sm:items-center gap-2">
          {footerMode ? (<>
            <input value={name} onChange={e => setName(e.target.value)} placeholder={footerMode === "results" ? "Nombre de quien hizo las pruebas" : "Su nombre"} className="flex-1 min-w-0 rounded-xl border border-white/10 bg-slate-900 p-2 text-sm disabled:opacity-60" />
            <input value={email} onChange={e => setEmail(e.target.value)} type="email" placeholder="Correo" className="flex-1 min-w-0 rounded-xl border border-white/10 bg-slate-900 p-2 text-sm disabled:opacity-60" />
            {footerMode === "results" ? (
                <button type="button" disabled={isDraft || resultsBlocked} title={isDraft ? "Vista previa: los resultados se envían desde el informe enviado" : undefined} onClick={submitResults} className="col-span-2 rounded-xl bg-[#4F6EF7] px-4 py-2 text-sm font-bold text-white disabled:opacity-50 whitespace-nowrap">
                  {busy ? <Loader2 size={14} className="animate-spin inline" /> : "Enviar resultados"}</button>
              ) : (
                <button type="button" disabled={isDraft || busy || !alt || !name.trim()} onClick={decide} className="col-span-2 rounded-xl bg-[#4F6EF7] px-4 py-2 text-sm font-bold text-white disabled:opacity-50 whitespace-nowrap">
                  {busy ? <Loader2 size={14} className="animate-spin inline" /> : "Confirmar decisión"}</button>
              )}
          </>) : (
            <p className="col-span-2 text-xs text-slate-400 flex-1">{decided ? "Decisión registrada. Gracias." : results ? `Resultados registrados por ${results.name}.` : r.expired ? "Este enlace venció. Pida uno nuevo al consultor." : ""}</p>
          )}
        </div>
        {(err || isDraft || (footerMode === "results" && resultsBlocked && !busy)) && (
          <div className="px-4 sm:px-[72px] pb-2 -mt-1">
            {err ? <p className="text-xs text-red-300">{err}</p>
              : isDraft ? <p className="text-[11px] text-amber-300">Vista previa: puede probar el formulario; {alts.length ? "la decisión se confirma" : "los resultados se envían"} desde el informe enviado al cliente.</p>
              : <p className="text-[11px] text-slate-500">{!tResult ? "Elija el resultado general de las pruebas." : missingAns ? "Responda cada punto de la lista; los no satisfactorios necesitan una explicación." : !name.trim() || !emailOk ? "Escriba su nombre y un correo válido." : "Indique las incidencias."}</p>}
          </div>
        )}
      </footer>
      </div>
    </div>
  );
}
