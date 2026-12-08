// Who runs the functional / user tests of a case: the project team (billable) or the customer (an external person or a
// platform role of the customer: not billable). projects.test_execution is the default, cases.test_execution overrides it:
// { functional_test: 'customer' | 'team', user_test: 'customer' | 'team' }.
// A scenario activity of a test the customer runs (customer_run) carries no hours: it is out of the estimate, the progress
// and the costs, takes no time entries and only records its result. Cancelled activities never count either.
export const TEST_PHASES = ['functional_test', 'user_test'];
export const testExecutor = (caseRow, projectRow, phase) =>
  caseRow?.test_execution?.[phase] || projectRow?.test_execution?.[phase] || 'team';
/** Activities that make up the plan's hours and progress. */
export const countsInPlan = a => a && a.status !== 'cancelled' && a.status !== 'superseded' && !a.customer_run;
