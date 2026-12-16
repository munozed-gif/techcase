// Projects' mandatory development rules (e.g. Admosa's estimation email): sent to every spec prompt —
// in Spec C as an explicit exception to the as-is rule — and checked on the generated objects.
// Stored in system_settings.spec_project_rules = { defaults: Rule[], projects: { [projectId]: Rule[] } }.
// Rule = { id, text, enabled, check?: 'table_needs_app' | 'auth_object' | 'naming' | 'integration_flow', pattern? }
// 'integration_flow': the customer's flow to source the APIs of an integration (text = its steps). The spec shows, inside
// its Clean Core section, the route each interface followed in that flow ("Ruta de integración (flujo del cliente)").
import { readObjects } from './specHours.js';

export const DEFAULT_PROJECT_RULES = [
  { id: 'clean_core', enabled: true, text: 'Desarrollo Clean Core siempre que sea posible; si se usa Standard ABAP por una limitación específica, se justifica en la documentación técnica.' },
  { id: 'no_std_mod', enabled: true, text: 'No se modifica el estándar SAP; toda ampliación se hace en ampliaciones liberadas por SAP.' },
  { id: 'table_fiori', enabled: true, check: 'table_needs_app', text: 'Toda tabla Z de actualización tiene su app Fiori Elements de mantenimiento, como objeto propio en la tabla de objetos técnicos.' },
  { id: 'auth_objects', enabled: true, check: 'auth_object', text: 'Se usan objetos de autorización (estándar o Z) y figuran en la tabla de objetos técnicos.' },
  { id: 'naming', enabled: false, check: 'naming', pattern: '', text: 'Nomenclatura del proyecto para objetos y órdenes de transporte.' },
  { id: 'code_inspector', enabled: true, text: 'Code Inspector con 0 errores (y 0 advertencias si es posible) antes de pasar a pruebas.' },
  { id: 'tech_docs', enabled: true, text: 'Al aprobar la solución se entrega la documentación técnica.' },
];

export const RULE_CHECK_LABEL = {
  table_needs_app: 'Verifica: tabla Z ⇒ app Fiori de mantenimiento',
  auth_object: 'Verifica: objeto de autorización en los objetos técnicos',
  naming: 'Verifica: nombres de objetos Z/Y con el patrón',
  integration_flow: 'Verifica: ruta de integración (flujo del cliente) dentro del Clean Core',
};

// Starting text of a customer's integration flow (Admosa's, as the customer drew it); editable per project.
export const INTEGRATION_FLOW_TEMPLATE = `Flujo del cliente para atender requerimientos de integración (interfaces y APIs):
1. Documento funcional: ¿trae las APIs mapeadas? Sí → paso 6. No → paso 2.
2. Excel de integraciones del cliente: ¿existe una API estándar para el caso? Sí → paso 5. No → paso 3.
3. SAP Business Accelerator Hub (api.sap.com): ¿existe una API estándar liberada? Sí → paso 5. No → paso 4.
4. Desarrollar API Z (CDS, RAP, Clean Core) → paso 5.
5. El funcional completa el mapeo de APIs (documento funcional actualizado) → paso 6.
6. Liberar al sistema externo: correo "API disponible para ser consumida".`;

export const INTEGRATION_ROUTE_HEADING = /^#{2,4}\s*(\d+(\.\d+)*\s*)?ruta de integraci[oó]n|^#{2,4}\s*(\d+(\.\d+)*\s*)?integration route/im;

/** Rules of a project (its own list, or the platform defaults). */
export function projectRules(settings, projectId) {
  const cfg = settings?.spec_project_rules ?? {};
  const own = projectId ? cfg.projects?.[projectId] : null;
  return Array.isArray(own) ? own : (Array.isArray(cfg.defaults) ? cfg.defaults : DEFAULT_PROJECT_RULES);
}
export const activeRules = (settings, projectId) => projectRules(settings, projectId).filter(r => r.enabled !== false && r.text?.trim());

/** Prompt block sent to every spec. */
export function rulesPromptBlock(rules) {
  if (!rules?.length) return '';
  const flows = rules.filter(r => r.check === 'integration_flow');
  rules = rules.filter(r => r.check !== 'integration_flow');
  return (rules.length ? `\n\nPROJECT MANDATORY RULES — required by the project for every development, even when the customer's documents do not mention them (in Option C / As-Is they are an explicit EXCEPTION to the as-is rule). Apply every rule. When a rule requires an object (for example a Fiori maintenance app for a Z table, or authorization objects), add that object to the technical objects table and write "(regla del proyecto)" in its description. When a rule does not apply to this case (e.g. no Z table is created, so no Fiori maintenance app is needed), state that in one sentence of the text — never as a row of the technical objects table and never with hours:\n${rules.map(r => `- ${r.text}${r.check === 'naming' && r.pattern ? ` (pattern for Z/Y object names: ${r.pattern})` : ''}`).join('\n')}` : '')
    + flows.map(integrationFlowPromptBlock).join('');
}

