// Pure-data constants — no React or Supabase dependencies

const ROLE_PERMISSIONS_DEFAULTS = {
  create_cases:               { admin:true,  manager:true,  consultant:false, client:true,  key_user:true,  headhunter:false, final_user:false, internal_consultant:true,  project_manager:true  },
  view_all_cases:             { admin:true,  manager:true,  consultant:false, client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:true  },
  approve_specs:              { admin:true,  manager:true,  consultant:false, client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:true  },
  regen_specs:                { admin:true,  manager:true,  consultant:false, client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:false },
  upload_docs:                { admin:true,  manager:true,  consultant:true,  client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:true,  project_manager:true  },
  delete_docs:                { admin:true,  manager:true,  consultant:false, client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:false },
  delete_own_docs:            { admin:true,  manager:true,  consultant:false, client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:false },
  view_docs:                  { admin:true,  manager:true,  consultant:true,  client:true,  key_user:true,  headhunter:false, final_user:true,  internal_consultant:true,  project_manager:true  },
  add_activities:             { admin:true,  manager:true,  consultant:true,  client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:true,  project_manager:true  },
  log_time:                   { admin:true,  manager:true,  consultant:true,  client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:true,  project_manager:false },
  apply_to_cases:             { admin:false, manager:false, consultant:true,  client:false, key_user:false, headhunter:true,  final_user:false, internal_consultant:false, project_manager:false },
  view_reports:               { admin:true,  manager:true,  consultant:false, client:true,  key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:true  },
  manage_invoices:            { admin:true,  manager:true,  consultant:false, client:true,  key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:false },
  view_lifecycle:             { admin:true,  manager:true,  consultant:true,  client:true,  key_user:false, headhunter:false, final_user:true,  internal_consultant:true,  project_manager:true  },
  submit_specs:               { admin:true,  manager:true,  consultant:true,  client:true,  key_user:true,  headhunter:false, final_user:false, internal_consultant:true,  project_manager:true  },
  generate_dev_plan:          { admin:true,  manager:true,  consultant:true,  client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:false },
  require_team_signup:        { admin:false, manager:false, consultant:false, client:false, key_user:true,  headhunter:false, final_user:true,  internal_consultant:true,  project_manager:true  },
  edit_activity_phase:        { admin:true,  manager:true,  consultant:true,  client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:true,  project_manager:true  },
  edit_activity_predecessors: { admin:true,  manager:true,  consultant:true,  client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:true,  project_manager:true  },
  bulk_delete_activities:     { admin:true,  manager:true,  consultant:false, client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:false },
  bulk_delete_subcases:       { admin:true,  manager:true,  consultant:false, client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:false },
  arena_see_all_cases:        { admin:true,  manager:true,  consultant:true,  client:false, key_user:false, headhunter:true,  final_user:false, internal_consultant:true,  project_manager:true  },
  create_projects:            { admin:true,  manager:true,  consultant:false, client:true,  key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:true  },
  view_audit_log:             { admin:true,  manager:true,  consultant:false, client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:false },
  send_prospect_invites:      { admin:true,  manager:true,  consultant:false, client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:false },
  reopen_cases:               { admin:true,  manager:true,  consultant:false, client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:true  },
  edit_lifecycle:             { admin:true,  manager:true,  consultant:false, client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:true  },
  export_pdf_docs:            { admin:true,  manager:true,  consultant:true,  client:true,  key_user:true,  headhunter:false, final_user:false, internal_consultant:true,  project_manager:true  },
  manage_proposals:           { admin:true,  manager:false,  consultant:false, client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:false },
  manage_own_project_proposals: { admin:true, manager:true,  consultant:false, client:true,  key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:true, area_leader:true },
  upload_project_docs:        { admin:true,  manager:true,  consultant:false, client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:true  },
  run_sap_implementation:     { admin:true,  manager:true,  consultant:true,  client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:false },
  edit_sap_setup:             { admin:true,  manager:true,  consultant:false, client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:false },
  release_transports:         { admin:true,  manager:true,  consultant:true,  client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:false },
  confirm_transport_imports:  { admin:true,  manager:true,  consultant:false, client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:true  },
  approve_asbuilt_spec:       { admin:true,  manager:true,  consultant:false, client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:true  },
  add_subcases:               { admin:true, manager:true, consultant:false, client:true, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:false },
  view_case_costs:            { admin:true, manager:true, consultant:false, client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:false },
  change_case_sap_env:        { admin:true, manager:true, consultant:false, client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:false },
  invite_case_client:         { admin:true, manager:true, consultant:true, client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:false },
  manage_case_consultants:    { admin:true, manager:true, consultant:false, client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:false },
  save_as_template:           { admin:true, manager:true, consultant:false, client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:false },
  manage_milestones:          { admin:true, manager:true, consultant:true, client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:false },
  post_internal_comments:     { admin:true, manager:true, consultant:false, client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:false },
  approve_time:               { admin:true, manager:true, consultant:false, client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:false },
  delete_time_entries:        { admin:true, manager:true, consultant:false, client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:false },
  bulk_edit_cases:            { admin:true, manager:true, consultant:false, client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:false },
  move_kanban_cards:          { admin:true, manager:true, consultant:false, client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:false },
  manage_sla:                 { admin:true, manager:true, consultant:false, client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:false },
  manage_db_connections:      { admin:true, manager:true, consultant:false, client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:false },
  manage_team_members:        { admin:true, manager:true, consultant:false, client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:false },
  view_sap_implementation:    { admin:true, manager:true, consultant:true, client:false, key_user:true, headhunter:false, final_user:false, internal_consultant:true, project_manager:true },
  view_transports:            { admin:true, manager:true, consultant:true, client:false, key_user:true, headhunter:false, final_user:false, internal_consultant:true, project_manager:true },
  auto_assign_creator:        { admin:false, manager:false, consultant:true, client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:false, area_leader:false },
  manage_migrations:          { admin:true, manager:true, consultant:false, client:false, key_user:false, headhunter:false, final_user:false, internal_consultant:false, project_manager:false },
};

