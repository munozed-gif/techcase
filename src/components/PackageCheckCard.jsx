// "Package in SAP" card: reads in SAP (read-only, no AI) the package of each blueprint object of the case and
// flags the ones still in a local package ($TMP, TEST_YY_KEY_USER_LOCAL…), which cannot be transported.
// Shown in SAP Implementation → Results and in Transports → Release. The last result is kept in
// system_settings.sap_package_check[caseId].
import { useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, HelpCircle, Loader2, Package, RefreshCw, XCircle } from "lucide-react";
import { useT } from "../i18n/index.jsx";
import { checkBlueprintPackages, packageCheckPolicy, packageCheckTargets, isKeyUserField } from "../lib/sapPackageCheck.js";

export const PACKAGE_CHECK_KEY = "sap_package_check";

// Runs the check and stores it (storing may be refused for roles that cannot write settings: the result is still returned).
export async function runPackageCheck({ env, caseId, settings, ssCtx }) {
  const pol = packageCheckPolicy(settings);
  const objects = settings?.sap_blueprint?.[caseId]?.objects ?? [];
  const result = await checkBlueprintPackages(env, objects, { expectedPackage: settings?.sap_impl_package?.[caseId] ?? "", locals: pol.locals });
  try { await ssCtx?.setSettingEntry?.(PACKAGE_CHECK_KEY, caseId, result); } catch { /* keep it in memory */ }
  return result;
}

const STATUS = {
  ok:      ["Transportable package", "Paquete transportable", "text-green-600", CheckCircle2],
  local:   ["Local package: cannot be transported", "Paquete local: no se puede transportar", "text-red-600", XCircle],
  other:   ["Another package than the case's", "Otro paquete que el del caso", "text-amber-600", AlertTriangle],
  missing: ["Not found in SAP", "No encontrado en SAP", "text-gray-500", HelpCircle],
  unknown: ["Package not determined (key-user field)", "Paquete no determinado (campo de key user)", "text-amber-600", HelpCircle],
  error:   ["Could not read SAP", "No se pudo leer SAP", "text-amber-600", AlertTriangle],
};

