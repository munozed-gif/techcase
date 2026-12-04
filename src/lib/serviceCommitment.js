// Service commitment of a case: whether the requirement is ours to serve. It decides the version of the
// customer reports (full / limited) and whether specs can be generated and estimated (admin always can).
//   1. cases.service_commitment.mode set by a manager / admin wins ('evaluation' forces evaluation only);
//   2. the current lifecycle stage has rules.commits_service (e.g. Confirmed and later; every Help Desk stage);
//   3. the project has an active hours plan (service_contracts kind 'plan', status 'active');
//   4. a lifecycle with no stage marked commits_service does not use the concept: committed (as before).
export function serviceCommitment({ manual, stageCommits, commitConfigured, hasPlan }) {
  if (manual?.mode === 'evaluation') return { committed: false, reason: 'manual_evaluation', manual };
  if (manual?.mode === 'committed') return { committed: true, reason: 'manual', manual };
  if (!commitConfigured) return { committed: true, reason: 'not_configured' };
  if (stageCommits) return { committed: true, reason: 'stage' };
  if (hasPlan) return { committed: true, reason: 'hours_plan' };
  return { committed: false, reason: 'evaluation' };
}

export const COMMITMENT_REASONS = {
  manual_evaluation: ['Marked "evaluation only"', 'Marcado «solo evaluación»'],
  manual: ['Marked as committed', 'Marcado como comprometido'],
  not_configured: ['The lifecycle does not use the service commitment', 'El ciclo de vida no usa el compromiso de servicio'],
  stage: ['The case status commits the service', 'El estado del caso compromete el servicio'],
  hours_plan: ['The project has an active hours plan', 'El proyecto tiene un plan de horas activo'],
  evaluation: ['The customer only asked for an evaluation (no commitment yet)', 'El cliente solo pidió evaluar (sin compromiso todavía)'],
};