// ============================================================
// GENERATION CONTEXT DEFAULTS
// ============================================================
const GENERATION_CONTEXT_DEFAULTS = {
  include_client_info:   true,
  include_sap_profile:   true,
  include_case_metadata: true,
  include_project_ctx:   false,
  include_project_docs:  false,
  include_related_cases: false,
  related_cases_count:   3,
  sap_live_check:        false,
  // Language of generated documents when the customer documents do not set one (es / en / …).
  default_doc_language:  '',   // '' = the user's interface language
  // Interactive prototype inputs: characters of the customer requirements, primary and reference spec.
  prototype_customer_chars:  4000,
  prototype_primary_chars:   9000,
  prototype_reference_chars: 3000,
  // Specs the prototype is generated from, first available wins (Spec A is the reference otherwise).
  prototype_source_order: ['c'],
  // Customer / spec words that switch a forced SAP GUI prototype to Fiori (comma-separated).
  prototype_fiori_auto: {
    enabled: true,
    keywords: 'fiori, sapui5, ui5, handheld, hand-held, m[oó]vil, mobile, tablet, smartphone, celular, esc[aá]ner, scanner, launchpad, aplicaci[oó]n web, web app, responsive',
  },
  request_summary_sections: [
    { name: 'Customer Request Summary',   enabled: true  },
    { name: 'Key Considerations',         enabled: true  },
    { name: 'Impacted Business Processes',enabled: false },
    { name: 'Open Questions',             enabled: false },
    { name: 'SAP Objects Referenced',     enabled: false },
    { name: 'Out of Scope',               enabled: false },
    { name: 'Assumptions',                enabled: false },
    { name: 'Risks & Dependencies',       enabled: false },
    { name: 'Suggested Technical Approach', enabled: false },
    { name: 'Estimated Complexity',       enabled: false },
    { name: 'Referenced T-Codes & Transactions', enabled: false },
    // Not written by the text model: the live SAP check (existence of the objects in the system).
    { name: 'SAP Objects in the System (live check)', enabled: true, kind: 'sap_live' },
  ],
};

