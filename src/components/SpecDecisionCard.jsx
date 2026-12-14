// Spec tab → analysis pipeline: the customer decision after the technical tests (chosen alternative) and the
// read-only investigation of that alternative in SAP, which the compiled context, the analysis and the regenerated
// spec use (src/lib/specDecision.js). The investigation can be run again with instructions.
import { useState } from "react";
import { AlertTriangle, BookmarkPlus, CheckCircle2, ChevronDown, ChevronRight, Gavel, Loader2, Search } from "lucide-react";

const ACTION_TONE = {
  New: "bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300", Modify: "bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300",
  Reuse: "bg-green-50 text-green-700 dark:bg-green-900/30 dark:text-green-300", Remove: "bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300",
};

// Collapsible section of the investigation (folded by default).
function FoldBox({ open, onToggle, title, warn, children }) {
  return (
    <div className={`rounded-lg border text-[11px] ${warn ? "border-amber-200 dark:border-amber-500/30" : "border-gray-100 dark:border-gray-700"}`}>
      <button type="button" onClick={onToggle} className="w-full flex items-center gap-1.5 px-2 py-1.5 text-left font-semibold hover:bg-gray-50 dark:hover:bg-white/5">
        {warn && <AlertTriangle size={11} className="text-amber-500" />}{title}
        <ChevronDown size={12} className={`ml-auto text-gray-400 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && <div className="px-2.5 pb-2 pt-1.5 border-t border-gray-100 dark:border-gray-700">{children}</div>}
    </div>
  );
}

// Saving what the case confirmed as knowledge of the module (Settings → Hints per module), so the next cases find it.
function SaveHintForm({ dec, es, hints, caseTitle, onSave, onClose }) {
  const L = (en, sp) => (es ? sp : en);
  const inv = dec.investigation;
  const [target, setTarget] = useState(hints.length ? "0" : "new");
  const [name, setName] = useState("");
  const [match, setMatch] = useState("");
  const [text, setText] = useState(`${inv.extension_point}${inv.called === "yes" ? " (confirmed at runtime" : " (found"} in case ${caseTitle}, ${String(inv.at).slice(0, 10)}). ${inv.summary}`);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const inp = "w-full border border-gray-200 dark:border-gray-600 rounded-lg px-2 py-1 text-[11px] bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-100";
  async function save() {
    if (!text.trim() || (target === "new" && (!name.trim() || !match.trim()))) { setErr(L("Fill in the module, its match terms and the hint.", "Completa el módulo, sus términos y la pista.")); return; }
    setBusy(true); setErr(null);
    const next = target === "new" ? [...hints, { name: name.trim(), match: match.trim(), hint: text.trim() }]
      : hints.map((h, i) => (String(i) === target ? { ...h, hint: `${String(h.hint ?? "").trim()} ${text.trim()}`.trim() } : h));
    try { await onSave(next); onClose(true); } catch (e) { setErr(e?.message ?? String(e)); }
    setBusy(false);
  }
  return (
    <div className="rounded-lg border border-violet-200 dark:border-violet-900/50 bg-violet-50/40 dark:bg-violet-900/10 p-2 space-y-1.5">
      <p className="font-semibold text-gray-800 dark:text-gray-100">{L("Save as module knowledge", "Guardar como pista del módulo")}</p>
      <p className="text-gray-500">{L("Added to the hints per module (Settings → SAP MCP ADT Policy): the investigations of the next cases of that module will use it. Write it so it helps any case, not only this one.", "Se agrega a las pistas por módulo (Configuración → Política SAP MCP ADT): las investigaciones de los próximos casos de ese módulo la usarán. Escríbela para que sirva a cualquier caso, no solo a este.")}</p>
      <select value={target} onChange={e => setTarget(e.target.value)} className={inp}>
        {hints.map((h, i) => <option key={i} value={String(i)}>{L("Add to", "Agregar a")}: {h.name || `#${i + 1}`}</option>)}
        <option value="new">{L("New module…", "Módulo nuevo…")}</option>
      </select>
      {target === "new" && (<>
        <input value={name} onChange={e => setName(e.target.value)} placeholder={L("Module name (e.g. SAP EWM)", "Nombre del módulo (p. ej. SAP EWM)")} className={inp} />
        <input value={match} onChange={e => setMatch(e.target.value)} placeholder={L("Match terms, comma-separated (e.g. /SCWM/, warehouse task)", "Términos, separados por coma (p. ej. /SCWM/, tarea de almacén)")} className={inp} />
      </>)}
      <textarea rows={4} value={text} onChange={e => setText(e.target.value)} className={inp} />
      <div className="flex gap-2">
        <button type="button" disabled={busy} onClick={save} className="px-2.5 py-1 rounded-lg bg-violet-600 text-white font-semibold disabled:opacity-50 flex items-center gap-1">
          {busy && <Loader2 size={11} className="animate-spin" />}{L("Save hint", "Guardar pista")}</button>
        <button type="button" onClick={() => onClose(false)} className="px-2 py-1 text-gray-500">{L("Cancel", "Cancelar")}</button>
      </div>
      {err && <p className="text-red-600">{err}</p>}
    </div>
  );
}

