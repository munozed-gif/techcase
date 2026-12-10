// What each SAP environment of a project (or customer) is used for: env.uses = ['verify', 'test_data', 'implementation', 'publish'].
// One environment per use: the analysis and checks read objects and configuration where the configuration is
// maintained (e.g. DEV client 100), the test data is read where the data is (e.g. client 120), and the
// implementation writes where development is done. A use without an environment falls back to the case's
// environment, then the project default (the behaviour before uses existed).
export const ENV_USES = [
  { key: 'verify', en: 'Analysis and checks (objects and configuration)', es: 'Análisis y verificación (objetos y configuración)',
    hint_en: 'Analyze, SAP checks of requirements and questions, spec generation, Fix gaps, SAP review of the solution. Use the client where the configuration (customizing) is maintained.',
    hint_es: 'Analizar, verificar requerimientos y preguntas en SAP, generar y corregir la spec, revisar la solución. Use el mandante donde se mantiene la configuración (customizing).' },
  { key: 'test_data', en: 'Test data', es: 'Datos de prueba',
    hint_en: 'Reads the data the test scenarios need (documents, records, master data) and counts it. Use the test client with data; the environment must allow reading test data.',
    hint_es: 'Lee y cuenta los datos que necesitan los escenarios de prueba (documentos, registros, datos maestros). Use el mandante de pruebas con datos; el ambiente debe permitir leer datos de prueba.' },
  { key: 'implementation', en: 'Implementation (writes objects)', es: 'Implementación (escribe los objetos)',
    hint_en: 'Writes and activates the developed objects (SAP tab of the case), unless the case chooses another environment.',
    hint_es: 'Escribe y activa los objetos desarrollados (pestaña SAP del caso), salvo que el caso elija otro ambiente.' },
  { key: 'publish', en: 'Publishing OData services', es: 'Publicación de servicios OData',
    hint_en: 'Publishes the service bindings (OData V2 / V4) here when the implementation client does not allow it (SAP: "Publishing … in Customizing Client not allowed"). Use a client of the same SAP system (same host) where publishing is allowed, e.g. the test client.',
    hint_es: 'Publica aquí los service bindings (OData V2 / V4) cuando el mandante de implementación no lo permite (SAP: «Publishing … in Customizing Client not allowed»). Use un mandante del mismo sistema SAP (mismo host) donde se pueda publicar, p. ej. el de pruebas.' },
];
export const useLabel = (key, lang) => { const u = ENV_USES.find(x => x.key === key); return u ? (lang === 'es' ? u.es : u.en) : key; };

/** The environment assigned to a use, or null. */
export function envForUse(envs, use) {
  return (envs ?? []).find(e => Array.isArray(e?.uses) && e.uses.includes(use)) ?? null;
}

/** Environments with `use` assigned only to envId (null = to none). */
export function assignUse(envs, use, envId) {
  return (envs ?? []).map(e => {
    const cur = Array.isArray(e.uses) ? e.uses.filter(u => u !== use) : [];
    return { ...e, uses: e.id === envId ? [...cur, use] : cur };
  });
}

/** Toggles `use` on envId; turning it on takes it away from the other environments (one environment per use). */
export function toggleUse(envs, envId, use) {
  const env = (envs ?? []).find(e => e.id === envId);
  const on = Array.isArray(env?.uses) && env.uses.includes(use);
  return assignUse(envs, use, on ? null : envId);
}

/**
 * Environment of a case for a use: the case's own choice (sap_case_env) wins for 'verify' — the consultant chose it
 * for this case —, then the environment assigned to the use, then the project default, then the first one.
 */
export function pickEnv(envs, use, { caseEnvId = null, projectEnvId = null } = {}) {
  const list = envs ?? [];
  const byId = id => (id ? list.find(e => e.id === id) ?? null : null);
  if (use === 'verify' && byId(caseEnvId)) return byId(caseEnvId);
  return envForUse(list, use) ?? byId(caseEnvId) ?? byId(projectEnvId) ?? list[0] ?? null;
}

/** Same SAP system: same host (the client may differ). */
export function sameSapSystem(a, b) {
  const h = e => String(e?.host ?? '').trim().toLowerCase().replace(/\/+$/, '');
  return !!h(a) && h(a) === h(b);
}

/**
 * Environment where the service bindings are published: the one with the use 'publish' when it is another client
 * of the implementation environment's SAP system (publishing writes the Gateway service registration, which is
 * client-specific; a customizing client refuses it). Null: publish in the implementation environment.
 */
export function publishEnvFor(envs, implEnv) {
  const p = envForUse(envs, 'publish');
  if (!p || !implEnv || p.id === implEnv.id || !sameSapSystem(p, implEnv)) return null;
  return p;
}
