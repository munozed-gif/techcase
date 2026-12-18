import { useState, useEffect, Fragment } from "react";
import { Check, ChevronDown, ChevronUp, Pencil, X } from "lucide-react";
import { supabase } from "../lib/supabase.js";
import { useT } from "../i18n/index.jsx";
import { useAuth } from "../hooks/useAuth.jsx";
import { useLifecycleTemplates } from "../hooks/useLifecycleHooks.js";
import { usePlanConfig, useSystemSettings } from "../hooks/useSystemSettings.jsx";
import { logEvent } from "../lib/utils.js";
import { Badge, Spinner } from "../components/ProfileComponents.jsx";
import { Input, Select, Textarea } from "../components/ui.jsx";
import { PRIORITY_LABEL_KEYS, ROLE_LABEL_KEYS, SLA_DEFAULT_TYPES, SLA_PRIORITIES, SLA_UNIT_LABELS, SlaMatrixEditor, cap } from "../lib/uiUtils.jsx";
import { LIFECYCLE_PRESETS, DEFAULT_ACTIVITY_PHASES, SAP_AREAS, INDUSTRY_AREAS, PROJECT_TYPES, GATE_CONDITIONS, getLifecycleStages, gateTabs, CASE_TAB_OPTIONS } from "../lib/businessConstants.js";
import { SLA_PRESETS } from "../components/CreateCaseWizard.jsx";