// ============================================================
// GENERATION PROFILES DEFAULTS
// ============================================================
const GENERATION_PROFILE_DEFAULTS = {
  default_profile: "standard",
  profiles: {
    basic: {
      additional_instructions: "",
      spec_a:   { executive_summary:true, scope:true, pros_cons:false, technical_recommendation:false, technical_objects:true,  time_estimation:true,  screen_prototype:false, risks_assumptions:false, next_steps:false },
      spec_b:   { executive_summary:true, scope:true, pros_cons:false, technical_recommendation:false, configuration_objects:true, implementation_timeline:true, screen_prototype:false, risks_assumptions:false, next_steps:false },
      spec_c:   { executive_summary:true, scope:true, customer_proposal_details:true, technical_objects:true, time_estimation:true, screen_prototype:false, assumptions:false, next_steps:false },
      spec_d:   { executive_summary:true, context:true, actors_permissions:true, scope:true, screen_behavior:true, business_rules:false, acceptance_criteria:true, time_estimation:true },
      dev_plan: { scope_summary:true, design_phase:true, development_phase:true, dependencies_risks:false, estimated_timeline:false },
    },
    standard: {
      additional_instructions: "",
      spec_a:   { executive_summary:true, scope:true, pros_cons:true, technical_recommendation:true, technical_objects:true,  time_estimation:true,  screen_prototype:false, risks_assumptions:true, next_steps:false },
      spec_b:   { executive_summary:true, scope:true, pros_cons:true, technical_recommendation:true, configuration_objects:true, implementation_timeline:true, screen_prototype:false, risks_assumptions:true, next_steps:false },
      spec_c:   { executive_summary:true, scope:true, customer_proposal_details:true, technical_objects:true, time_estimation:true, screen_prototype:false, assumptions:true, next_steps:false },
      spec_d:   { executive_summary:true, context:true, actors_permissions:true, scope:true, screen_behavior:true, business_rules:true, acceptance_criteria:true, time_estimation:true },
      dev_plan: { scope_summary:true, design_phase:true, development_phase:true, dependencies_risks:true, estimated_timeline:false },
    },
    full: {
      additional_instructions: "",
      spec_a:   { executive_summary:true, scope:true, pros_cons:true, technical_recommendation:true, technical_objects:true,  time_estimation:true,  screen_prototype:true, risks_assumptions:true, next_steps:true },
      spec_b:   { executive_summary:true, scope:true, pros_cons:true, technical_recommendation:true, configuration_objects:true, implementation_timeline:true, screen_prototype:true, risks_assumptions:true, next_steps:true },
      spec_c:   { executive_summary:true, scope:true, customer_proposal_details:true, technical_objects:true, time_estimation:true, screen_prototype:true, assumptions:true, next_steps:true },
      spec_d:   { executive_summary:true, context:true, actors_permissions:true, scope:true, screen_behavior:true, business_rules:true, acceptance_criteria:true, time_estimation:true },
      dev_plan: { scope_summary:true, design_phase:true, development_phase:true, dependencies_risks:true, estimated_timeline:true },
    },
  },
};

