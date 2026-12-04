// "What each environment is used for": a card with one environment per use (project / customer SAP panel)
// and the same uses as checkboxes inside each environment. lib/sapEnvUses.js.
import { Target } from "lucide-react";
import { ENV_USES, envForUse, assignUse, toggleUse } from "../lib/sapEnvUses.js";

const envLabel = (e, es) => `${e.name || e.host || e.id}${e.client ? ` · ${es ? 'mandante' : 'client'} ${e.client}` : ''}`;

export function EnvUsesCard({ environments, canEdit, saving, onChange, lang }) {
  const es = lang === 'es';
  if (!environments?.length) return null;
  return (
    <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-100 dark:border-gray-700 shadow-sm p-6 space-y-3">
      <div>
        <h3 className="font-bold text-gray-900 dark:text-gray-100 text-base flex items-center gap-2"><Target size={16} className="text-violet-600" />{es ? 'Uso de los ambientes' : 'What each environment is used for'}</h3>
        <p className="text-xs text-gray-400 mt-0.5">{es
          ? 'Qué ambiente usa la plataforma para cada necesidad de los casos de este proyecto. Sin asignar: el ambiente elegido en el caso o el predeterminado del proyecto.'
          : 'Which environment the platform uses for each need of the cases of this project. Not assigned: the environment chosen in the case or the project default.'}</p>
      </div>
      <div className="divide-y divide-gray-100 dark:divide-gray-800">
        {ENV_USES.map(u => {
          const cur = envForUse(environments, u.key);
          return (
            <div key={u.key} className="py-2.5 flex flex-wrap items-start gap-3">
              <div className="flex-1 min-w-[220px]">
                <p className="text-sm font-semibold text-gray-800 dark:text-gray-100">{es ? u.es : u.en}</p>
                <p className="text-xs text-gray-400 leading-snug">{es ? u.hint_es : u.hint_en}</p>
                {u.key === 'test_data' && cur && !cur.allowTestData && (
                  <p className="text-xs text-amber-600 mt-0.5">{es ? `${cur.name} no permite leer datos de prueba: active «datos de prueba» en ese ambiente.` : `${cur.name} does not allow reading test data: turn on "test data" in that environment.`}</p>
                )}
              </div>
              <select value={cur?.id ?? ''} disabled={!canEdit || saving}
                onChange={e => onChange(assignUse(environments, u.key, e.target.value || null))}
                className="w-64 max-w-full text-sm border border-gray-200 dark:border-gray-600 rounded-lg px-2 py-1.5 bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-100 disabled:opacity-60">
                <option value="">{es ? '— Sin asignar (ambiente del caso / predeterminado) —' : '— Not assigned (case / default environment) —'}</option>
                {environments.map(e => <option key={e.id} value={e.id}>{envLabel(e, es)}</option>)}
              </select>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function EnvUseChecks({ env, environments, canEdit, onChange, lang }) {
  const es = lang === 'es';
  return (
    <div className="space-y-1.5 border-t border-gray-100 dark:border-gray-700 pt-3">
      <div className="text-xs font-semibold text-gray-400 uppercase tracking-wide">{es ? 'Para qué se usa este ambiente' : 'What this environment is used for'}</div>
      {ENV_USES.map(u => {
        const on = Array.isArray(env.uses) && env.uses.includes(u.key);
        const other = !on ? envForUse(environments, u.key) : null;
        return (
          <label key={u.key} className="flex items-start gap-2 text-xs text-gray-700 dark:text-gray-200">
            <input type="checkbox" checked={on} disabled={!canEdit} onChange={() => onChange(toggleUse(environments, env.id, u.key))} className="mt-0.5 accent-violet-600" />
            <span><span className="font-semibold">{es ? u.es : u.en}</span>
              {other && <span className="text-gray-400"> — {es ? `hoy: ${other.name}; al marcarlo pasa a este ambiente` : `now: ${other.name}; ticking it moves it here`}</span>}
              <span className="block text-gray-400">{es ? u.hint_es : u.hint_en}</span></span>
          </label>
        );
      })}
    </div>
  );
}