function LifecycleSettingsView({ auth }) {
  const { t, lang } = useT();
  const { templates, loadingTmpl, fetchTemplates } = useLifecycleTemplates();
  const [selected, setSelected] = useState(null);
  const [editStages, setEditStages] = useState([]);
  const [saving, setSaving] = useState(false);
  const [viewTmpl, setViewTmpl] = useState(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");

  const [activeStageIdx, setActiveStageIdx] = useState(0);

  function startEdit(tmpl) { setSelected(tmpl); setEditStages(tmpl.stages.map(s => ({ ...s }))); setActiveStageIdx(0); }
  function cancelEdit() { setSelected(null); setEditStages([]); }
  function addStage() {
    setEditStages(p => {
      const next = [...p, { key: `s${Date.now()}`, label: t("lc.new_stage_label"), color: "#6b7280", is_terminal: false, allowed_next: [], allowed_roles: [], allowed_relations: [] }];
      setActiveStageIdx(next.length - 1);
      return next;
    });
  }
  function removeStage(i) {
    setEditStages(p => {
      const next = p.filter((_, j) => j !== i);
      setActiveStageIdx(prev => Math.min(prev, Math.max(0, next.length - 1)));
      return next;
    });
  }
  function moveStage(i, d) {
    setEditStages(p => {
      const n = [...p]; const [x] = n.splice(i, 1); n.splice(i + d, 0, x);
      setActiveStageIdx(i + d);
      return n;
    });
  }
  function updateStage(i, u) { setEditStages(p => p.map((s, j) => j === i ? { ...s, ...u } : s)); }

  function toggleRole(i, role) {
    const cur = editStages[i].allowed_roles ?? [];
    updateStage(i, { allowed_roles: cur.includes(role) ? cur.filter(r => r !== role) : [...cur, role] });
  }
  function toggleRelation(i, rel) {
    const cur = editStages[i].allowed_relations ?? [];
    updateStage(i, { allowed_relations: cur.includes(rel) ? cur.filter(r => r !== rel) : [...cur, rel] });
  }
  function toggleNext(i, key) {
    const cur = editStages[i].allowed_next ?? [];
    updateStage(i, { allowed_next: cur.includes(key) ? cur.filter(k => k !== key) : [...cur, key] });
  }
  function setInitialStage(i) {
    setEditStages(p => p.map((s, j) => ({ ...s, is_initial: j === i })));
  }
  function toggleArenaStage(i) {
    setEditStages(p => p.map((s, j) => ({ ...s, is_arena: j === i ? !s.is_arena : s.is_arena })));
  }
  function cycleTrigger(i) {
    const cur = editStages[i].trigger ?? "manual";
    const next = cur === "manual" ? "auto" : cur === "auto" ? "both" : "manual";
    updateStage(i, { trigger: next });
  }

  async function handleSave() {
    setSaving(true);
    try {
      const { error } = await supabase.from("lifecycle_templates")
        .update({ stages: editStages, updated_at: new Date().toISOString() })
        .eq("id", selected.id);
      if (error) throw error;
      await fetchTemplates();
      setSelected(null);
    } catch (e) { alert(e.message); }
    setSaving(false);
  }

  async function handleCreate() {
    const name = newName.trim();
    if (!name) return;
    setSaving(true);
    try {
      const { error } = await supabase.from("lifecycle_templates").insert({
        name,
        description: newDesc.trim() || null,
        key: name.toLowerCase().replace(/\s+/g, "_"),
        stages: LIFECYCLE_PRESETS.standard.stages,
        is_active: true,
        sort_order: templates.length + 1,
      });
      if (error) throw error;
      await fetchTemplates();
      setCreating(false); setNewName(""); setNewDesc("");
    } catch (e) { alert(e.message); }
    setSaving(false);
  }

  // Active / deactivated: a deactivated lifecycle is not offered at any level (defaults, customer,
  // project, case); cases that already use it keep their stages.
  async function toggleActive(tmpl) {
    const next = tmpl.is_active === false;
    if (!next && !window.confirm(lang === "es"
      ? `¿Desactivar el ciclo de vida "${tmpl.name}"? Dejará de poder elegirse en la configuración por defecto, clientes, proyectos y casos. Los casos que ya lo usan no cambian.`
      : `Deactivate the "${tmpl.name}" lifecycle? It will no longer be offered in the defaults, customers, projects and cases. Cases that already use it do not change.`)) return;
    try {
      const { error } = await supabase.from("lifecycle_templates")
        .update({ is_active: next, updated_at: new Date().toISOString() }).eq("id", tmpl.id);
      if (error) throw error;
      await fetchTemplates();
    } catch (e) { alert(e.message); }
  }

  async function handleDelete(tmpl) {
    if (!window.confirm(t("cd.confirm_delete_tmpl").replace("{n}", tmpl.name))) return;
    try {
      const { error } = await supabase.from("lifecycle_templates").delete().eq("id", tmpl.id);
      if (error) throw error;
      await fetchTemplates();
      if (viewTmpl?.id === tmpl.id) setViewTmpl(null);
    } catch (e) { alert(e.message); }
  }

  useEffect(() => {
    if (!templates.length) return;
    if (viewTmpl) {
      const fresh = templates.find(t => t.id === viewTmpl.id);
      if (fresh) setViewTmpl(fresh);
    } else {
      setViewTmpl(templates[0]);
    }
  }, [templates]);

  if (loadingTmpl) return <div className="p-8 text-sm text-gray-400">{t("label.loading")}</div>;

  const ROLES = [
    { key: "manager",             label: t("auth.role_manager"),             activeCls: "bg-blue-100 text-blue-700 border-blue-100"   },
    { key: "consultant",          label: t("auth.role_consultant"),          activeCls: "bg-emerald-100 text-emerald-700 border-emerald-100" },
    { key: "client",              label: t("auth.role_client"),              activeCls: "bg-amber-100 text-amber-700 border-amber-100"  },
    { key: "key_user",            label: t("auth.role_key_user"),            activeCls: "bg-violet-100 text-violet-700 border-violet-100" },
    { key: "internal_consultant", label: t("auth.role_internal_consultant"), activeCls: "bg-cyan-100 text-cyan-700 border-cyan-100"    },
    { key: "project_manager",     label: t("auth.role_project_manager"),     activeCls: "bg-rose-100 text-rose-700 border-rose-100"    },
  ];

  const RELATIONS = [
    { key: "owner",    label: t("lc.rel_owner"),    activeCls: "bg-indigo-100 text-indigo-700 border-indigo-100" },
    { key: "assigned", label: t("lc.rel_assigned"), activeCls: "bg-teal-100 text-teal-700 border-teal-100"       },
    { key: "viewer",   label: t("lc.rel_viewer"),   activeCls: "bg-gray-100 text-gray-600 border-gray-300"       },
  ];

  const ALL_TABS = [
    { id: "detail",       label: t("lc.tab_detail") },
    { id: "status",       label: lang === "es" ? "Estatus" : "Status" },
    { id: "activities",   label: t("lc.tab_activities") },
    { id: "milestones",   label: t("lc.tab_milestones") },
    { id: "comments",     label: t("lc.tab_comments") },
    { id: "subcases",     label: t("lc.tab_subcases") },
    { id: "documents",    label: t("lc.tab_docs") },
    { id: "time",         label: t("lc.tab_time") },
    { id: "applications", label: t("lc.tab_applicants") },
    { id: "hh_proposals", label: t("case.tab_hh_proposals") },
    { id: "lifecycle",    label: t("lc.tab_lifecycle") },
    { id: "spec",         label: t("lc.tab_spec") },
    { id: "implementation", label: t("sap.impl_tab_title") },
    { id: "transport",      label: t("sap.tab_transport") },
    { id: "audit_log",      label: t("case.tab_audit_log") },
  ];

  const ACTION_RULES = [
    { key: "editable",                       label: t("lc.rule_edit") },
    { key: "can_log_time",                   label: t("lc.rule_time") },
    { key: "can_add_activities",             label: t("lc.rule_activities") },
    { key: "can_comment",                    label: t("lc.rule_comments") },
    { key: "can_upload_docs",                label: t("lc.rule_docs") },
    { key: "can_edit_activity_phase",        label: t("lc.rule_act_phase") },
    { key: "can_edit_activity_predecessors", label: t("lc.rule_act_predecessors") },
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-gray-900">{t("lc.title")}</h2>
          <p className="text-sm text-gray-500 mt-1">{t("lc.page_desc")}</p>
        </div>
        {!selected && !creating && (
          <button onClick={() => setCreating(true)}
            className="flex-shrink-0 px-4 py-2 bg-[#1A4B8C] hover:bg-blue-900 text-white text-sm font-semibold rounded-xl">
            {t("lc.new_btn")}
          </button>
        )}
      </div>

      {creating && (
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6 space-y-4">
          <h3 className="font-semibold text-gray-900">{t("lc.create_title")}</h3>
          <div className="space-y-3">
            <div>
              <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide block mb-1">{t("label.name")}</label>
              <input type="text" value={newName} onChange={e => setNewName(e.target.value)}
                placeholder={t("lc.ph_template_name")}
                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
            <div>
              <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide block mb-1">{t("label.description")}</label>
              <input type="text" value={newDesc} onChange={e => setNewDesc(e.target.value)}
                placeholder={t("label.ph_optional_desc")}
                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
          </div>
          <p className="text-xs text-gray-400">{t("lc.create_hint")}</p>
          <div className="flex justify-end gap-3 pt-2 border-t border-gray-100">
            <button onClick={() => { setCreating(false); setNewName(""); setNewDesc(""); }}
              className="text-sm text-gray-400 hover:text-gray-600">{t("action.cancel")}</button>
            <button onClick={handleCreate} disabled={!newName.trim() || saving}
              className="px-5 py-2 bg-[#1A4B8C] text-white text-sm font-semibold rounded-xl hover:bg-blue-900 disabled:opacity-50">
              {saving ? t("state.creating") : t("lc.create_btn")}
            </button>
          </div>
        </div>
      )}

      {selected ? (
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 sm:p-6 space-y-5">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="min-w-0">
              <h3 className="font-semibold text-gray-900">{selected.name}</h3>
              <p className="text-sm text-gray-500">{selected.description}</p>
            </div>
            <button onClick={cancelEdit} className="text-sm text-gray-400 hover:text-gray-600 flex-shrink-0">{t("action.cancel")}</button>
          </div>

          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">{t("lc.stages_title")}</p>
              <button onClick={addStage}
                className="text-xs font-semibold text-blue-600 hover:text-blue-700 border border-blue-200 rounded-lg px-2.5 py-1 hover:bg-blue-50">
                {t("lc.add_stage")}
              </button>
            </div>

            {/* Stage tab bar — same tile pattern as case detail */}
            <div className="flex flex-wrap gap-2">
              {editStages.map((s, i) => (
                <button key={i} onClick={() => setActiveStageIdx(i)}
                  className={`flex flex-col items-center gap-1 px-3 py-2.5 rounded-xl border transition-all min-w-[76px] ${
                    activeStageIdx === i
                      ? "border-[#1A4B8C] bg-[#1A4B8C] text-white shadow-md"
                      : "bg-white border-gray-200 text-gray-500 hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700"
                  }`}>
                  <div className="w-3.5 h-3.5 rounded-full flex-shrink-0 ring-2 ring-white/40"
                    style={{ backgroundColor: s.color }} />
                  <span className="text-xs font-medium text-center leading-tight">{s.label || t("lifecycle.stage_lbl")}</span>
                  {(s.is_terminal || s.is_initial || s.is_arena) && (
                    <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full ${
                      activeStageIdx === i ? "bg-white/20 text-white"
                        : s.is_arena ? "bg-amber-100 text-amber-700"
                        : "bg-gray-100 text-gray-500"
                    }`}>
                      {s.is_initial ? t("lc.initial") : s.is_arena ? "Arena" : t("lc.terminal")}
                    </span>
                  )}
                </button>
              ))}
            </div>

            {/* Single stage editor panel */}
            {editStages[activeStageIdx] && (() => {
              const stage = editStages[activeStageIdx];
              const idx   = activeStageIdx;
              return (
                <div className="bg-gray-50 rounded-xl border border-gray-200 p-4 space-y-4">
                  {/* Row 1: color, label, type, move, delete */}
                  <div className="flex items-center gap-2 flex-wrap">
                    <input type="color" value={stage.color}
                      onChange={e => updateStage(idx, { color: e.target.value })}
                      className="w-7 h-7 rounded-lg cursor-pointer border border-gray-200 p-0.5 bg-white flex-shrink-0" />
                    <input type="text" value={stage.label}
                      onChange={e => updateStage(idx, { label: e.target.value })}
                      className="flex-1 text-sm font-semibold bg-white border border-gray-200 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-500 min-w-0"
                      placeholder={t("lc.stage_name_ph")} />
                    <select value={stage.is_terminal ? "terminal" : "active"}
                      onChange={e => updateStage(idx, { is_terminal: e.target.value === "terminal", ...(e.target.value === "terminal" ? { allowed_next: [], allowed_roles: [], is_initial: false } : {}) })}
                      className="text-xs border border-gray-200 rounded-lg px-2 py-1.5 bg-white text-gray-600 focus:outline-none flex-shrink-0">
                      <option value="active">{t("lc.stage_active")}</option>
                      <option value="terminal">{t("lc.terminal")}</option>
                    </select>
                    {!stage.is_terminal && (
                      <>
                        <button onClick={() => setInitialStage(idx)}
                          title={t("lc.initial_status_tooltip")}
                          className={`text-xs px-2 py-1.5 rounded-lg border font-semibold transition-colors flex-shrink-0 ${
                            stage.is_initial
                              ? "bg-emerald-50 text-emerald-700 border-emerald-300"
                              : "bg-white text-gray-400 border-gray-200 hover:border-emerald-300 hover:text-emerald-600"
                          }`}>
                          {t("lc.initial")}
                        </button>
                        <button onClick={() => toggleArenaStage(idx)}
                          title="Cases in this stage appear in the Arena bidding pool (must also be public)"
                          className={`text-xs px-2 py-1.5 rounded-lg border font-semibold transition-colors flex-shrink-0 ${
                            stage.is_arena
                              ? "bg-amber-50 text-amber-700 border-amber-300"
                              : "bg-white text-gray-400 border-gray-200 hover:border-amber-300 hover:text-amber-600"
                          }`}>
                          Arena
                        </button>
                        <button onClick={() => cycleTrigger(idx)}
                          title={t("lc.entry_tooltip")}
                          className={`text-xs px-2 py-1.5 rounded-lg border font-semibold transition-colors flex-shrink-0 ${
                            (stage.trigger ?? "manual") === "auto"
                              ? "bg-purple-50 text-purple-700 border-purple-300"
                              : (stage.trigger ?? "manual") === "both"
                              ? "bg-indigo-50 text-indigo-700 border-indigo-300"
                              : "bg-white text-gray-400 border-gray-200 hover:border-gray-300"
                          }`}>
                          {(stage.trigger ?? "manual") === "auto" ? t("lc.trigger_auto") : (stage.trigger ?? "manual") === "both" ? t("lc.trigger_both") : t("lc.trigger_manual")}
                        </button>
                      </>
                    )}
                    <button onClick={() => moveStage(idx, -1)} disabled={idx === 0}
                      className="text-gray-400 hover:text-gray-600 disabled:opacity-20 w-6 text-center flex-shrink-0 font-bold">↑</button>
                    <button onClick={() => moveStage(idx, 1)} disabled={idx === editStages.length - 1}
                      className="text-gray-400 hover:text-gray-600 disabled:opacity-20 w-6 text-center flex-shrink-0 font-bold">↓</button>
                    <button onClick={() => removeStage(idx)}
                      className="text-red-300 hover:text-red-500 w-6 text-center flex-shrink-0 text-lg leading-none">×</button>
                  </div>

                  {/* Roles + allowed_next + access rules (only for active stages) */}
                  {!stage.is_terminal && (
                    <div className="space-y-3">
                      {/* Roles */}
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[10px] font-semibold uppercase tracking-wide text-gray-400 w-16 flex-shrink-0">{t("cs.step_roles")}</span>
                        {ROLES.map(r => {
                          const on = (stage.allowed_roles ?? []).includes(r.key);
                          return (
                            <button key={r.key} onClick={() => toggleRole(idx, r.key)}
                              className={`text-xs px-2.5 py-0.5 rounded-full font-semibold border transition-colors ${on ? r.activeCls : 'bg-white text-gray-400 border-gray-200 hover:border-gray-300'}`}>
                              {r.label}
                            </button>
                          );
                        })}
                        {!(stage.allowed_roles ?? []).length && (
                          <span className="text-[10px] text-gray-400 italic">{t("lc.any_role")}</span>
                        )}
                      </div>

                      {/* Relation (owner / assigned / viewer) */}
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[10px] font-semibold uppercase tracking-wide text-gray-400 w-16 flex-shrink-0">{t("lc.relation_label")}</span>
                        {RELATIONS.map(r => {
                          const on = (stage.allowed_relations ?? []).includes(r.key);
                          return (
                            <button key={r.key} onClick={() => toggleRelation(idx, r.key)}
                              className={`text-xs px-2.5 py-0.5 rounded-full font-semibold border transition-colors ${on ? r.activeCls : 'bg-white text-gray-400 border-gray-200 hover:border-gray-300'}`}>
                              {r.label}
                            </button>
                          );
                        })}
                        {!(stage.allowed_relations ?? []).length && (
                          <span className="text-[10px] text-gray-400 italic">{t("lc.any_relation")}</span>
                        )}
                      </div>

                      {/* Next → */}
                      <div className="flex items-start gap-2 flex-wrap">
                        <span className="text-[10px] font-semibold uppercase tracking-wide text-gray-400 w-16 flex-shrink-0 pt-0.5">{t("lc.next_arrow")}</span>
                        <div className="flex flex-wrap gap-1">
                          {editStages.filter((_, j) => j !== idx).map(s => {
                            const on = (stage.allowed_next ?? []).includes(s.key);
                            return (
                              <button key={s.key} onClick={() => toggleNext(idx, s.key)}
                                className={`text-[11px] px-2 py-0.5 rounded-full font-semibold border transition-colors ${on ? '' : 'bg-white text-gray-400 border-gray-200 hover:border-gray-300'}`}
                                style={on ? { backgroundColor: s.color + "22", color: s.color, borderColor: s.color + "55" } : undefined}>
                                {s.label || s.key}
                              </button>
                            );
                          })}
                          {!(stage.allowed_next ?? []).length && (
                            <span className="text-[10px] text-gray-400 italic">{t("lc.any_stage")}</span>
                          )}
                        </div>
                      </div>

                      {/* Access Rules */}
                      <div className="pt-3 border-t border-gray-200 space-y-2.5">
                        <span className="text-[10px] font-semibold uppercase tracking-wide text-gray-400 block">{t("lc.access_rules")}</span>

                        {/* Action toggles */}
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[10px] font-semibold uppercase tracking-wide text-gray-400 w-14 flex-shrink-0">{t("lc.allow")}</span>
                          {ACTION_RULES.map(({ key, label }) => {
                            const allowed = stage.rules?.[key] ?? true;
                            return (
                              <button key={key}
                                onClick={() => updateStage(idx, { rules: { ...(stage.rules ?? {}), [key]: !allowed } })}
                                className={`text-xs px-2.5 py-0.5 rounded-full font-semibold border transition-colors ${
                                  allowed
                                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                    : "bg-red-50 text-red-500 border-red-200"
                                }`}>
                                {allowed ? <Check size={12} className="inline" /> : <X size={12} className="inline" />} {label}
                              </button>
                            );
                          })}
                        </div>

                        {/* Tab order + visibility */}
                        <div className="flex items-start gap-2">
                          <span className="text-[10px] font-semibold uppercase tracking-wide text-gray-400 w-14 flex-shrink-0 pt-1">{t("lc.tabs")}</span>
                          <div className="flex-1 flex flex-col gap-1.5">
                            {(() => {
                              const visibleIds = stage.rules?.visible_tabs ?? ALL_TABS.map(x => x.id);
                              const savedOrder = stage.rules?.tab_order ?? [];
                              const orderedIds = [
                                ...savedOrder.filter(id => visibleIds.includes(id)),
                                ...visibleIds.filter(id => !savedOrder.includes(id)),
                              ];
                              const hiddenTabs = ALL_TABS.filter(tb => !orderedIds.includes(tb.id));

                              function moveTab(i, dir) {
                                const next = [...orderedIds];
                                const j = i + dir;
                                if (j < 0 || j >= next.length) return;
                                [next[i], next[j]] = [next[j], next[i]];
                                updateStage(idx, { rules: { ...(stage.rules ?? {}), tab_order: next, visible_tabs: next.length === ALL_TABS.length ? null : next } });
                              }
                              function removeTab(tabId) {
                                const next = orderedIds.filter(id => id !== tabId);
                                updateStage(idx, { rules: { ...(stage.rules ?? {}), tab_order: next, visible_tabs: next.length === ALL_TABS.length ? null : next } });
                              }
                              function addTab(tabId) {
                                const next = [...orderedIds, tabId];
                                updateStage(idx, { rules: { ...(stage.rules ?? {}), tab_order: next, visible_tabs: next.length === ALL_TABS.length ? null : next } });
                              }

                              return (
                                <>
                                  {orderedIds.map((tabId, i) => {
                                    const tb = ALL_TABS.find(t => t.id === tabId);
                                    if (!tb) return null;
                                    return (
                                      <div key={tabId} className="flex items-center gap-1">
                                        <span className="text-[9px] font-bold text-gray-300 w-3.5 text-right flex-shrink-0">{i+1}</span>
                                        <span className="flex-1 text-[11px] font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg px-2 py-0.5">{tb.label}</span>
                                        <button onClick={() => moveTab(i,-1)} disabled={i===0} className="w-5 h-5 flex items-center justify-center rounded text-gray-400 hover:text-gray-700 hover:bg-gray-100 disabled:opacity-25 disabled:cursor-not-allowed transition-colors"><ChevronUp size={11}/></button>
                                        <button onClick={() => moveTab(i, 1)} disabled={i===orderedIds.length-1} className="w-5 h-5 flex items-center justify-center rounded text-gray-400 hover:text-gray-700 hover:bg-gray-100 disabled:opacity-25 disabled:cursor-not-allowed transition-colors"><ChevronDown size={11}/></button>
                                        <button onClick={() => removeTab(tabId)} className="w-5 h-5 flex items-center justify-center rounded text-red-300 hover:text-red-500 hover:bg-red-50 transition-colors"><X size={9}/></button>
                                      </div>
                                    );
                                  })}
                                  {hiddenTabs.length > 0 && (
                                    <div className="flex flex-wrap gap-1 pt-0.5">
                                      {hiddenTabs.map(tb => (
                                        <button key={tb.id} onClick={() => addTab(tb.id)}
                                          className="text-[10px] px-2 py-0.5 rounded-full bg-gray-50 text-gray-400 border border-dashed border-gray-300 hover:bg-gray-100 hover:text-gray-600 transition-colors">
                                          + {tb.label}
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                </>
                              );
                            })()}
                          </div>
                        </div>

                        {/* Bypass roles */}
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[10px] font-semibold uppercase tracking-wide text-gray-400 w-14 flex-shrink-0">{t("lc.bypass")}</span>
                          {["admin", "manager", "consultant", "client"].map(role => {
                            const bypass = stage.rules?.bypass_roles ?? ["admin", "manager"];
                            const on = bypass.includes(role);
                            return (
                              <button key={role}
                                onClick={() => {
                                  const cur = stage.rules?.bypass_roles ?? ["admin", "manager"];
                                  const next = on ? cur.filter(r => r !== role) : [...cur, role];
                                  updateStage(idx, { rules: { ...(stage.rules ?? {}), bypass_roles: next } });
                                }}
                                className={`text-xs px-2.5 py-0.5 rounded-full font-semibold border transition-colors ${
                                  on ? "bg-amber-50 text-amber-700 border-amber-200" : "bg-white text-gray-400 border-gray-200"
                                }`}>
                                {ROLE_LABEL_KEYS[role] ? t(ROLE_LABEL_KEYS[role]) : cap(role)}
                              </button>
                            );
                          })}
                          <span className="text-[10px] text-gray-400 italic">{t("lc.bypass_hint")}</span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          <div className="flex justify-end pt-2 border-t border-gray-100">
            <button onClick={handleSave} disabled={saving}
              className="px-5 py-2 bg-[#1A4B8C] text-white text-sm font-semibold rounded-xl hover:bg-blue-900 disabled:opacity-50">
              {saving ? t("state.saving") : t("lc.save_template")}
            </button>
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden flex flex-col sm:flex-row" style={{ minHeight: 420 }}>
          {/* Left sidebar — template list; hidden on mobile when a template is selected */}
          <div className={`w-full sm:w-48 flex-shrink-0 sm:border-r border-gray-100 flex flex-col py-2 sm:max-h-none overflow-y-auto ${viewTmpl ? "hidden sm:flex" : "flex"}`}>
            {templates.map(tmpl => (
              <div key={tmpl.id}
                className={`group flex items-start gap-1 pr-2 transition-colors ${viewTmpl?.id === tmpl.id ? "bg-blue-50" : "hover:bg-gray-50"}`}>
                <button onClick={() => setViewTmpl(tmpl)} className={`flex-1 text-left px-4 py-3 min-w-0 ${tmpl.is_active === false ? "opacity-60" : ""}`}>
                  <div className={`font-semibold text-sm flex items-center gap-1.5 flex-wrap ${viewTmpl?.id === tmpl.id ? "text-blue-700" : "text-gray-800"}`}>
                    {tmpl.name}
                    {tmpl.is_active === false && <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-red-100 text-red-700">{lang === "es" ? "Desactivado" : "Deactivated"}</span>}
                  </div>
                  <div className="text-xs text-gray-400 mt-0.5 leading-tight">{tmpl.description}</div>
                </button>
                <button onClick={() => toggleActive(tmpl)} role="switch" aria-checked={tmpl.is_active !== false}
                  title={tmpl.is_active === false ? (lang === "es" ? "Activar" : "Activate") : (lang === "es" ? "Desactivar" : "Deactivate")}
                  className={`mt-3.5 relative inline-flex h-5 w-9 flex-shrink-0 rounded-full transition-colors ${tmpl.is_active === false ? "bg-gray-300 dark:bg-gray-600" : "bg-emerald-500"}`}>
                  <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${tmpl.is_active === false ? "left-0.5" : "left-[18px]"}`} />
                </button>
                <button onClick={() => handleDelete(tmpl)}
                  title={t("label.delete_template")}
                  className="opacity-0 group-hover:opacity-100 mt-3 text-red-300 hover:text-red-500 text-base leading-none flex-shrink-0 px-1">
                  ×
                </button>
              </div>
            ))}
          </div>

          {/* Right panel — vertical flow; full-screen on mobile when selected */}
          {viewTmpl && (
            <div className="flex-1 p-4 sm:p-6 overflow-y-auto">
              <div className="flex items-start justify-between gap-3 flex-wrap mb-6">
                <div className="min-w-0">
                  {/* Back button — mobile only */}
                  <button onClick={() => setViewTmpl(null)}
                    className="sm:hidden mb-2 text-xs text-blue-600 font-semibold flex items-center gap-1">
                    ← {t("action.back") || "Back"}
                  </button>
                  <div className="flex items-center gap-2 mb-0.5 flex-wrap">
                    <h3 className="font-bold text-gray-900 text-lg">{viewTmpl.name} Lifecycle</h3>
                    {viewTmpl.subtitle && (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-gray-100 text-gray-500">{viewTmpl.subtitle}</span>
                    )}
                  </div>
                  <p className="text-sm text-gray-500">{viewTmpl.description}</p>
                  {viewTmpl.is_active === false && (
                    <p className="mt-2 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-1.5 inline-block">
                      {lang === "es" ? "Desactivado: no se ofrece en la configuración por defecto, clientes, proyectos ni casos. Los casos que ya lo usan siguen igual."
                                     : "Deactivated: not offered in the defaults, customers, projects or cases. Cases that already use it are unchanged."}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2 flex-shrink-0">
                  <button onClick={() => toggleActive(viewTmpl)}
                    className={`px-3 py-1.5 text-sm font-semibold rounded-xl border ${viewTmpl.is_active === false ? "border-emerald-300 text-emerald-700 hover:bg-emerald-50" : "border-gray-300 text-gray-600 hover:bg-gray-50"}`}>
                    {viewTmpl.is_active === false ? (lang === "es" ? "Activar" : "Activate") : (lang === "es" ? "Desactivar" : "Deactivate")}
                  </button>
                  <button onClick={() => startEdit(viewTmpl)}
                    className="px-4 py-1.5 bg-[#1A4B8C] hover:bg-blue-900 text-white text-sm font-semibold rounded-xl">
                    <Pencil size={13} className="mr-1 inline" />{t("lc.edit_stages")}
                  </button>
                  <button onClick={() => handleDelete(viewTmpl)}
                    className="px-3 py-1.5 border border-red-200 text-red-500 hover:bg-red-50 text-sm font-semibold rounded-xl">
                    {t("action.delete")}
                  </button>
                </div>
              </div>

              <div className="max-w-md">
                {viewTmpl.stages.map((s, i) => (
                  <Fragment key={s.key}>
                    {i > 0 && (
                      <div className="ml-[18px] flex flex-col" style={{ gap: 0 }}>
                        <div className="w-px h-4 bg-gray-200 self-start ml-px" />
                        <div className="self-start ml-[-3px]" style={{ width: 0, height: 0, borderLeft: "4px solid transparent", borderRight: "4px solid transparent", borderTop: "5px solid #d1d5db" }} />
                      </div>
                    )}
                    <div className="flex items-center gap-3 bg-gray-50 border border-gray-100 rounded-xl px-4 py-3">
                      <div className="w-3 h-3 rounded-full flex-shrink-0" style={{ backgroundColor: s.color }} />
                      <span className="font-semibold text-gray-900 text-sm flex-1">{s.label}</span>
                      {s.is_terminal ? (
                        <span className="text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full bg-gray-100 text-gray-500 border border-gray-200">
                          {t("lc.terminal")}
                        </span>
                      ) : (
                        <div className="flex gap-1.5 flex-wrap justify-end">
                          {(s.allowed_roles ?? []).length === 0
                            ? <span className="text-[10px] text-gray-400 italic">{t("lc.any_role")}</span>
                            : (s.allowed_roles ?? []).map(r => {
                                const rm = ROLES.find(x => x.key === r);
                                if (!rm) return null;
                                return (
                                  <span key={r} className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${rm.activeCls}`}>
                                    {rm.label}
                                  </span>
                                );
                              })}
                          {(s.allowed_relations ?? []).length > 0 && (
                            <>
                              <span className="text-[10px] text-gray-300">·</span>
                              {(s.allowed_relations).map(r => {
                                const rm = RELATIONS.find(x => x.key === r);
                                if (!rm) return null;
                                return (
                                  <span key={r} className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${rm.activeCls}`}>
                                    {rm.label}
                                  </span>
                                );
                              })}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  </Fragment>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// CLIENT PROFILE VIEW
// ============================================================
const CASE_DEFAULTS_EMPTY = {
  priority: "medium", area_sap: "", area_industry: "", is_confidential: false, nda_required: false,
  description: "", sla: "standard", budget: "", work_mode: "remote", skills: "",
  travel_required: false, work_location: "", min_years_experience: "",
  languages_required: [], security_clearance: false, interview_required: false,
  interview_format: "video", interview_rounds: 1, technical_assessment: false,
};

function CaseDefaultsPanel({ profile, updateProfile }) {
  const { t } = useT();
  const { settings: catalogSettings } = useSystemSettings();
  const [form, setForm]   = useState(CASE_DEFAULTS_EMPTY);
  const [saving, setSaving] = useState(false);
  const [langInput, setLangInput] = useState("");

  useEffect(() => {
    const d = profile?.case_defaults ?? {};
    setForm({
      priority:             d.priority             ?? "medium",
      area_sap:             d.area_sap             ?? "",
      area_industry:        d.area_industry        ?? "",
      is_confidential:      d.is_confidential      ?? false,
      nda_required:         d.nda_required         ?? false,
      description:          d.description          ?? "",
      sla:                  d.sla                  ?? "standard",
      budget:               d.budget               ?? "",
      work_mode:            d.work_mode            ?? "remote",
      skills:               d.skills               ?? "",
      travel_required:      d.travel_required      ?? false,
      work_location:        d.work_location        ?? "",
      min_years_experience: d.min_years_experience ?? "",
      languages_required:   d.languages_required   ?? [],
      security_clearance:   d.security_clearance   ?? false,
      interview_required:   d.interview_required   ?? false,
      interview_format:     d.interview_format     ?? "video",
      interview_rounds:     d.interview_rounds     ?? 1,
      technical_assessment: d.technical_assessment ?? false,
    });
  }, [profile]);

  async function handleSave() {
    setSaving(true);
    try { await updateProfile({ case_defaults: form }); }
    catch (e) { alert(e.message); }
    setSaving(false);
  }

  function addLang(val) {
    const v = val.trim();
    if (!v || form.languages_required.includes(v)) return;
    setForm(p => ({ ...p, languages_required: [...p.languages_required, v] }));
    setLangInput("");
  }

  const sectionHdr = txt => (
    <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-3">{txt}</p>
  );

  return (
    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6 space-y-6">
      <div>
        <h2 className="font-bold text-gray-900">{t("cd.title")}</h2>
        <p className="text-sm text-gray-400 mt-0.5">{t("cd.subtitle")}</p>
      </div>

      {/* Case Info defaults */}
      <div>
        {sectionHdr(t("cd.section_info"))}
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Select label={t("cd.default_priority")} value={form.priority}
              onChange={e => setForm(p => ({ ...p, priority: e.target.value }))}
              options={["low","medium","high","critical"].map(v => ({ value: v, label: PRIORITY_LABEL_KEYS[v] ? t(PRIORITY_LABEL_KEYS[v]) : cap(v) }))} />
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">{t("cd.default_sap_area")}</label>
              <select value={form.area_sap} onChange={e => setForm(p => ({ ...p, area_sap: e.target.value }))}
                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500">
                <option value="">{t("cd.none")}</option>
                {(catalogSettings?.["catalog_sap_areas"] ?? SAP_AREAS).map(a => <option key={a} value={a}>{a}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">{t("cd.default_industry")}</label>
            <select value={form.area_industry} onChange={e => setForm(p => ({ ...p, area_industry: e.target.value }))}
              className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500">
              <option value="">{t("cd.none")}</option>
              {(catalogSettings?.["catalog_industries"] ?? INDUSTRY_AREAS).map(a => <option key={a} value={a}>{a}</option>)}
            </select>
          </div>
          <Textarea label={t("cd.default_desc_tmpl")} value={form.description}
            onChange={e => setForm(p => ({ ...p, description: e.target.value }))}
            placeholder={t("cd.desc_tmpl_ph")} />
          <div className="flex gap-6">
            {[["is_confidential", t("cd.private_default")],["nda_required", t("cd.nda_default")]].map(([k,lbl]) => (
              <label key={k} className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
                <input type="checkbox" checked={form[k]} onChange={e => setForm(p => ({ ...p, [k]: e.target.checked }))} className="rounded accent-blue-600" />
                {lbl}
              </label>
            ))}
          </div>
        </div>
      </div>

      {/* Scope defaults */}
      <div className="border-t border-gray-100 pt-5">
        {sectionHdr(t("cd.section_scope"))}
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">{t("cd.default_sla")}</label>
              <select value={form.sla} onChange={e => setForm(p => ({ ...p, sla: e.target.value }))}
                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500">
                {SLA_PRESETS.map(o => <option key={o.value} value={o.value}>{t(o.labelKey)}</option>)}
              </select>
            </div>
            <Input label={t("cd.default_budget")} type="number" value={form.budget}
              onChange={e => setForm(p => ({ ...p, budget: e.target.value }))} placeholder={t("case.ph_budget_num")} />
          </div>
          <Input label={t("cd.default_skills")} value={form.skills}
            onChange={e => setForm(p => ({ ...p, skills: e.target.value }))}
            placeholder={t("label.ph_skills")} />
        </div>
      </div>

      {/* Work arrangement defaults */}
      <div className="border-t border-gray-100 pt-5">
        {sectionHdr(t("cd.section_work"))}
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-3">
            {[
              { value: "remote", label: t("cd.mode_remote"),  desc: t("cd.mode_remote_desc") },
              { value: "onsite", label: t("cd.mode_onsite"),  desc: t("cd.mode_onsite_desc") },
              { value: "hybrid", label: t("cd.mode_hybrid"),  desc: t("cd.mode_hybrid_desc") },
            ].map(opt => (
              <button key={opt.value} type="button" onClick={() => setForm(p => ({ ...p, work_mode: opt.value }))}
                className={`text-left p-3 border-2 rounded-xl transition-all ${form.work_mode === opt.value ? "border-blue-500 bg-blue-50" : "border-gray-200 hover:border-gray-300"}`}>
                <div className="font-semibold text-sm text-gray-900">{opt.label}</div>
                <div className="text-xs text-gray-400 mt-0.5">{opt.desc}</div>
              </button>
            ))}
          </div>
          {(form.work_mode === "onsite" || form.work_mode === "hybrid") && (
            <Input label={t("cd.default_location")} value={form.work_location}
              onChange={e => setForm(p => ({ ...p, work_location: e.target.value }))} placeholder={t("case.ph_location_eg")} />
          )}
          <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
            <input type="checkbox" checked={form.travel_required} onChange={e => setForm(p => ({ ...p, travel_required: e.target.checked }))} className="rounded accent-blue-600" />
            {t("cd.travel_default")}
          </label>
        </div>
      </div>

      {/* Qualifications defaults */}
      <div className="border-t border-gray-100 pt-5">
        {sectionHdr(t("cd.section_qual"))}
        <div className="space-y-3">
          <Input label={t("cd.min_years")} type="number" value={form.min_years_experience}
            onChange={e => setForm(p => ({ ...p, min_years_experience: e.target.value }))} placeholder={t("proj.ph_n_eg")} />
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">{t("cd.default_langs")}</label>
            <div className="flex flex-wrap gap-1.5 mb-2">
              {form.languages_required.map(l => (
                <span key={l} className="inline-flex items-center gap-1 px-2 py-0.5 bg-blue-100 text-blue-700 text-xs rounded-full">
                  {l}
                  <button onClick={() => setForm(p => ({ ...p, languages_required: p.languages_required.filter(x => x !== l) }))}
                    className="hover:text-red-500"><X size={11} /></button>
                </span>
              ))}
            </div>
            <input value={langInput} onChange={e => setLangInput(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); addLang(langInput); } }}
              placeholder={t("cd.lang_ph")}
              className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>
          <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
            <input type="checkbox" checked={form.security_clearance} onChange={e => setForm(p => ({ ...p, security_clearance: e.target.checked }))} className="rounded accent-blue-600" />
            {t("cd.security_default")}
          </label>
        </div>
      </div>

      {/* Interview defaults */}
      <div className="border-t border-gray-100 pt-5">
        {sectionHdr(t("cd.section_interview"))}
        <div className="space-y-3">
          <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
            <input type="checkbox" checked={form.interview_required} onChange={e => setForm(p => ({ ...p, interview_required: e.target.checked }))} className="rounded accent-blue-600" />
            {t("cd.interview_default")}
          </label>
          {form.interview_required && (
            <>
              <div>
                <p className="text-sm font-medium text-gray-700 mb-2">{t("cd.default_format")}</p>
                <div className="grid grid-cols-3 gap-2">
                  {[["phone", t("cd.fmt_phone")],["video", t("cd.fmt_video")],["in_person", t("cd.fmt_in_person")]].map(([v,l]) => (
                    <button key={v} type="button" onClick={() => setForm(p => ({ ...p, interview_format: v }))}
                      className={`py-2 text-xs font-medium border-2 rounded-xl transition-all ${form.interview_format === v ? "border-blue-500 bg-blue-50 text-blue-700" : "border-gray-200 text-gray-600 hover:border-gray-300"}`}>
                      {l}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <p className="text-sm font-medium text-gray-700 mb-2">{t("cd.default_rounds")}</p>
                <div className="flex gap-2">
                  {[1,2,3].map(n => (
                    <button key={n} type="button" onClick={() => setForm(p => ({ ...p, interview_rounds: n }))}
                      className={`w-10 h-10 rounded-xl border-2 text-sm font-bold transition-all ${form.interview_rounds === n ? "border-blue-500 bg-blue-50 text-blue-700" : "border-gray-200 text-gray-600 hover:border-gray-300"}`}>
                      {n}
                    </button>
                  ))}
                </div>
              </div>
              <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
                <input type="checkbox" checked={form.technical_assessment} onChange={e => setForm(p => ({ ...p, technical_assessment: e.target.checked }))} className="rounded accent-blue-600" />
                {t("cd.tech_assess_default")}
              </label>
            </>
          )}
        </div>
      </div>

      <div className="flex justify-end pt-4 border-t border-gray-100">
        <button onClick={handleSave} disabled={saving}
          className="px-5 py-2.5 bg-blue-600 text-white text-sm font-semibold rounded-xl hover:bg-blue-700 disabled:opacity-50 transition-colors">
          {saving ? t("state.saving") : t("cd.save")}
        </button>
      </div>
    </div>
  );
}

const AS_DEFAULTS = {
  auto_assign_enabled: false, leader_auto_assign_enabled: false, application_window_days: 7, min_applicants: 3,
  require_manager_approval: true, prefer_known_consultants: true,
  allow_new_consultants: true, max_hourly_rate: "", preferred_expertise_level: "any",
  max_overcommitment_tolerance: 0, notify_on_new_application: true, notify_on_auto_assign: true,
  weight_skills: 25, weight_rating: 20, weight_client_familiarity: 15,
  weight_client_rating: 15, weight_experience: 10, weight_rate: 10, weight_commitment: 5,
  start_reminders_enabled: true, start_reminder_1_days: 3, start_reminder_2_days: 1,
  start_overdue_action: "auto_start", start_overdue_grace_hours: 24,
};

function AssignmentSettingsPanel({ profile, updateProfile }) {
  const { t } = useT();
  const [form, setForm] = useState(AS_DEFAULTS);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const s = profile?.assignment_settings ?? {};
    setForm({ ...AS_DEFAULTS, ...s, max_hourly_rate: s.max_hourly_rate ?? "" });
  }, [profile]);

  async function handleSave() {
    setSaving(true);
    try {
      await updateProfile({
        assignment_settings: { ...form, max_hourly_rate: form.max_hourly_rate ? Number(form.max_hourly_rate) : null },
      });
    } catch (e) { alert(e.message); }
    setSaving(false);
  }

  const totalWeight = (form.weight_skills ?? 0) + (form.weight_rating ?? 0) +
    (form.weight_client_familiarity ?? 0) + (form.weight_client_rating ?? 0) +
    (form.weight_experience ?? 0) + (form.weight_rate ?? 0) + (form.weight_commitment ?? 0);

  const sHdr = txt => <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-3">{txt}</p>;

  const Toggle = ({ field, label, desc }) => (
    <div className="flex items-center justify-between p-3 bg-gray-50 rounded-xl">
      <div>
        <div className="text-sm font-medium text-gray-900">{label}</div>
        {desc && <div className="text-xs text-gray-400 mt-0.5">{desc}</div>}
      </div>
      <button type="button" onClick={() => setForm(p => ({ ...p, [field]: !p[field] }))}
        className={`relative w-11 h-6 rounded-full transition-colors flex-shrink-0 ml-4 ${form[field] ? "bg-blue-600" : "bg-gray-300"}`}>
        <span className={`absolute top-1 w-4 h-4 bg-white rounded-full shadow transition-transform ${form[field] ? "translate-x-6" : "translate-x-1"}`} />
      </button>
    </div>
  );

  return (
    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6 space-y-6">
      <div>
        <h2 className="font-bold text-gray-900">{t("as.title")}</h2>
        <p className="text-sm text-gray-400 mt-0.5">{t("as.subtitle")}</p>
      </div>

      {/* Auto-assignment */}
      <div>
        {sHdr(t("as.section_auto"))}
        <div className="space-y-3">
          <Toggle field="auto_assign_enabled" label={t("as.auto_enabled")}
            desc={t("as.auto_enabled_desc")} />
          {form.auto_assign_enabled && (
            <div className="pl-4 border-l-2 border-blue-100 space-y-3 mt-1">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t("as.app_window")}</label>
                  <input type="number" min="1" max="90" value={form.application_window_days}
                    onChange={e => setForm(p => ({ ...p, application_window_days: Number(e.target.value) }))}
                    className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                  <p className="text-xs text-gray-400 mt-1">{t("as.app_window_desc")}</p>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t("as.min_applicants")}</label>
                  <input type="number" min="1" max="20" value={form.min_applicants}
                    onChange={e => setForm(p => ({ ...p, min_applicants: Number(e.target.value) }))}
                    className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                  <p className="text-xs text-gray-400 mt-1">{t("as.min_applicants_desc")}</p>
                </div>
              </div>
              <Toggle field="require_manager_approval" label={t("as.mgr_approval")}
                desc={t("as.mgr_approval_desc")} />
            </div>
          )}
          <Toggle
            field="leader_auto_assign_enabled"
            label={t("as.leader_auto_enabled")}
            desc={t("as.leader_auto_enabled_desc")}
          />
        </div>
      </div>

      {/* Selection preferences */}
      <div className="border-t border-gray-100 pt-5">
        {sHdr(t("as.section_pref"))}
        <div className="space-y-3">
          <Toggle field="prefer_known_consultants" label={t("as.prefer_known")}
            desc={t("as.prefer_known_desc")} />
          <Toggle field="allow_new_consultants" label={t("as.allow_new")}
            desc={t("as.allow_new_desc")} />
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">{t("as.max_rate")}</label>
              <input type="number" min="0" value={form.max_hourly_rate}
                onChange={e => setForm(p => ({ ...p, max_hourly_rate: e.target.value }))}
                placeholder={t("as.no_cap")}
                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
              <p className="text-xs text-gray-400 mt-1">{t("as.max_rate_desc")}</p>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">{t("as.pref_expertise")}</label>
              <select value={form.preferred_expertise_level}
                onChange={e => setForm(p => ({ ...p, preferred_expertise_level: e.target.value }))}
                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500">
                {[["any","exp.any"],["junior","exp.junior"],["mid","exp.mid"],["senior","exp.senior"],["expert","exp.expert"]].map(([v, k]) => (
                  <option key={v} value={v}>{t(k)}</option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              {t("as.overcommit_label")} — <span className="text-blue-600 font-bold">{form.max_overcommitment_tolerance}%</span>
            </label>
            <input type="range" min="0" max="20" step="5" value={form.max_overcommitment_tolerance}
              onChange={e => setForm(p => ({ ...p, max_overcommitment_tolerance: Number(e.target.value) }))}
              className="w-full h-2 bg-gray-200 rounded-full appearance-none cursor-pointer accent-blue-600" />
            <div className="flex justify-between text-xs text-gray-400 mt-1">
              <span>{t("as.strict")}</span><span>10%</span><span>{t("as.flexible")}</span>
            </div>
            <p className="text-xs text-gray-400 mt-1.5">
              {form.max_overcommitment_tolerance === 0
                ? t("as.overcommit_zero")
                : t("as.overcommit_nonzero").replace("{n}", form.max_overcommitment_tolerance)}
            </p>
          </div>
        </div>
      </div>

      {/* Scoring weights */}
      <div className="border-t border-gray-100 pt-5">
        {sHdr(t("as.section_scoring"))}
        <p className="text-xs text-gray-400 mb-4">
          {t("as.scoring_desc")}
          {" "}<span className={`font-bold ${totalWeight === 100 ? "text-green-600" : "text-blue-600"}`}>{t("as.scoring_total").replace("{n}", totalWeight)}</span>
        </p>
        <div className="space-y-4">
          {[
            ["weight_skills",             t("as.w_skills"),      t("as.w_skills_desc")],
            ["weight_rating",             t("as.w_rating"),      t("as.w_rating_desc")],
            ["weight_client_familiarity", t("as.w_client_fam"),  t("as.w_client_fam_desc")],
            ["weight_client_rating",      t("as.w_client_rat"),  t("as.w_client_rat_desc")],
            ["weight_experience",         t("as.w_experience"),  t("as.w_experience_desc")],
            ["weight_rate",               t("as.w_rate"),        t("as.w_rate_desc")],
            ["weight_commitment",         t("as.w_commit"),      t("as.w_commit_desc")],
          ].map(([field, label, desc]) => (
            <div key={field}>
              <div className="flex items-center justify-between mb-1.5">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-gray-900">{label}</span>
                  <span className="text-xs text-gray-400">{desc}</span>
                </div>
                <span className="text-sm font-bold text-blue-700 w-8 text-right flex-shrink-0">{form[field] ?? 0}</span>
              </div>
              <input type="range" min="0" max="50" step="5" value={form[field] ?? 0}
                onChange={e => setForm(p => ({ ...p, [field]: Number(e.target.value) }))}
                className="w-full h-1.5 bg-gray-200 rounded-full appearance-none cursor-pointer accent-blue-600" />
            </div>
          ))}
        </div>
        <div className="mt-4 flex gap-3">
          <div className="flex-1 bg-gray-50 rounded-xl p-3">
            <div className="text-xs text-gray-400 mb-2">{t("as.weight_dist")}</div>
            <div className="flex h-3 rounded-full overflow-hidden gap-0.5">
              {[
                ["weight_skills","#3b82f6"],["weight_rating","#8b5cf6"],
                ["weight_client_familiarity","#06b6d4"],["weight_client_rating","#14b8a6"],
                ["weight_experience","#f59e0b"],["weight_rate","#10b981"],["weight_commitment","#f97316"],
              ].map(([field, color]) => (
                <div key={field} style={{ flex: form[field] ?? 0, backgroundColor: color, minWidth: (form[field] ?? 0) > 0 ? 2 : 0 }} />
              ))}
            </div>
          </div>
          <button type="button" onClick={() => setForm(p => ({ ...p, ...AS_DEFAULTS }))}
            className="px-3 py-2 text-xs text-gray-500 border border-gray-200 rounded-xl hover:bg-gray-50">
            {t("as.reset")}
          </button>
        </div>
      </div>

      {/* Start Date Reminders */}
      <div className="border-t border-gray-100 pt-5">
        {sHdr(t("as.section_reminders"))}
        <div className="space-y-3">
          <Toggle field="start_reminders_enabled" label={t("as.reminders_enabled")}
            desc={t("as.reminders_enabled_desc")} />
          {form.start_reminders_enabled && (
            <div className="pl-4 border-l-2 border-amber-100 space-y-3 mt-1">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t("as.reminder_1")}</label>
                  <input type="number" min="1" max="30" value={form.start_reminder_1_days}
                    onChange={e => setForm(p => ({ ...p, start_reminder_1_days: Number(e.target.value) }))}
                    className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                  <p className="text-xs text-gray-400 mt-1">{t("as.reminder_1_desc")}</p>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t("as.reminder_2")}</label>
                  <input type="number" min="1" max="14" value={form.start_reminder_2_days}
                    onChange={e => setForm(p => ({ ...p, start_reminder_2_days: Number(e.target.value) }))}
                    className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                  <p className="text-xs text-gray-400 mt-1">{t("as.reminder_2_desc")}</p>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t("as.overdue_action")}</label>
                  <select value={form.start_overdue_action}
                    onChange={e => setForm(p => ({ ...p, start_overdue_action: e.target.value }))}
                    className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500">
                    <option value="auto_start">{t("as.overdue_auto_start")}</option>
                    <option value="notify_manager">{t("as.overdue_notify_mgr")}</option>
                    <option value="auto_unassign">{t("as.overdue_unassign")}</option>
                  </select>
                  <p className="text-xs text-gray-400 mt-1">{t("as.overdue_action_desc")}</p>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t("as.grace_period")}</label>
                  <input type="number" min="0" max="72" step="1" value={form.start_overdue_grace_hours}
                    onChange={e => setForm(p => ({ ...p, start_overdue_grace_hours: Number(e.target.value) }))}
                    className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                  <p className="text-xs text-gray-400 mt-1">{t("as.grace_desc")}</p>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Notifications */}
      <div className="border-t border-gray-100 pt-5">
        {sHdr(t("as.section_notif"))}
        <div className="space-y-3">
          <Toggle field="notify_on_new_application" label={t("as.notif_app")}
            desc={t("as.notif_app_desc")} />
          <Toggle field="notify_on_auto_assign" label={t("as.notif_auto")}
            desc={t("as.notif_auto_desc")} />
        </div>
      </div>

      <div className="flex justify-end pt-2 border-t border-gray-100">
        <button onClick={handleSave} disabled={saving}
          className="px-5 py-2 bg-[#1A4B8C] text-white text-sm font-semibold rounded-xl hover:bg-blue-900 disabled:opacity-50">
          {saving ? t("state.saving") : t("as.save")}
        </button>
      </div>
    </div>
  );
}

// ─── Transition Gates Panel ──────────────────────────────────────────────────

const ALL_ROLES = ["admin", "manager", "consultant", "client", "key_user", "internal_consultant", "project_manager"];

// Where each gate condition leads when clicked in the case status carousel (one list for all stages).
function GateTabsEditor({ settings, setSetting }) {
  const saved = gateTabs(settings);
  const [draft, setDraft] = useState(saved);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState(null);   // 'saving' | 'saved'
  useEffect(() => { setDraft(gateTabs(settings)); }, [JSON.stringify(settings?.gate_condition_tabs ?? {})]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  async function save() {
    setState('saving');
    await setSetting('gate_condition_tabs', draft);
    setState('saved'); setTimeout(() => setState(null), 2000);
  }
  return (
    <div className="border border-gray-200 rounded-xl overflow-hidden">
      <button onClick={() => setOpen(o => !o)} className="w-full flex items-center justify-between px-4 py-3 bg-gray-50 hover:bg-gray-100 text-left">
        <span>
          <span className="block text-sm font-semibold text-gray-800">Ir a la pestaña</span>
          <span className="block text-xs text-gray-500">Pestaña del caso que se abre al hacer clic en cada condición, en el carrusel de estados del caso.</span>
        </span>
        <ChevronDown size={16} className={`text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="p-4 space-y-2">
          {GATE_CONDITIONS.map(c => (
            <div key={c.key} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="flex-1 min-w-[200px] text-gray-700">{c.label}</span>
              <select value={draft[c.key] ?? ''} onChange={e => setDraft(d => ({ ...d, [c.key]: e.target.value }))}
                className="px-2 py-1 border border-gray-200 rounded-lg text-sm bg-white min-w-[180px]">
                <option value="">— Sin enlace —</option>
                {CASE_TAB_OPTIONS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
            </div>
          ))}
          <div className="flex justify-end gap-2 pt-2">
            <button onClick={() => setDraft(gateTabs({}))} className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50">Valores iniciales</button>
            <button onClick={save} disabled={!dirty || state === 'saving'} className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-40">{state === 'saving' ? 'Guardando…' : state === 'saved' ? 'Guardado ✓' : 'Guardar'}</button>
          </div>
        </div>
      )}
    </div>
  );
}

function TransitionGatesPanel({ auth }) {
  const { t } = useT();
  const { settings, setSetting } = useSystemSettings();
  const { templates, loadingTmpl } = useLifecycleTemplates();

  // All lifecycles: presets + custom templates
  const allLifecycles = [
    ...Object.entries(LIFECYCLE_PRESETS).map(([key, lc]) => ({ key, name: lc.name, stages: lc.stages, source: "preset" })),
    ...(templates || []).map(tmpl => ({ key: tmpl.key, name: tmpl.name, stages: tmpl.stages, source: "custom" })),
  ];

  const [selectedLcKey, setSelectedLcKey] = useState(allLifecycles[1]?.key ?? "standard");
  const [saving, setSaving] = useState(false);
  const [expandedStage, setExpandedStage] = useState(null);

  // Gates stored in system settings as { [lifecycleKey]: { [stageKey]: { enabled, exempt_roles, conditions: [{key, enabled, mode}] } } }
  const allGates = settings["transition_gates"] ?? {};
  const [localGates, setLocalGates] = useState(() => allGates);

  // When settings load, sync
  useEffect(() => { setLocalGates(allGates); }, [JSON.stringify(allGates)]);

  const currentLc = allLifecycles.find(lc => lc.key === selectedLcKey);
  const activeStages = (currentLc?.stages ?? []).filter(s => !s.is_terminal);

  function getLcGates() { return localGates[selectedLcKey] ?? {}; }

  function getStageGate(stageKey) {
    const def = getLcGates()[stageKey];
    if (def) return def;
    // Default: off for all conditions
    return { enabled: false, exempt_roles: ["admin"], conditions: GATE_CONDITIONS.map(c => ({ key: c.key, enabled: false, mode: "block" })) };
  }

  function updateStageGate(stageKey, updater) {
    setLocalGates(prev => {
      const lcGates = prev[selectedLcKey] ?? {};
      const current = lcGates[stageKey] ?? getStageGate(stageKey);
      return { ...prev, [selectedLcKey]: { ...lcGates, [stageKey]: updater(current) } };
    });
  }

  function toggleGateEnabled(stageKey) {
    updateStageGate(stageKey, g => ({ ...g, enabled: !g.enabled }));
  }

  function mergeConditions(existing) {
    const base = existing ?? [];
    const merged = [...base];
    for (const def of GATE_CONDITIONS) {
      if (!merged.some(c => c.key === def.key)) {
        merged.push({ key: def.key, enabled: false, mode: "block" });
      }
    }
    return merged;
  }

  function toggleCondition(stageKey, condKey) {
    updateStageGate(stageKey, g => {
      const merged = mergeConditions(g.conditions);
      return { ...g, conditions: merged.map(c => c.key === condKey ? { ...c, enabled: !c.enabled } : c) };
    });
  }

  function setConditionMode(stageKey, condKey, mode) {
    updateStageGate(stageKey, g => {
      const merged = mergeConditions(g.conditions);
      return { ...g, conditions: merged.map(c => c.key === condKey ? { ...c, mode } : c) };
    });
  }

  function toggleExemptRole(stageKey, role) {
    updateStageGate(stageKey, g => {
      const roles = g.exempt_roles ?? ["admin"];
      return { ...g, exempt_roles: roles.includes(role) ? roles.filter(r => r !== role) : [...roles, role] };
    });
  }

  async function handleSave() {
    setSaving(true);
    await setSetting("transition_gates", localGates);
    setSaving(false);
  }

  if (loadingTmpl) return <div className="flex items-center justify-center py-12"><div className="w-6 h-6 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" /></div>;

  const stageGatesWithData = activeStages.map(s => ({ stage: s, gate: getStageGate(s.key) }));
  const enabledCount = stageGatesWithData.filter(({ gate }) => gate.enabled).length;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <p className="text-sm text-gray-500 mt-0.5">
            Define requirements that must be met before a case can move into a status.
            Each condition can <span className="font-medium text-orange-600">warn</span> (allow override) or <span className="font-medium text-red-600">block</span> (hard stop).
          </p>
        </div>
        <button onClick={handleSave} disabled={saving}
          className="px-4 py-2 bg-[#1A4B8C] text-white text-sm font-semibold rounded-xl hover:bg-blue-900 disabled:opacity-50 flex-shrink-0">
          {saving ? "Saving…" : "Save gates"}
        </button>
      </div>

      {/* Lifecycle selector */}
      <div className="flex items-center gap-3 flex-wrap">
        <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Lifecycle</span>
        <div className="flex gap-2 flex-wrap">
          {allLifecycles.map(lc => (
            <button key={lc.key}
              onClick={() => setSelectedLcKey(lc.key)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                selectedLcKey === lc.key
                  ? "bg-blue-600 text-white border-blue-600"
                  : "bg-white text-gray-600 border-gray-200 hover:border-blue-300"
              }`}>
              {lc.name}
              {lc.source === "custom" && <span className="ml-1 opacity-60">custom</span>}
            </button>
          ))}
        </div>
      </div>

      {/* Summary bar */}
      {enabledCount > 0 && (
        <div className="flex items-center gap-2 px-3 py-2 bg-blue-50 border border-blue-100 rounded-xl text-xs text-blue-700">
          <Check size={13} className="text-blue-500 flex-shrink-0" />
          Gates active on {enabledCount} of {activeStages.length} stages in this lifecycle
        </div>
      )}

      {/* Stage rows */}
      <div className="space-y-2">
        {stageGatesWithData.map(({ stage, gate }) => {
          const isExpanded = expandedStage === stage.key;
          const activeConditions = (gate.conditions ?? []).filter(c => c.enabled);
          const blockers = activeConditions.filter(c => c.mode === "block").length;
          const warnings = activeConditions.filter(c => c.mode === "warn").length;

          return (
            <div key={stage.key}
              className={`border rounded-xl overflow-hidden transition-colors ${
                gate.enabled ? "border-blue-200 bg-blue-50" : "border-gray-100 bg-white"
              }`}>
              {/* Stage header row */}
              <div className="flex items-center gap-3 px-4 py-3">
                {/* Color dot */}
                <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: stage.color }} />

                {/* Stage name */}
                <span className="text-sm font-semibold text-gray-700 flex-1 min-w-0">
                  → {stage.label}
                  <span className="ml-1.5 text-xs font-normal text-gray-400">({stage.key})</span>
                </span>

                {/* Condition badges */}
                {gate.enabled && (
                  <div className="flex items-center gap-1.5 flex-shrink-0">
                    {blockers > 0 && (
                      <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-red-100 text-red-700">
                        {blockers} block{blockers !== 1 ? "s" : ""}
                      </span>
                    )}
                    {warnings > 0 && (
                      <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-orange-100 text-orange-700">
                        {warnings} warn
                      </span>
                    )}
                  </div>
                )}

                {/* Enable toggle */}
                <button onClick={() => toggleGateEnabled(stage.key)}
                  className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors flex-shrink-0 ${
                    gate.enabled ? "bg-blue-600" : "bg-gray-200"
                  }`}>
                  <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                    gate.enabled ? "translate-x-[18px]" : "translate-x-[3px]"
                  }`} />
                </button>

                {/* Expand toggle */}
                {gate.enabled && (
                  <button onClick={() => setExpandedStage(isExpanded ? null : stage.key)}
                    className="text-gray-400 hover:text-gray-600 flex-shrink-0">
                    {isExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                  </button>
                )}
              </div>

              {/* Expanded conditions */}
              {gate.enabled && isExpanded && (
                <div className="border-t border-blue-100 bg-white">
                  {/* Exempt roles */}
                  <div className="px-4 py-3 border-b border-gray-100">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-semibold text-gray-500">Bypass for roles:</span>
                      {ALL_ROLES.map(role => {
                        const exempt = (gate.exempt_roles ?? []).includes(role);
                        return (
                          <button key={role} onClick={() => toggleExemptRole(stage.key, role)}
                            className={`px-2.5 py-1 text-[10px] font-semibold rounded-full border transition-colors ${
                              exempt
                                ? "bg-purple-100 text-purple-700 border-purple-200"
                                : "bg-gray-50 text-gray-400 border-gray-200 hover:border-gray-300"
                            }`}>
                            {cap(role.replace(/_/g, " "))}
                            {exempt && " ✓"}
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-[10px] text-gray-400 mt-1">Users with these roles can proceed even if conditions are not met.</p>
                  </div>

                  {/* Conditions list */}
                  <div className="divide-y divide-gray-50">
                    {GATE_CONDITIONS.map(condDef => {
                      const condState = (gate.conditions ?? []).find(c => c.key === condDef.key)
                        ?? { key: condDef.key, enabled: false, mode: "block" };
                      return (
                        <div key={condDef.key}
                          className={`flex items-start gap-3 px-4 py-3 transition-colors ${
                            condState.enabled ? "bg-white" : "bg-gray-50"
                          }`}>
                          {/* Enabled toggle */}
                          <button onClick={() => toggleCondition(stage.key, condDef.key)}
                            className={`mt-0.5 flex-shrink-0 relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${
                              condState.enabled ? "bg-blue-500" : "bg-gray-200"
                            }`}>
                            <span className={`inline-block h-2.5 w-2.5 transform rounded-full bg-white shadow transition-transform ${
                              condState.enabled ? "translate-x-[13px]" : "translate-x-[2px]"
                            }`} />
                          </button>

                          {/* Label + desc */}
                          <div className="flex-1 min-w-0">
                            <p className={`text-xs font-semibold ${condState.enabled ? "text-gray-800" : "text-gray-400"}`}>
                              {condDef.label}
                            </p>
                            <p className="text-[10px] text-gray-400 mt-0.5">{condDef.description}</p>
                          </div>

                          {/* Mode selector */}
                          {condState.enabled && (
                            <div className="flex items-center gap-1 flex-shrink-0">
                              <button onClick={() => setConditionMode(stage.key, condDef.key, "warn")}
                                className={`px-2.5 py-1 text-[10px] font-bold rounded-l-lg border transition-colors ${
                                  condState.mode === "warn"
                                    ? "bg-orange-500 text-white border-orange-500"
                                    : "bg-white text-gray-400 border-gray-200 hover:border-orange-300"
                                }`}>
                                Warn
                              </button>
                              <button onClick={() => setConditionMode(stage.key, condDef.key, "block")}
                                className={`px-2.5 py-1 text-[10px] font-bold rounded-r-lg border border-l-0 transition-colors ${
                                  condState.mode === "block"
                                    ? "bg-red-500 text-white border-red-500"
                                    : "bg-white text-gray-400 border-gray-200 hover:border-red-300"
                                }`}>
                                Block
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
      <GateTabsEditor settings={settings} setSetting={setSetting} />
    </div>
  );
}

export { LifecycleSettingsView, CASE_DEFAULTS_EMPTY, CaseDefaultsPanel, AS_DEFAULTS, AssignmentSettingsPanel, TransitionGatesPanel };
