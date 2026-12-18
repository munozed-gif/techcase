import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, ShieldCheck } from "lucide-react";
import { useSystemSettings } from "../hooks/useSystemSettings.jsx";
import { useT } from "../i18n/index.jsx";
import { useLifecycleTemplates } from "../hooks/useLifecycleHooks.js";
import { GATE_CONDITIONS } from "../lib/businessConstants.js";
import { VALIDATION_POLICIES, resolvePolicies, resolveGate, caseValidationScope } from "../lib/validationPolicies.js";

const MODE_STYLE = {
  block: 'bg-red-100 text-red-700 border-red-200 dark:bg-red-500/15 dark:text-red-300 dark:border-red-500/30',
  warn:  'bg-amber-100 text-amber-700 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
  off:   'bg-gray-100 text-gray-500 border-gray-200 dark:bg-white/5 dark:text-white/40 dark:border-white/10',
};
const SOURCE_LABEL = { default: 'Default', global: 'Global', partner: 'Partner', customer: 'Customer', project: 'Project' };
const SOURCE_LABEL_ES = { default: 'Predeterminado', global: 'Global', partner: 'Partner', customer: 'Cliente', project: 'Proyecto' };
const MODE_ES = { block: 'Bloquear', warn: 'Advertir', off: 'Apagado' };
const MODE_EN = { block: 'Block', warn: 'Warn', off: 'Off' };
const MODE_BADGE_ES = { block: 'bloquea', warn: 'advierte', off: 'apagado' };

// Spanish texts of the policies, the groups and the stage-gate conditions (the constants are in English).
const GROUP_ES = { 'SAP implementation': 'Implementación SAP', 'Transports': 'Transportes' };
const POLICY_ES = {
  sap_require_spec_and_stage: ['Spec aprobada y caso En progreso antes de escribir en SAP',
    'La implementación SAP solo se ejecuta cuando la spec del caso está aprobada y el caso está En progreso o en una etapa posterior no cerrada.'],
  sap_naming_check: ['Revisar las reglas de nombres SAP antes de escribir',
    'Prefijo Z/Y (o /NAMESPACE/), largo máximo del nombre por tipo de objeto, sin guion bajo en la posición 2–3 de los nombres de tabla.'],
  sap_require_package: ['Paquete SAP obligatorio (sin $TMP)',
    'Los objetos deben crearse en un paquete de desarrollo para que entren en una orden de transporte.'],
  sap_require_object_approval: ['Objetos del blueprint aprobados antes de escribir',
    'Cada objeto del blueprint debe enviarse y aprobarse (revisión de objetos) antes de escribirlo en SAP.'],
  transport_release_requires_approval: ['La liberación del transporte requiere el enlace de aprobación',
    'Los transportes se liberan solo después de que el revisor aprobó el enlace de aprobación de transportes del caso.'],
};
const GATE_ES = {
  proposal_approved: ['Propuesta aprobada', 'El caso no está esperando una propuesta del cliente (siempre se exige mientras está en Propuesta pendiente)'],
  consultant_assigned: ['Consultor asignado', 'Al menos un consultor fue aceptado en este caso'],
  spec_generated: ['Spec funcional generada', 'Se creó una especificación funcional en el tab Spec'],
  sla_set: ['Fecha de entrega / SLA definido', 'Se definió una fecha de entrega para este caso'],
  project_linked: ['Asociado a un proyecto', 'El caso está asociado a un proyecto'],
  budget_defined: ['Presupuesto definido', 'Se definió un presupuesto o esfuerzo estimado'],
  milestones_defined: ['Hitos definidos', 'Se creó al menos un hito'],
  milestones_complete: ['Todos los hitos completos', 'Todos los hitos están marcados como completados'],
  time_logged: ['Horas registradas', 'Se envió al menos un registro de horas'],
  documents_attached: ['Documentos adjuntos', 'Se subió al menos un archivo a este caso'],
  invoice_sent: ['Factura enviada', 'Se envió o pagó al menos una factura'],
  activities_complete: ['Todas las actividades completas', 'No quedan actividades pendientes ni en progreso'],
  client_rating: ['Calificación del cliente enviada', 'El cliente envió una calificación de satisfacción'],
  spec_approved: ['Spec aprobada', 'La especificación funcional fue revisada y aprobada'],
  asbuilt_spec_approved: ['Spec as-built aprobada', 'La spec se actualizó con lo que realmente se construyó y probó en SAP, y fue aprobada'],
  activities_created: ['Actividades creadas', 'Se creó al menos una actividad para este caso'],
  hh_assigned: ['Headhunter asignado', 'Debe haber un headhunter asignado para que el caso avance'],
  sap_objects_complete: ['Objetos de desarrollo SAP completos', 'Cada objeto del blueprint de implementación SAP está hecho en SAP (creado, activado, verificado); los objetos manuales, marcados como hechos. Los casos sin blueprint usan sus actividades de Desarrollo.'],
  qa_transport_completed: ['Orden de transporte completada en QA', 'Todas las órdenes de transporte del caso se liberaron y se confirmaron como importadas en QA. Se cumple sola si no hay transportes.'],
  tech_test_activity_exists: ['Existe actividad de Prueba técnica', 'Se creó al menos una actividad en la fase de Prueba técnica'],
  func_test_activity_exists: ['Existe actividad de Prueba funcional', 'Se creó al menos una actividad en la fase de Prueba funcional'],
  user_test_activity_exists: ['Existe actividad de Prueba de usuario', 'Se creó al menos una actividad en la fase de Prueba de usuario'],
  func_test_plan_generated: ['Plan de pruebas funcionales por escenarios generado', 'Existe el plan de pruebas funcionales por escenarios (Implementación SAP → informe de pruebas técnicas, o Actividades): sus escenarios son la lista que responde el consultor funcional en el informe'],
  tech_test_phase_complete: ['Fase de Prueba técnica completa', 'Todas las actividades de la fase de Prueba técnica están completadas'],
  func_test_phase_complete: ['Fase de Prueba funcional completa', 'Todas las actividades de la fase de Prueba funcional están completadas'],
  user_test_phase_complete: ['Fase de Prueba de usuario completa', 'Todas las actividades de la fase de Prueba de usuario están completadas'],
};
/** Label / description of a stage-gate condition in the user's language. */
export const gateText = (def, lang) => (lang === 'es' && def ? { label: GATE_ES[def.key]?.[0] ?? def.label, description: GATE_ES[def.key]?.[1] ?? def.description } : { label: def?.label, description: def?.description });