/** The customer's integration flow: where the spec shows the route of each interface. */
export function integrationFlowPromptBlock(rule) {
  return `\n\nCUSTOMER INTEGRATION FLOW — the customer requires every integration (interface, API, service consumed or exposed, middleware flow) to be checked against this flow of theirs. It is a Clean Core evaluation in the customer's terms: it does not replace the Clean Core levels, it says where each API comes from.
${rule.text.trim()}
When the case has at least one integration, write INSIDE the Clean Core section (as its last subsection, never as a separate main section) a subsection titled "Ruta de integración (flujo del cliente)" with:
- One table | Interfaz / flujo | Dirección | API | Paso del flujo | Evidencia | Nivel Clean Core | with one row per integration point of the solution. "Paso del flujo" is the first step of the flow that resolves that API (1 documento funcional, 2 Excel de integraciones, 3 SAP Business Accelerator Hub, 4 API Z). Evidence: step 1 or 2 → the customer document and where it maps the API; step 3 → the API's name as published on api.sap.com and its release state verified in the system; step 4 → the Z object of the technical objects table and why no standard API serves (which standard APIs were checked). The Clean Core level is the one of the Clean Core table for that component.
- A step is only stated as done with evidence: when the document of a step is not among the attached documents (e.g. no integrations Excel), write "por confirmar — no se recibió <documento>" for that step and resolve the row with the next step that can be verified. Never assume the content of a document that was not received.
- Then one line per closing step: the API mapping the customer's functional team completes in its functional document (state it as a deliverable of the case: which APIs must be mapped), and the release to the external system (the notice "API disponible para ser consumida", once the API is in the target system).
- When the customer's integrations list (e.g. an integrations Excel) is among the documents, say which of its rows cover this case (or that none does), and end the subsection with "Anexo · Filas propuestas para el Excel de integraciones (paso 5)": one row per integration point in that list's own columns (e.g. Aplicativo, Función, Módulo, Tipo, Descripción, API estándar, Nombre técnico API, Método, Protocolo, Link Overview), ready for the customer to add. A link to api.sap.com that was not opened is written "por confirmar".
This subsection adds no rows to the technical objects table and no hours. When the case has no integration, write one sentence saying the flow does not apply.`;
}

/** Rule violations found in a generated spec: [{ id, text, detail }]. */
export function checkRules(md, rules) {
  const { objects } = readObjects(md);
  if (!objects.length) return [];
  const out = [];
  for (const r of rules ?? []) {
    if (r.enabled === false) continue;
    if (r.check === 'table_needs_app') {
      // Only Z/Y (or own namespace) database tables the development creates or changes: not views, customer
      // includes (CI_…), exit includes (ZX…), structures / appends, indexes, or standard objects reused.
      const tables = objects.filter(o => o.kind === 'table' && o.action !== 'reuse' && o.action !== 'remove'
        && /^([ZY]|\/[A-Z0-9]+\/)/i.test(String(o.name).trim()) && !/^(CI_|ZX)/i.test(String(o.name).trim())
        && !/vista|view|sm30|include|estructura|structure|append|[ií]ndice|index/i.test(`${o.type} ${o.name}`));
      if (tables.length && !objects.some(o => o.kind === 'fiori')) {
        out.push({ id: r.id, text: r.text, detail: `Tablas sin app Fiori de mantenimiento: ${tables.map(t => t.name).join(', ')}` });
      }
    } else if (r.check === 'auth_object') {
      const inObjects = objects.some(o => o.kind === 'auth');
      if (!inObjects) out.push({ id: r.id, text: r.text, detail: 'Ningún objeto de autorización en la tabla de objetos técnicos.' });
    } else if (r.check === 'integration_flow') {
      const integ = objects.filter(o => o.kind === 'integration' || o.kind === 'service');
      if (integ.length && !INTEGRATION_ROUTE_HEADING.test(String(md ?? ''))) {
        out.push({ id: r.id, text: 'Ruta de integración según el flujo del cliente', detail: `Falta la subsección "Ruta de integración (flujo del cliente)" dentro del Clean Core para: ${integ.map(o => o.name).slice(0, 8).join(', ')}` });
      }
    } else if (r.check === 'naming' && r.pattern) {
      let re; try { re = new RegExp(r.pattern); } catch { continue; }
      const bad = objects.flatMap(o => o.name.split(/\s*\/\s*|\s*,\s*/)).map(n => n.trim()).filter(n => /^[ZY]/.test(n) && !re.test(n));
      if (bad.length) out.push({ id: r.id, text: r.text, detail: `Nombres fuera de la nomenclatura: ${bad.join(', ')}` });
    }
  }
  return out;
}
