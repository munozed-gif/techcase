// Values to type in ADT's Business Configuration generator (Generate ABAP Repository Objects → Business Configuration
// Maintenance Object) for a manual BC object of the blueprint, so the names are not mistyped and match what the
// verification in SAP expects. Derived from the BC object's name and the tables it depends on: its base tables
// (…TT_x) and, when the blueprint has them, their draft tables (…TD_x).

const LIMITS = { table: 16, cds: 30, class: 30, srvd: 30, srvb: 26, bc: 30 };

/** A manual Business Configuration object of the blueprint (e.g. ZBCO_E26TM_PLANPRO). */
export function isBcObject(obj) {
  const name = String(obj?.name ?? '').toUpperCase();
  return /^Z\w*BCO_/.test(name) || /business configuration/i.test(String(obj?.description ?? ''));
}

const toDraft = (n) => (/TT_/.test(n) ? n.replace('TT_', 'TD_') : null);
const alias = (s) => s.toLowerCase().replace(/(^|_)([a-z0-9])/g, (_, __, c) => c.toUpperCase());

/**
 * { core, rows: [{ key, label, value, suggested, tooLong }], tables: [{ table, draft, draftInBlueprint, entity, projection, alias }] }
 * objects: the blueprint's objects (to resolve dependencies and avoid names already used by other objects).
 */
export function bcWizardValues(obj, objects = [], { packageName, transport } = {}) {
  const name = String(obj?.name ?? '').toUpperCase();
  const core = name.replace(/^Z\w*?BCO_/, '') || name.replace(/^Z/, '');
  const sol = core.split('_')[0] || core;                 // E26TM
  const tail = core.split('_').slice(1).join('_') || core; // PLANPRO
  const byId = new Map(objects.map(o => [o.id, o]));
  const deps = (obj?.dependsOn ?? []).map(id => byId.get(id)).filter(Boolean);
  // Base tables named in the description too (a BC object may list them without depending on them).
  const named = (String(obj?.description ?? '').toUpperCase().match(/\bZ\w*TT_\w+/g) ?? [])
    .map(n => objects.find(o => String(o.name).toUpperCase() === n)).filter(Boolean);
  const tablesAll = [...new Map([...deps, ...named].filter(o => o.type === 'table').map(o => [String(o.name).toUpperCase(), o])).values()];
  const names = new Set(objects.map(o => String(o.name ?? '').toUpperCase()));
  const drafts = new Set(tablesAll.map(o => String(o.name).toUpperCase()).filter(n => /TD_/.test(n)));
  const bases = tablesAll.map(o => String(o.name).toUpperCase()).filter(n => !drafts.has(n));

  const tables = bases.map(t => {
    const short = t.includes('TT_') ? t.split('TT_').pop() : t.split('_').pop();
    const draft = toDraft(t) ?? `${t.slice(0, 14)}_D`;
    return {
      table: t, draft, draftInBlueprint: names.has(draft),
      entity: `ZI_${sol}_${short}`, projection: `ZC_${sol}_${short}`, alias: alias(short),
    };
  });
  const prefix = bases[0]?.includes('TT_') ? bases[0].split('TT_')[0] : `Z${sol}`;
  const srvd = names.has(`ZUI_${core}`) || [...names].some(n => n.startsWith(`ZUI_${core}_`)) ? `ZUI_${core}_CFG` : `ZUI_${core}`;
  const row = (key, label, value, kind, suggested = true) => ({ key, label, value, suggested, tooLong: value.length > (LIMITS[kind] ?? 99) });
  const rows = [
    row('package', ['Package', 'Paquete'], String(packageName ?? ''), null, false),
    row('transport', ['Transport request', 'Orden de transporte'], String(transport ?? ''), null, false),
    row('bc', ['Business Configuration object', 'Objeto de Business Configuration'], name, 'bc', false),
    row('singleton', ['Singleton entity (root, also the BDEF)', 'Entidad singleton (raíz, también el BDEF)'], `ZI_${core}_S`, 'cds'),
    row('singletonProj', ['Singleton projection', 'Proyección del singleton'], `ZC_${core}_S`, 'cds'),
    row('singletonDraft', ['Singleton draft table', 'Tabla draft del singleton'], `${prefix}TD_${tail}`.slice(0, LIMITS.table), 'table'),
    row('class', ['Behavior implementation class', 'Clase de implementación del comportamiento'], `ZBP_I_${core}_S`, 'class'),
    row('srvd', ['Service definition', 'Definición de servicio'], srvd, 'srvd'),
    row('srvb', ['Service binding (UI, OData V4)', 'Binding de servicio (UI, OData V4)'], `${srvd}_O4`, 'srvb'),
  ];
  for (const t of tables) for (const k of ['table', 'draft', 'entity', 'projection']) {
    const kind = k === 'table' || k === 'draft' ? 'table' : 'cds';
    if (t[k].length > LIMITS[kind]) rows.push({ key: `${t.table}-${k}`, label: [`${t.table}: name too long`, `${t.table}: nombre demasiado largo`], value: t[k], suggested: true, tooLong: true });
  }
  return { core, rows, tables };
}