function useVrText() {
  const { lang } = useT();
  const es = lang === 'es';
  return {
    es,
    L: (en, sp) => (es ? sp : en),
    src: k => (es ? SOURCE_LABEL_ES : SOURCE_LABEL)[k] ?? k,
    mode: m => (es ? MODE_ES : MODE_EN)[m] ?? m,
    group: g => (es ? GROUP_ES[g] ?? g : g),
    pLabel: p => (es ? POLICY_ES[p.key]?.[0] ?? p.label : p.label),
    pDesc: p => (es ? POLICY_ES[p.key]?.[1] ?? p.desc : p.desc),
    gLabel: d => (es ? GATE_ES[d.key]?.[0] ?? d.label : d.label),
    gDesc: d => (es ? GATE_ES[d.key]?.[1] ?? d.description : d.description),
  };
}
const ModeBadge = ({ mode }) => {
  const { lang } = useT();
  return <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border uppercase ${MODE_STYLE[mode] ?? MODE_STYLE.off}`}>{lang === 'es' ? MODE_BADGE_ES[mode] ?? mode : mode}</span>;
};
const selectCls = 'text-xs border border-gray-200 dark:border-white/15 rounded-lg px-2 py-1 bg-white dark:bg-gray-800 text-gray-900 dark:text-white';

/**
 * Validation rules editor.
 *   level 'global'  → validation_policies (global defaults for the policies)
 *   level 'partner' → validation_overrides.partner[entityId] (policies + gate overrides)
 *   level 'client'  → validation_overrides.client[entityId]  (customer; policies + gate overrides)
 *   level 'project' → validation_overrides.project[entityId] (policies + gate overrides)
 * `parentPartnerId` / `parentClientId` show what the level inherits from the levels above.
 * Overrides are saved through set_validation_override (partner owners/admins on the Pro plan,
 * or staff).
 */
export function ValidationRulesEditor({ level, entityId, parentPartnerId = null, parentClientId = null, defaultLifecycle = 'support', canEdit }) {
  const ssCtx = useSystemSettings();
  const { settings } = ssCtx;
  const tx = useVrText();
  const { L } = tx;
  const { templates, getTemplateStages } = useLifecycleTemplates();
  const isGlobal = level === 'global';
  const overrides = settings['validation_overrides'] ?? {};
  const mine = isGlobal ? null : (overrides[level]?.[entityId] ?? {});
  const [lifecycleKey, setLifecycleKey] = useState(defaultLifecycle);
  const [openStage, setOpenStage] = useState(null);
  const [saving, setSaving] = useState(false);

  // What this level inherits (everything above it).
  const inheritScope = level === 'project' ? { partnerId: parentPartnerId, clientId: parentClientId }
                     : level === 'client'  ? { partnerId: parentPartnerId } : {};
  const [saveError, setSaveError] = useState(null);
  const inheritedPolicies = resolvePolicies(settings, inheritScope);

  async function savePolicy(key, value) {
    setSaving(true); setSaveError(null);
    try {
      if (isGlobal) {
        const cur = { ...(settings['validation_policies'] ?? {}) };
        if (value) cur[key] = value; else delete cur[key];
        await ssCtx.setSetting('validation_policies', cur);
      } else {
        const ent = { ...(mine ?? {}), policies: { ...(mine?.policies ?? {}) } };
        if (value) ent.policies[key] = value; else delete ent.policies[key];
        await ssCtx.setValidationOverride(level, entityId, ent);
      }
    } catch (e) { setSaveError(e.message); } finally { setSaving(false); }
  }

  async function saveGate(stage, condKey, value) {
    setSaving(true); setSaveError(null);
    try {
      const gates = { ...(mine?.gates ?? {}) };
      const lc = { ...(gates[lifecycleKey] ?? {}) };
      const st = { ...(lc[stage] ?? {}) };
      if (value) st[condKey] = value; else delete st[condKey];
      lc[stage] = st; gates[lifecycleKey] = lc;
      await ssCtx.setValidationOverride(level, entityId, { ...(mine ?? {}), gates });
    } catch (e) { setSaveError(e.message); } finally { setSaving(false); }
  }

  const lifecycleOptions = useMemo(() => {
    const keys = new Set([...(templates ?? []).map(t => t.key), ...Object.keys(settings['transition_gates'] ?? {})]);
    return [...keys].filter(Boolean);
  }, [templates, settings]);
  const stages = (getTemplateStages(lifecycleKey) ?? []).filter(s => !s.is_initial);

  const groups = [...new Set(VALIDATION_POLICIES.map(p => p.group))];
  const myGateCount = Object.values(mine?.gates?.[lifecycleKey] ?? {}).reduce((n, st) => n + Object.keys(st ?? {}).length, 0);

  return (
    <div className="space-y-5">
      {groups.map(g => (
        <div key={g}>
          <p className="text-[10px] font-bold text-gray-500 dark:text-white/40 uppercase tracking-widest mb-2">{tx.group(g)}</p>
          <div className="space-y-2">
            {VALIDATION_POLICIES.filter(p => p.group === g).map(p => {
              const own = isGlobal ? (settings['validation_policies'] ?? {})[p.key] : mine?.policies?.[p.key];
              const inherited = isGlobal ? { mode: p.default, source: 'default' } : inheritedPolicies[p.key];
              return (
                <div key={p.key} className="flex items-start gap-3 p-3 rounded-xl border border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-white/5">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-gray-900 dark:text-white">{tx.pLabel(p)}</p>
                    <p className="text-xs text-gray-500 dark:text-white/40 mt-0.5">{tx.pDesc(p)}</p>
                  </div>
                  <select disabled={!canEdit || saving} value={own ?? ''} onChange={e => savePolicy(p.key, e.target.value || null)} className={selectCls}>
                    <option value="">{isGlobal ? `${L('Default', 'Predeterminado')} (${tx.mode(p.default)})` : `${L('Inherit', 'Heredar')} (${tx.mode(inherited.mode)} · ${tx.src(inherited.source)})`}</option>
                    {p.modes.map(m => <option key={m} value={m}>{tx.mode(m)}</option>)}
                  </select>
                </div>
              );
            })}
          </div>
        </div>
      ))}

      <div className="p-3 rounded-xl border border-blue-200 dark:border-blue-500/30 bg-blue-50 dark:bg-blue-500/10 text-xs text-blue-800 dark:text-blue-200">
        {L('Always on: the platform never writes to SAP environments of type QA or Production.', 'Siempre activo: la plataforma nunca escribe en ambientes SAP de tipo QA o Producción.')}
      </div>

      {!isGlobal && (
        <div>
          <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
            <p className="text-[10px] font-bold text-gray-500 dark:text-white/40 uppercase tracking-widest">{L('Stage gates', 'Requisitos por etapa')} {myGateCount ? `· ${myGateCount} ${L(myGateCount > 1 ? 'overrides' : 'override', myGateCount > 1 ? 'cambios propios' : 'cambio propio')}` : ''}</p>
            <select value={lifecycleKey} onChange={e => { setLifecycleKey(e.target.value); setOpenStage(null); }} className={selectCls}>
              {lifecycleOptions.map(k => <option key={k} value={k}>{templates.find(t => t.key === k)?.name ?? k}</option>)}
            </select>
          </div>
          <p className="text-xs text-gray-500 dark:text-white/40 mb-2">{L(
            `Requirements to move a case into each stage. "Inherit" keeps the ${level === 'project' ? 'partner / customer / global' : level === 'client' ? 'partner / global' : 'global'} rule (Settings → Workflow).`,
            `Requisitos para mover un caso a cada etapa. "Heredar" mantiene la regla ${level === 'project' ? 'del partner / cliente / global' : level === 'client' ? 'del partner / global' : 'global'} (Configuración → Workflow).`)}</p>
          <div className="space-y-1.5">
            {stages.map(stage => {
              const inherited = resolveGate(settings, lifecycleKey, stage.key, inheritScope);
              const ownSt = mine?.gates?.[lifecycleKey]?.[stage.key] ?? {};
              const activeInh = inherited.conditions.filter(c => c.enabled);
              const isOpen = openStage === stage.key;
              return (
                <div key={stage.key} className="rounded-xl border border-gray-200 dark:border-white/10 overflow-hidden">
                  <button onClick={() => setOpenStage(isOpen ? null : stage.key)}
                    className="w-full flex items-center gap-2 px-3 py-2 text-left bg-white dark:bg-white/5 hover:bg-gray-50 dark:hover:bg-white/10">
                    {isOpen ? <ChevronDown size={13} className="text-gray-400" /> : <ChevronRight size={13} className="text-gray-400" />}
                    <span className="w-2 h-2 rounded-full" style={{ background: stage.color ?? '#94A3B8' }} />
                    <span className="text-sm font-medium text-gray-900 dark:text-white">{stage.label}</span>
                    <span className="ml-auto text-[10px] text-gray-500 dark:text-white/40">
                      {activeInh.length} {L('inherited', 'heredadas')}{Object.keys(ownSt).length ? ` · ${Object.keys(ownSt).length} ${L('here', 'aquí')}` : ''}
                    </span>
                  </button>
                  {isOpen && (
                    <div className="divide-y divide-gray-100 dark:divide-white/5">
                      {GATE_CONDITIONS.map(def => {
                        const inh = inherited.conditions.find(c => c.key === def.key);
                        const inhLabel = inh?.enabled ? `${tx.mode(inh.mode)} · ${tx.src(inh.source)}` : L('not required', 'no requerido');
                        return (
                          <div key={def.key} className="flex items-center gap-3 px-3 py-2">
                            <div className="flex-1 min-w-0">
                              <p className="text-xs font-medium text-gray-800 dark:text-white/80">{tx.gLabel(def)}</p>
                              {def.description && <p className="text-[11px] text-gray-500 dark:text-white/35 truncate" title={tx.gDesc(def)}>{tx.gDesc(def)}</p>}
                            </div>
                            <select disabled={!canEdit || saving} value={ownSt[def.key] ?? ''} onChange={e => saveGate(stage.key, def.key, e.target.value || null)} className={selectCls}>
                              <option value="">{L('Inherit', 'Heredar')} ({inhLabel})</option>
                              <option value="block">{tx.mode('block')}</option>
                              <option value="warn">{tx.mode('warn')}</option>
                              <option value="off">{tx.mode('off')}</option>
                            </select>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
      {saveError && <p className="text-xs text-red-600">{saveError}</p>}
      {!canEdit && <p className="text-xs text-gray-500 dark:text-white/40">{L("Only administrators, or the partner's owner and admins on the Pro plan, can change validation rules.", 'Solo los administradores, o el owner y los admins del partner con plan Pro, pueden cambiar las reglas de validación.')}</p>}
    </div>
  );
}

/** Read-only: the rules that apply to one case and where each comes from. */
export function EffectiveRulesPanel({ caseData, lifecycleKey, stages }) {
  const { settings } = useSystemSettings();
  const tx = useVrText();
  const { L } = tx;
  const [open, setOpen] = useState(false);
  const scope = caseValidationScope(caseData);
  const pols = resolvePolicies(settings, scope);
  const gateRows = (stages ?? []).map(s => ({ stage: s, gate: resolveGate(settings, lifecycleKey, s.key, scope) }))
    .filter(r => r.gate.enabled);
  return (
    <div className="rounded-2xl border border-gray-200 dark:border-white/10 bg-white dark:bg-gray-900/60 overflow-hidden">
      <button onClick={() => setOpen(o => !o)} className="w-full flex items-center gap-2 px-4 py-3 text-left">
        <ShieldCheck size={15} className="text-blue-600 dark:text-blue-400" />
        <span className="text-sm font-semibold text-gray-900 dark:text-white">{L('Validation rules for this case', 'Reglas de validación de este caso')}</span>
        <span className="text-[11px] text-gray-500 dark:text-white/40">{L('Global → Partner → Customer → Project', 'Global → Partner → Cliente → Proyecto')}</span>
        {open ? <ChevronDown size={14} className="ml-auto text-gray-400" /> : <ChevronRight size={14} className="ml-auto text-gray-400" />}
      </button>
      {open && (
        <div className="px-4 pb-4 space-y-4">
          <div className="space-y-1.5">
            {VALIDATION_POLICIES.map(p => (
              <div key={p.key} className="flex items-center gap-2 text-xs">
                <ModeBadge mode={pols[p.key].mode} />
                <span className="text-gray-800 dark:text-white/80 flex-1">{tx.pLabel(p)}</span>
                <span className="text-[10px] text-gray-500 dark:text-white/35">{tx.src(pols[p.key].source)}</span>
              </div>
            ))}
            <div className="flex items-center gap-2 text-xs">
              <ModeBadge mode="block" />
              <span className="text-gray-800 dark:text-white/80 flex-1">{L('No writes to QA / Production SAP systems', 'Sin escrituras en sistemas SAP de QA / Producción')}</span>
              <span className="text-[10px] text-gray-500 dark:text-white/35">{L('Always', 'Siempre')}</span>
            </div>
          </div>
          {gateRows.length > 0 && (
            <div className="space-y-2">
              <p className="text-[10px] font-bold text-gray-500 dark:text-white/40 uppercase tracking-widest">{L('Stage requirements', 'Requisitos por etapa')}</p>
              {gateRows.map(({ stage, gate }) => (
                <div key={stage.key}>
                  <p className="text-xs font-semibold text-gray-700 dark:text-white/70">{L('To enter', 'Para entrar a')} “{stage.label}”</p>
                  <div className="mt-1 space-y-1 pl-2">
                    {gate.conditions.filter(c => c.enabled).map(c => (
                      <div key={c.key} className="flex items-center gap-2 text-xs">
                        <ModeBadge mode={c.mode} />
                        <span className="text-gray-700 dark:text-white/70 flex-1">{(d => (d ? tx.gLabel(d) : c.key))(GATE_CONDITIONS.find(d => d.key === c.key))}</span>
                        <span className="text-[10px] text-gray-500 dark:text-white/35">{tx.src(c.source)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
