// Status of a customer over all its projects (partner → Customers → Status): the same view as the project's Status
// tab — totals per status, the cases with what waits for the customer, the formal document, the presentation and the
// link (/customer-status/:token) — each case showing the project it belongs to.
import { useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabase.js";
import { useT } from "../i18n/index.jsx";
import { useSystemSettings } from "../hooks/useSystemSettings.jsx";
import { useLifecycleTemplates } from "../hooks/useLifecycleHooks.js";
import { STATUS_LABEL_KEYS } from "../lib/uiUtils.jsx";
import { Spinner } from "./ProfileComponents.jsx";
import { ProjectStatusTab } from "./ProjectStatusTab.jsx";

const ES_FALLBACK = { confirmed: "Confirmado", standby: "En espera", approved: "Aprobado", returned: "Devuelto", terminated: "Terminado",
  adjustments: "Ajustes", closed: "Cerrado", resolved: "Resuelto" };

export function CustomerStatusPanel({ customer, partnerId, auth }) {
  const { t, lang } = useT();
  const es = lang === "es";
  const ss = useSystemSettings() ?? {};
  const sysPreset = ss.settings?.default_lifecycle_config?.project?.preset ?? "standard";
  const { getTemplateStages, loadingTmpl } = useLifecycleTemplates();
  const [projects, setProjects] = useState(null);
  const [cases, setCases] = useState([]);

  useEffect(() => {
    let alive = true;
    (async () => {
      let q = supabase.from("projects").select("id, name, case_lifecycle, status").eq("customer_id", customer.id);
      if (partnerId) q = q.eq("partner_id", partnerId);
      const { data: pr } = await q.order("name");
      const ids = (pr ?? []).map(p => p.id);
      const { data: cs } = ids.length
        ? await supabase.from("cases").select("*, case_assignments(consultant_id, is_active, users:consultant_id(id, full_name))").in("project_id", ids).order("created_at", { ascending: false })
        : { data: [] };
      if (!alive) return;
      const nameOf = Object.fromEntries((pr ?? []).map(p => [p.id, p.name]));
      setProjects(pr ?? []);
      setCases((cs ?? []).map(c => ({ ...c, project_name: nameOf[c.project_id] ?? null,
        case_assignments: (c.case_assignments ?? []).filter(a => a.is_active !== false) })));
    })();
    return () => { alive = false; };
  }, [customer.id, partnerId]);

  // Statuses: the lifecycle stages of each project (in the order of the first one), merged.
  const stages = useMemo(() => {
    if (!projects) return [];
    const out = [];
    const presets = projects.length ? projects.map(p => p.case_lifecycle?.preset ?? sysPreset) : [sysPreset];
    for (const preset of presets) for (const s of getTemplateStages(preset)) if (!out.some(x => x.key === s.key)) out.push(s);
    return out;
  }, [projects, sysPreset, getTemplateStages, loadingTmpl]); // eslint-disable-line react-hooks/exhaustive-deps
  const labelOf = useMemo(() => k => {
    const key = STATUS_LABEL_KEYS[k] ?? `status.${k}`; const v = t(key); if (v !== key) return v;
    return es ? (ES_FALLBACK[k] ?? null) : null;
  }, [t, es]);

  if (!projects || loadingTmpl) return <div className="py-6 flex justify-center"><Spinner /></div>;
  if (!projects.length) return <p className="text-sm text-gray-500 py-3">{es ? "Este cliente aún no tiene proyectos." : "This customer has no projects yet."}</p>;
  const scope = { id: customer.id, name: customer.name, customer_id: customer.id, partner_id: partnerId ?? customer.partner_id ?? null, scope: "customer" };
  return (
    <div className="space-y-2">
      <p className="text-xs text-gray-500">
        {es ? `${projects.length} proyecto(s): ` : `${projects.length} project(s): `}{projects.map(p => p.name).join(" · ")}
      </p>
      <ProjectStatusTab key={customer.id} project={scope} projectIds={projects.map(p => p.id)} auth={auth} cases={cases}
        stages={stages} labelOf={labelOf} lang={lang}
        onOpenCase={c => { try { window.dispatchEvent(new CustomEvent("nav-from-notification", { detail: { view: "cases", caseId: c.id } })); } catch { /* ignore */ } }} />
    </div>
  );
}
export default CustomerStatusPanel;