export function SpecDecisionCard({ dec, es, busy, err, onInvestigate, locked, hints = [], caseTitle = "", onSaveHint, onRuntime }) {
  const L = (en, sp) => (es ? sp : en);
  const [instructions, setInstructions] = useState("");
  const [open, setOpen] = useState(false);   // folded by default
  const [hintForm, setHintForm] = useState(false);
  const [hintSaved, setHintSaved] = useState(false);
  const [rtForm, setRtForm] = useState(false);
  const [rtNote, setRtNote] = useState("");
  const [rtBusy, setRtBusy] = useState(false);
  const [openObj, setOpenObj] = useState(() => new Set());   // investigation objects / sections whose detail is open (folded by default)
  const togObj = k => setOpenObj(o => { const n = new Set(o); n.has(k) ? n.delete(k) : n.add(k); return n; });
  if (!dec) return null;
  const inv = dec.investigation;
  const actionLabel = a => ({ New: L("New", "Nuevo"), Modify: L("Modify", "Modificar"), Reuse: L("Reuse", "Reutilizar"), Remove: L("Remove", "Eliminar") })[a] ?? a;
  return (
    <div className={`rounded-xl border p-3 ${inv ? "border-green-200 dark:border-green-900/40 bg-green-50/30 dark:bg-green-900/10" : "border-amber-200 dark:border-amber-900/40 bg-amber-50/30 dark:bg-amber-900/10"}`}>
      <button type="button" onClick={() => setOpen(o => !o)} className="w-full flex items-start gap-2 text-left">
        <Gavel size={14} className="text-violet-600 mt-0.5 shrink-0" />
        <span className="flex-1 min-w-0">
          <span className="text-xs font-semibold text-gray-800 dark:text-gray-100 block">{L("Customer decision (technical tests report)", "Decisión del cliente (informe de pruebas técnicas)")}</span>
          <span className="text-[11px] text-gray-600 dark:text-gray-300 block">{dec.chosen.title}</span>
          <span className="text-[10px] text-gray-400 block">{new Date(dec.decidedAt).toLocaleString(es ? "es" : "en", { dateStyle: "short", timeStyle: "short" })}{dec.by ? ` · ${dec.by}` : ""}
            {" · "}{inv ? L("investigated in SAP", "investigada en SAP") : L("not investigated yet", "sin investigar")}</span>
        </span>
        {open ? <ChevronDown size={13} className="text-gray-400" /> : <ChevronRight size={13} className="text-gray-400" />}
      </button>
      {open && (
        <div className="mt-2 space-y-2 text-[11px] text-gray-700 dark:text-gray-300">
          {dec.chosen.description && <p>{dec.chosen.description}</p>}
          {dec.comment && <p><span className="font-semibold">{L("Customer comment", "Comentario del cliente")}:</span> {dec.comment}</p>}
          <p className="text-gray-500">{L("The analysis and the regenerated specification use this decision: the previous approach and the other alternatives are left out.", "El análisis y la especificación regenerada usan esta decisión: se dejan fuera el enfoque anterior y las otras alternativas.")}</p>

          {inv && (
            <div className="rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800/40 p-2 space-y-1.5">
              <p className="font-semibold text-gray-800 dark:text-gray-100 flex items-center gap-1"><CheckCircle2 size={12} className="text-green-500" />{L("Investigation of the chosen alternative", "Investigación de la alternativa elegida")}
                <span className="font-normal text-gray-400">· {new Date(inv.at).toLocaleString(es ? "es" : "en", { dateStyle: "short", timeStyle: "short" })}{inv.env ? ` · ${inv.env}` : ""}</span></p>
              <FoldBox open={openObj.has("result")} onToggle={() => togObj("result")} title={L("Investigation result", "Resultado de la investigación")}>
                <div className="space-y-1.5 leading-relaxed">
                  <p>{inv.summary}</p>
                  {inv.extension_point && <p><span className="font-semibold">{L("Extension point", "Punto de ampliación")}:</span> {inv.extension_point}
                    {inv.runtime ? <> · {L("executed by the standard", "lo ejecuta el estándar")}: <span className="text-green-600 font-semibold">{L("yes, confirmed at runtime", "sí, confirmado en ejecución")}</span></>
                      : inv.called && <> · {L("executed by the standard", "lo ejecuta el estándar")}: <span className={inv.called === "yes" ? "text-green-600" : inv.called === "no" ? "text-red-600" : "text-amber-600"}>{inv.called === "yes" ? L("yes", "sí") : inv.called === "no" ? "no" : L("not verified", "sin verificar")}</span></>}
                    {inv.clean_core && <> · Clean Core: {inv.clean_core}</>}</p>}
                  {inv.runtime && <p className="text-green-700 dark:text-green-400"><span className="font-semibold">{L("Runtime confirmation", "Confirmación en ejecución")}</span> ({new Date(inv.runtime.at).toLocaleDateString(es ? "es" : "en")}{inv.runtime.by ? `, ${inv.runtime.by}` : ""}): {inv.runtime.note}</p>}
                  {inv.instructions && <p className="text-gray-400">{L("Instructions used", "Indicaciones usadas")}: {inv.instructions}</p>}
                </div>
              </FoldBox>
              {inv.objects?.length > 0 && (
                <FoldBox open={openObj.has("objects")} onToggle={() => togObj("objects")}
                  title={<>{L("Objects", "Objetos")} <span className="font-normal text-gray-400">· {inv.objects.length}</span></>}>
                <div className="space-y-1">
                  {inv.objects.length > 1 && (
                    <button type="button" onClick={() => setOpenObj(o => { const all = inv.objects.every((_, i) => o.has(i)); const n = new Set(o); inv.objects.forEach((_, i) => all ? n.delete(i) : n.add(i)); return n; })}
                      className="text-[11px] font-semibold text-blue-600 dark:text-blue-300 hover:underline">{inv.objects.every((_, i) => openObj.has(i)) ? L("Collapse all", "Contraer todo") : L("Expand all", "Expandir todo")}</button>
                  )}
                  {inv.objects.map((o, i) => {
                    const open = openObj.has(i); const has = !!(o.purpose || o.evidence);
                    return (
                      <div key={i} className="rounded-lg border border-gray-100 dark:border-gray-700 text-[11px]">
                        <button type="button" onClick={() => has && setOpenObj(s => { const n = new Set(s); n.has(i) ? n.delete(i) : n.add(i); return n; })}
                          className={`w-full flex items-start gap-2 px-2 py-1.5 text-left ${has ? "hover:bg-gray-50 dark:hover:bg-white/5" : "cursor-default"}`}>
                          <span className={`shrink-0 px-1.5 py-0.5 rounded-full font-semibold ${ACTION_TONE[o.action] ?? "bg-gray-100 text-gray-600"}`}>{actionLabel(o.action)}</span>
                          <span className="flex-1 min-w-0 pt-0.5">
                            <span className="block font-mono text-gray-800 dark:text-gray-100 [overflow-wrap:anywhere]">{o.name}</span>
                            {o.type && <span className="block text-gray-400">{o.type}</span>}
                          </span>
                          {has && <ChevronDown size={12} className={`shrink-0 mt-1 text-gray-400 transition-transform ${open ? "rotate-180" : ""}`} />}
                        </button>
                        {open && has && (
                          <div className="px-2.5 pb-2 pt-1.5 border-t border-gray-100 dark:border-gray-700 leading-relaxed">
                            {o.purpose && <p className="text-gray-700 dark:text-gray-200">{o.purpose}</p>}
                            {o.evidence && <p className="mt-1 text-gray-400 break-words">{o.evidence}</p>}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
                </FoldBox>
              )}
              {inv.inputs && (
                <FoldBox open={openObj.has("inputs")} onToggle={() => togObj("inputs")} title={L("Input data", "Datos de entrada")}>
                  <p className="leading-relaxed">{inv.inputs}</p>
                </FoldBox>
              )}
              {inv.risks?.length > 0 && (
                <FoldBox open={openObj.has("risks")} onToggle={() => togObj("risks")} warn
                  title={<>{L("Open points", "Puntos abiertos")} <span className="font-normal text-gray-400">· {inv.risks.length}</span></>}>
                  <ul className="list-disc pl-4 space-y-1 leading-relaxed">{inv.risks.map((r, i) => <li key={i}>{r}</li>)}</ul>
                </FoldBox>
              )}
              {onRuntime && !locked && !rtForm && (
                <button type="button" onClick={() => { setRtForm(true); setRtNote(inv.runtime?.note ?? ""); }} className="text-green-700 dark:text-green-400 font-semibold flex items-center gap-1">
                  <CheckCircle2 size={12} />{inv.runtime ? L("Edit the runtime confirmation", "Editar la confirmación en ejecución") : L("Record a runtime confirmation", "Registrar confirmación en ejecución")}</button>
              )}
              {rtForm && (
                <div className="rounded-lg border border-green-200 dark:border-green-900/50 bg-green-50/40 dark:bg-green-900/10 p-2 space-y-1.5">
                  <p className="text-gray-500">{L("What was checked in SAP at runtime (breakpoint, debugger, screen): it goes into the spec as a fact.", "Qué se comprobó en SAP en ejecución (punto de interrupción, depurador, pantalla): entra en la spec como un hecho.")}</p>
                  <textarea rows={3} value={rtNote} onChange={e => setRtNote(e.target.value)} className="w-full border border-gray-200 dark:border-gray-600 rounded-lg px-2 py-1 text-[11px] bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-100"
                    placeholder={L("e.g. Breakpoint in _MODIFY_FU_DATA stops when the list is shown; values set in the debugger appear in the columns.", "p. ej. El punto de interrupción en _MODIFY_FU_DATA se detiene al mostrar la lista; los valores puestos en el depurador aparecen en las columnas.")} />
                  <div className="flex gap-2">
                    <button type="button" disabled={rtBusy || !rtNote.trim()} onClick={async () => { setRtBusy(true); try { await onRuntime(rtNote.trim()); setRtForm(false); } finally { setRtBusy(false); } }}
                      className="px-2.5 py-1 rounded-lg bg-green-600 text-white font-semibold disabled:opacity-50 flex items-center gap-1">{rtBusy && <Loader2 size={11} className="animate-spin" />}{L("Save", "Guardar")}</button>
                    <button type="button" onClick={() => setRtForm(false)} className="px-2 py-1 text-gray-500">{L("Cancel", "Cancelar")}</button>
                  </div>
                </div>
              )}
              {onSaveHint && !hintForm && (
                <button type="button" onClick={() => { setHintForm(true); setHintSaved(false); }} className="text-violet-700 dark:text-violet-300 font-semibold flex items-center gap-1">
                  <BookmarkPlus size={12} />{L("Save as module knowledge", "Guardar como pista del módulo")}</button>
              )}
              {hintSaved && <p className="text-green-600">{L("Saved in the hints per module.", "Guardada en las pistas por módulo.")}</p>}
              {hintForm && <SaveHintForm dec={dec} es={es} hints={hints} caseTitle={caseTitle} onSave={onSaveHint} onClose={ok => { setHintForm(false); setHintSaved(!!ok); }} />}
            </div>
          )}

          {!locked && (
            <div className="space-y-1.5">
              <textarea rows={2} value={instructions} onChange={e => setInstructions(e.target.value)}
                className="w-full border border-gray-200 dark:border-gray-600 rounded-lg px-2 py-1.5 text-[11px] bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-100"
                placeholder={L("Instructions for the investigation (optional): e.g. check the class /SCMTMS/CL_... or the spot /SCMTMS/FIELD_REGISTRY", "Indicaciones para la investigación (opcional): p. ej. revisa la clase /SCMTMS/CL_... o el spot /SCMTMS/FIELD_REGISTRY")} />
              <button type="button" disabled={busy} onClick={() => onInvestigate(instructions)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-violet-600 text-white hover:bg-violet-700 disabled:opacity-50">
                {busy ? <Loader2 size={12} className="animate-spin" /> : <Search size={12} />}
                {busy ? L("Investigating in SAP…", "Investigando en SAP…") : inv ? L("Investigate again", "Volver a investigar") : L("Investigate the chosen alternative in SAP", "Investigar la alternativa elegida en SAP")}</button>
              {err && <p className="text-red-600">{err}</p>}
              <p className="text-gray-400">{L("Read-only in SAP. Then run the analysis again and regenerate the spec.", "Solo lectura en SAP. Después vuelve a ejecutar el análisis y regenera la spec.")}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