// Document + section metadata used by settings UI and prompt builder
const GEN_DOCS = [
  { key:"spec_a",   label:"Spec A — Custom ABAP",       sections:[
    { key:"executive_summary",        label:"Executive Summary" },
    { key:"scope",                    label:"Scope" },
    { key:"pros_cons",                label:"Pros & Cons" },
    { key:"technical_recommendation", label:"Technical Recommendation" },
    { key:"technical_objects",        label:"Technical Objects" },
    { key:"time_estimation",          label:"Time Estimation" },
    { key:"screen_prototype",         label:"SAP Screen Prototype" },
    { key:"risks_assumptions",        label:"Risks & Assumptions" },
    { key:"next_steps",               label:"Next Steps" },
  ]},
  { key:"spec_b",   label:"Spec B — Standard SAP",      sections:[
    { key:"executive_summary",        label:"Executive Summary" },
    { key:"scope",                    label:"Scope" },
    { key:"pros_cons",                label:"Pros & Cons" },
    { key:"technical_recommendation", label:"Technical Recommendation" },
    { key:"configuration_objects",    label:"Configuration Objects" },
    { key:"implementation_timeline",  label:"Implementation Timeline" },
    { key:"screen_prototype",         label:"SAP Screen Prototype" },
    { key:"risks_assumptions",        label:"Risks & Assumptions" },
    { key:"next_steps",               label:"Next Steps" },
  ]},
  { key:"spec_c",   label:"Spec C — Customer Proposal", sections:[
    { key:"executive_summary",          label:"Executive Summary" },
    { key:"scope",                      label:"Scope" },
    { key:"customer_proposal_details",  label:"Customer Proposal Details" },
    { key:"technical_objects",          label:"Technical Objects" },
    { key:"time_estimation",            label:"Time Estimation" },
    { key:"screen_prototype",           label:"SAP Screen Prototype" },
    { key:"assumptions",                label:"Assumptions" },
    { key:"next_steps",                 label:"Next Steps" },
  ]},
  { key:"spec_d",   label:"Spec D — Customer Specification", sections:[
    { key:"executive_summary",     label:"Executive Summary" },
    { key:"context",               label:"Context" },
    { key:"actors_permissions",    label:"Actors & Permissions" },
    { key:"scope",                 label:"Scope" },
    { key:"screen_behavior",       label:"Screen Behavior" },
    { key:"business_rules",        label:"Business Rules" },
    { key:"acceptance_criteria",   label:"Acceptance Criteria" },
    { key:"time_estimation",       label:"Time Estimation" },
  ]},
  { key:"dev_plan", label:"Dev & Design Plan",           sections:[
    { key:"scope_summary",       label:"Project Scope Summary" },
    { key:"design_phase",        label:"Design Phase" },
    { key:"development_phase",   label:"Development Phase" },
    { key:"dependencies_risks",  label:"Dependencies & Risks" },
    { key:"estimated_timeline",  label:"Estimated Timeline" },
  ]},
];

const WIZARD_MODE_DEFAULTS = {
  case: {
    admin:"ask", manager:"ask", consultant:"express", client:"ask",
    key_user:"ask", headhunter:"express", final_user:"ask",
    internal_consultant:"ask", project_manager:"ask",
  },
  project: {
    admin:"ask", manager:"ask", consultant:"express", client:"ask",
    key_user:"ask", headhunter:"express", final_user:"ask",
    internal_consultant:"ask", project_manager:"ask",
  },
};

// Controls which roles can see detailed data for OTHER consultants in Arena.
// Own data is always visible regardless of these settings.
const ARENA_VISIBILITY_DEFAULTS = {
  show_name:    { admin: true, manager: true, consultant: false, headhunter: true,  client: true,  key_user: false, final_user: false, project_manager: true,  internal_consultant: false },
  show_rate:    { admin: true, manager: true, consultant: false, headhunter: true,  client: true,  key_user: false, final_user: false, project_manager: true,  internal_consultant: false },
  show_contact: { admin: true, manager: true, consultant: false, headhunter: false, client: false, key_user: false, final_user: false, project_manager: false, internal_consultant: false },
  show_skills:  { admin: true, manager: true, consultant: true,  headhunter: true,  client: true,  key_user: false, final_user: false, project_manager: true,  internal_consultant: true  },
};

export {
  ROLE_PERMISSIONS_DEFAULTS,
  WIZARD_MODE_DEFAULTS,
  GENERATION_CONTEXT_DEFAULTS,
  GENERATION_PROFILE_DEFAULTS,
  GEN_DOCS,
  ARENA_VISIBILITY_DEFAULTS,
};