export function PackageCheckCard({ env, caseId, settings, ssCtx, title, suffix }) {
  const { lang } = useT();
  const es = lang === "es";
  const L = (en, sp) => (es ? sp : en);
  const pol = packageCheckPolicy(settings);
  const stored = settings?.[PACKAGE_CHECK_KEY]?.[caseId] ?? null;
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [open, setOpen] = useState(false);
  const r = result ?? stored;
  const targets = packageCheckTargets(settings?.sap_blueprint?.[caseId]?.objects ?? []);
  if (!pol.on || !caseId || !targets.length) return null;

  async function run() {
    if (!env?.host) { setErr(L("No SAP environment for this case.", "El caso no tiene ambiente SAP.")); return; }
    setBusy(true); setErr(null);
    try { setResult(await runPackageCheck({ env, caseId, settings, ssCtx })); setOpen(true); }
    catch (e) { setErr(e?.message ?? String(e)); }
    setBusy(false);
  }

  const bad = r ? r.local : 0;
  return (
    <div className={`rounded-xl border p-3 ${bad ? "border-red-200 dark:border-red-900/50 bg-red-50/60 dark:bg-red-900/10" : "border-gray-200 dark:border-white/10 bg-white dark:bg-gray-900"}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Package size={14} className="text-gray-500" />
        <button type="button" onClick={() => setOpen(v => !v)} className="flex-1 min-w-[12rem] text-left flex flex-wrap items-center gap-x-1">
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          <span className="text-xs font-semibold text-gray-700 dark:text-white/80">{title ?? L("Package in SAP", "Paquete en SAP")}{suffix ? ` · ${suffix}` : ""}</span>
          <span className="text-[11px] text-gray-500 dark:text-white/45 ml-1">
            {!r ? L(`${targets.length} objects not checked yet`, `${targets.length} objetos sin revisar`)
              : bad ? L(`${bad} in a local package`, `${bad} en paquete local`)
              : r.unknown ? L("none in a local package found", "ninguno en paquete local encontrado")
              : L("all in a transportable package", "todos en paquete transportable")}
            {r && (r.other || r.missing || r.unknown || r.errors) ? ` · ${[r.other && L(`${r.other} other package`, `${r.other} otro paquete`), r.missing && L(`${r.missing} not found`, `${r.missing} no encontrados`), r.unknown && L(`${r.unknown} not determined`, `${r.unknown} sin determinar`), r.errors && L(`${r.errors} not read`, `${r.errors} sin leer`)].filter(Boolean).join(" · ")}` : ""}
            {r?.at && ` · ${new Date(r.at).toLocaleString(es ? "es" : "en")}`}
          </span>
        </button>
        <button type="button" disabled={busy} onClick={run} className="shrink-0 whitespace-nowrap px-2 py-1 text-[11px] font-semibold rounded-lg border border-gray-200 dark:border-white/15 text-gray-600 dark:text-white/70 flex items-center gap-1 disabled:opacity-50">
          {busy ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />}{L("Check in SAP", "Revisar en SAP")}</button>
      </div>
      {err && <p className="text-[11px] text-red-600 mt-1">{err}</p>}
      {open && r && (
        <div className="mt-2 space-y-1">
          {r.results.map(x => {
            const [en, sp, cls, Ic] = STATUS[x.status] ?? STATUS.error;
            return (
              <div key={x.id ?? x.name} className="text-[11px]">
                <div className="flex items-start gap-1.5">
                  <Ic size={12} className={`${cls} mt-0.5 shrink-0`} />
                  <span className="font-mono text-gray-800 dark:text-white/80">{x.name}</span>
                  <span className={cls}>{L(en, sp)}</span>
                  {x.packages?.length > 0 && <span className="text-gray-500">· {x.packages.join(", ")}</span>}
                  {x.error && <span className="text-gray-500">· {x.error}</span>}
                </div>
                {x.status === "unknown" && (
                  <p className="ml-5 text-gray-600 dark:text-white/55">
                    {L("The SAP search did not return the objects generated for this field. Check its package in the Fiori app \"Custom Fields\" (Transport / Software collection) or \"Register Extensions for Transport\".",
                       "La búsqueda de SAP no devolvió los objetos generados para este campo. Revisa su paquete en la app Fiori \"Custom Fields\" (Transporte / Software collection) o en \"Register Extensions for Transport\".")}
                  </p>
                )}
                {x.status === "local" && (
                  <p className="ml-5 text-gray-600 dark:text-white/55">
                    {isKeyUserField(x.name)
                      ? L("Key-user field: assign it to a transport in the Fiori app \"Register Extensions for Transport\" (Basis must set up the Adaptation Transport Organizer, S_ATO_SETUP). If it does not appear there because it was created in local mode, create it again after the setup.",
                          "Campo de key user: asígnalo a una orden en la app Fiori \"Register Extensions for Transport\" (Basis debe configurar el Adaptation Transport Organizer, S_ATO_SETUP). Si no aparece ahí porque se creó en modo local, hay que crearlo de nuevo después de esa configuración.")
                      : L(`Move it to the case's package${r.expectedPackage ? ` (${r.expectedPackage})` : ""} in ADT (Change Package Assignment) or SE03 / SE80, with a transport request.`,
                          `Muévelo al paquete del caso${r.expectedPackage ? ` (${r.expectedPackage})` : ""} en ADT (Change Package Assignment) o SE03 / SE80, con una orden de transporte.`)}
                  </p>
                )}
                {x.objects?.length > 1 && (
                  <p className="ml-5 text-gray-400 font-mono">{x.objects.map(o => `${o.name} (${o.type.split("/")[0]}) ${o.pkg}`).join(" · ")}</p>
                )}
              </div>
            );
          })}
          <p className="text-[10px] text-gray-400 pt-1">{L("Read-only search in SAP (ADT repository search), no AI. Local packages", "Búsqueda de solo lectura en SAP (búsqueda de repositorio ADT), sin IA. Paquetes locales")}: {["$…", ...pol.locals].join(", ")}.</p>
        </div>
      )}
    </div>
  );
}
