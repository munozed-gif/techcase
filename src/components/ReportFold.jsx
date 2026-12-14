// Blueprint-style cards shared by the public pages (technical tests report, questions for the customer):
// coloured by status, folded until opened.
import { AlertTriangle, CheckCircle2, ChevronDown, Circle, XCircle } from "lucide-react";

export const TONE = {
  ok: ["border-green-500/50 bg-green-500/10", "text-green-300", CheckCircle2],
  fail: ["border-red-500/50 bg-red-500/10", "text-red-300", XCircle],
  partial: ["border-amber-500/50 bg-amber-500/10", "text-amber-300", AlertTriangle],
  pending: ["border-white/15 bg-slate-700/40", "text-slate-300", Circle],
};
export function Fold({ tone = "pending", title, sub, right, isOpen, onToggle, children, lead }) {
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
