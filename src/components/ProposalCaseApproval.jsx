// Approval of one case of a customer proposal (the customer approved it on its own, e.g. by e-mail, before deciding the
// whole proposal): who approved it, a note (how / evidence) and where the case goes —
//   Estimated   → published in the Arena (public case) to be served;
//   In progress → served by its own team (private case), only with a consultant already assigned.
// It sets the budget from the proposal, approves the spec and marks the case as committed (proposal_accept_case).
// Shown in the proposal (Project → Proposals, sent proposal) and in the case while it is in Proposal pending.
import { useEffect, useState } from "react";
import { CheckCircle2, Hourglass, Loader2, ThumbsUp, X } from "lucide-react";
import { supabase } from "../lib/supabase.js";

const OPEN = ["sent", "viewed", "changes_requested"];

function ApproveForm({ proposal, c, L, onDone, onCancel }) {
  const [target, setTarget] = useState(c.hasConsultant ? "in_progress" : "estimated");
  const [by, setBy] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const names = [...new Set((proposal.recipients ?? []).map(r => r.name).filter(Boolean))];
  async function go() {
    if (!by.trim()) { setErr(L("Say who approved it.", "Indique quién lo aprobó.")); return; }
    setBusy(true); setErr(null);
    const { data, error } = await supabase.rpc("proposal_accept_case", { p_proposal: proposal.id, p_case: c.id, p_target: target, p_by_name: by.trim(), p_note: note.trim() || null });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    onDone?.(target, data);
  }
  const opt = (key, title, sub, disabled) => (
    <label className={`flex items-start gap-2 rounded-lg border px-2.5 py-2 text-xs ${disabled ? "opacity-50" : "cursor-pointer"} ${target === key ? "border-blue-400 bg-blue-50/60 dark:bg-blue-500/10" : "border-gray-200 dark:border-white/10"}`}>
      <input type="radio" className="mt-0.5" disabled={disabled} checked={target === key} onChange={() => setTarget(key)} />
      <span><span className="block font-semibold text-gray-800 dark:text-white">{title}</span><span className="block text-gray-500 dark:text-gray-400">{sub}</span></span>
    </label>
  );
  return (
    <div className="rounded-xl border border-blue-200 dark:border-blue-500/30 bg-white dark:bg-gray-900 p-3 space-y-2">
      <div className="flex items-center gap-2">
        <ThumbsUp size={14} className="text-blue-600" />
        <p className="text-sm font-semibold text-gray-800 dark:text-white flex-1 min-w-0 truncate">{L("Approved by the customer", "Aprobado por el cliente")} — {c.title}</p>
        <button type="button" onClick={onCancel} className="p-1 text-gray-400 hover:text-gray-600"><X size={14} /></button>
      </div>
      <div className="grid sm:grid-cols-2 gap-2">
        {opt("estimated", L("Estimated — publish in the Arena", "Estimado — publicar en Arena"), L("Public case: consultants apply to serve it.", "Caso público: los consultores postulan para atenderlo."), false)}
        {opt("in_progress", L("In progress — private", "En progreso — privado"),
          c.hasConsultant ? L("Served by the consultant already assigned.", "Lo atiende el consultor ya asignado.") : L("Assign a consultant to the case first.", "Primero asigne un consultor al caso."), !c.hasConsultant)}
      </div>
      <div className="grid sm:grid-cols-2 gap-2">
        <input list={`pca-names-${c.id}`} value={by} onChange={e => setBy(e.target.value)} placeholder={L("Approved by (customer)", "Aprobado por (cliente)")}
          className="rounded-lg border border-gray-200 dark:border-white/15 bg-white dark:bg-gray-900 px-2 py-1.5 text-xs" />
        <datalist id={`pca-names-${c.id}`}>{names.map(n => <option key={n} value={n} />)}</datalist>
        <input value={note} onChange={e => setNote(e.target.value)} placeholder={L("How (e.g. e-mail of Dec 8)", "Cómo (p. ej. correo del 8 dic)")}
          className="rounded-lg border border-gray-200 dark:border-white/15 bg-white dark:bg-gray-900 px-2 py-1.5 text-xs" />
      </div>
      <p className="text-[11px] text-gray-500">{L("The case takes its budget from the proposal, its spec is approved and it is marked as committed. The rest of the proposal stays open.",
        "El caso toma su presupuesto de la propuesta, su spec queda aprobada y se marca como comprometido. El resto de la propuesta sigue abierta.")}</p>
      {err && <p className="text-xs text-red-500">{err}</p>}
      <div className="flex justify-end">
        <button type="button" onClick={go} disabled={busy} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-[#4F6EF7] hover:bg-[#3d5bea] disabled:opacity-50">
          {busy ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}{L("Confirm approval", "Confirmar aprobación")}
        </button>
      </div>
    </div>
  );
}

async function casesOf(ids) {
  if (!ids?.length) return [];
  const { data } = await supabase.from("cases").select("id, title, status, case_assignments(consultant_id, is_active)").in("id", ids);
  return (data ?? []).map(c => ({ ...c, hasConsultant: (c.case_assignments ?? []).some(a => a.is_active !== false) }))
    .sort((a, b) => String(a.title).localeCompare(String(b.title)));
}

/** Proposal view (sent): its cases, with the approval of each one still waiting. */
export function ProposalCasesApproval({ proposal, L, onChanged }) {
  const [cases, setCases] = useState([]);
  const [open, setOpen] = useState(null);
  const load = () => casesOf(proposal.case_ids).then(setCases).catch(() => {});
  useEffect(() => { load(); }, [proposal.id, (proposal.case_ids ?? []).join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!OPEN.includes(proposal.status) || !cases.length) return null;
  const pending = cases.filter(c => c.status === "proposal_pending");
  return (
    <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-white/10 rounded-xl p-4 space-y-2">
      <p className="text-sm font-semibold text-gray-800 dark:text-white">{L("Cases of the proposal", "Casos de la propuesta")}
        <span className="ml-2 text-xs font-normal text-gray-500">{pending.length} {L("waiting for the customer", "esperando al cliente")}</span></p>
      <p className="text-[11px] text-gray-500">{L("If the customer approves a case on its own (e.g. by e-mail), record it here; the case leaves Proposal pending.",
        "Si el cliente aprueba un caso por separado (p. ej. por correo), regístrelo aquí; el caso sale de Propuesta pendiente.")}</p>
      <div className="space-y-1.5">
        {cases.map(c => (
          <div key={c.id}>
            <div className="flex items-center gap-2 text-xs rounded-lg border border-gray-100 dark:border-white/10 px-2 py-1.5">
              {c.status === "proposal_pending" ? <Hourglass size={12} className="text-amber-500" /> : <CheckCircle2 size={12} className="text-emerald-500" />}
              <span className="flex-1 min-w-0 truncate text-gray-700 dark:text-gray-200">{c.title}</span>
              {c.status === "proposal_pending"
                ? (open !== c.id && <button type="button" onClick={() => setOpen(c.id)} className="text-blue-600 hover:underline font-semibold">{L("Approved by the customer", "Aprobado por el cliente")}</button>)
                : <span className="text-gray-500">{c.status.replace(/_/g, " ")}</span>}
            </div>
            {open === c.id && <div className="mt-1.5"><ApproveForm proposal={proposal} c={c} L={L} onCancel={() => setOpen(null)} onDone={() => { setOpen(null); load(); onChanged?.(); }} /></div>}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Case screen: while the case waits for its proposal, the team can record that the customer approved it. */
export function CaseProposalPendingBanner({ caseData, L, onApproved }) {
  const [proposal, setProposal] = useState(null);
  const [canManage, setCanManage] = useState(false);
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(null);
  const [hasConsultant, setHasConsultant] = useState(false);
  useEffect(() => {
    if (caseData.status !== "proposal_pending") return;
    let off = false;
    (async () => {
      const { data } = await supabase.from("project_proposals").select("id, title, status, recipients, case_ids, project_id, sent_at")
        .contains("case_ids", [caseData.id]).in("status", OPEN).order("created_at", { ascending: false }).limit(1);
      const p = data?.[0] ?? null;
      if (off) return;
      setProposal(p);
      if (p) supabase.rpc("can_manage_proposals", { p_project: p.project_id }).then(({ data: ok }) => { if (!off) setCanManage(ok === true); });
      const { data: ca } = await supabase.from("case_assignments").select("is_active").eq("case_id", caseData.id);
      if (!off) setHasConsultant((ca ?? []).some(a => a.is_active !== false));
    })().catch(() => {});
    return () => { off = true; };
  }, [caseData.id, caseData.status]);
  if (done) return (
    <div className="rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 px-3 py-2 text-sm text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
      <CheckCircle2 size={15} />{L(`Approved by the customer — the case moved to ${done === "in_progress" ? "In progress" : "Estimated"}.`, `Aprobado por el cliente — el caso pasó a ${done === "in_progress" ? "En progreso" : "Estimado"}.`)}
    </div>
  );
  if (caseData.status !== "proposal_pending" || !proposal) return null;
  return (
    <div className="space-y-2">
      <div className="rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-3 py-2 flex flex-wrap items-center gap-2 text-sm">
        <Hourglass size={15} className="text-amber-600" />
        <span className="flex-1 min-w-0 text-amber-900 dark:text-amber-200">{L("Waiting for the customer's decision on the proposal", "Esperando la decisión del cliente sobre la propuesta")} «{proposal.title}»</span>
        {canManage && !open && <button type="button" onClick={() => setOpen(true)} className="text-xs font-semibold text-blue-700 dark:text-blue-300 hover:underline">{L("Approved by the customer", "Aprobado por el cliente")}</button>}
      </div>
      {open && <ApproveForm proposal={proposal} c={{ id: caseData.id, title: caseData.title, hasConsultant }} L={L}
        onCancel={() => setOpen(false)} onDone={target => { setOpen(false); setDone(target); onApproved?.(target); }} />}
    </div>
  );
}