/** The same values as plain text (for the verification prompt and to copy). */
export function bcWizardText(v) {
  const lines = v.rows.filter(r => r.value).map(r => `${r.label[0]}: ${r.value}`);
  for (const t of v.tables) lines.push(`Table ${t.table}: draft table ${t.draft}, CDS entity ${t.entity}, projection ${t.projection}, alias ${t.alias}`);
  return lines.join('\n');
}

const WIZARD_TYPES = new Set(['table', 'cds_view', 'behavior_def', 'behavior_pool', 'metadata_ext', 'service_def', 'service_binding', 'class']);

/**
 * Blueprint rule: a Business Configuration object is built BY HAND with ADT's wizard, which generates its draft tables,
 * views, behavior, class and service itself. Those objects are not listed separately (the pipeline would create them
 * first and the wizard could then refuse to generate): they are folded into the BC object, whose description names
 * them, and whatever depended on them depends on the BC object instead.
 * Folded: the draft tables of the BC object's base tables, and objects named exactly as the wizard values.
 * Returns { objects, folded: [{ bc, names }] }.
 */
export function foldBcWizardObjects(objects = []) {
  const list = objects.map(o => ({ ...o }));
  const byId = new Map(list.map(o => [o.id, o]));
  const remove = new Map(); // id → BC object id
  const folded = [];
  for (const bc of list.filter(isBcObject)) {
    const v = bcWizardValues(bc, list);
    const want = new Set([
      ...v.tables.map(t => t.draft), ...v.tables.flatMap(t => [t.entity, t.projection]),
      ...v.rows.filter(r => r.suggested && !r.key.includes('-')).map(r => r.value),
    ].map(n => String(n).toUpperCase()));
    const bases = new Set(v.tables.map(t => t.table));
    const names = [];
    for (const o of list) {
      // Already written in SAP (e.g. a draft table built before the BC object): it stays a blueprint object of its own.
      if (o.id === bc.id || remove.has(o.id) || !WIZARD_TYPES.has(o.type) || o.existingInSap || o.appliedAt || o.status === 'done') continue;
      const n = String(o.name ?? '').toUpperCase();
      const draftOfBase = o.type === 'table' && /TD_|draft|borrador/i.test(`${n} ${o.description ?? ''}`)
        && ([...bases].some(b => b.replace('TT_', 'TD_') === n) || (o.dependsOn ?? []).some(id => bases.has(String(byId.get(id)?.name ?? '').toUpperCase())));
      if (draftOfBase || (want.has(n) && !bases.has(n))) { remove.set(o.id, bc.id); names.push(n); }
    }
    if (names.length) {
      bc.description = `${bc.description ?? ''} [Los genera el asistente de ADT con este objeto, no se crean por separado: ${names.join(', ')}.]`.trim();
      folded.push({ bc: bc.name, names });
    }
    bc.aiCapable = false;
  }
  const kept = list.filter(o => !remove.has(o.id)).map(o => {
    const deps = [...new Set((o.dependsOn ?? []).map(id => remove.get(id) ?? id).filter(id => id !== o.id))];
    return { ...o, dependsOn: deps };
  });
  return { objects: remove.size ? kept.map((o, i) => ({ ...o, order: i + 1 })) : kept, folded };
}
