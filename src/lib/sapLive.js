// Live SAP access of the spec pipeline (CaseSubPanels requireSap / callSap).
// Rule: when the configuration asks for the live SAP check (generation context → client → project → case),
// every step that works with the system uses it. Without a connection the step STOPS (it never goes on without
// SAP); when the connection drops during the step, it reconnects and continues, and stops only after the
// configured reconnection attempts (spec_analysis_policy.live_check.reconnect_attempts).

/** The step could not get (or keep) the live SAP access the configuration requires: it stopped. */
export class SapRequiredError extends Error {
  constructor(message) { super(message); this.name = 'SapRequiredError'; this.sapRequired = true; }
}
export const isSapRequiredError = e => !!e?.sapRequired;

// Errors of the call that mean the SAP tools (MCP server / tunnel / bridge) did not answer.
const CONN_ERR = /mcp|connection (closed|error|refused|reset)|listing tools|tool server|tunnel|bridge|ECONN|ETIMEDOUT|fetch failed|socket hang up|network error|502|503|504|bad gateway|gateway time/i;
export const isSapConnError = e => CONN_ERR.test(String(e?.message ?? e ?? ''));

// The model is told to answer with this marker when the SAP tools stop answering mid-call, instead of going on
// from memory; the caller then reconnects and runs the call again.
export const SAP_DOWN_MARKER = 'SAP_TOOLS_UNAVAILABLE';
export const SAP_DOWN_NOTE = `\n\nIf the SAP tools stop answering (connection, timeout or server errors on several calls in a row), do NOT continue from memory or general knowledge: answer with only the text ${SAP_DOWN_MARKER}.`;
export const respText = r => (typeof r === 'string' ? r : Array.isArray(r?.content) ? r.content.filter(b => b?.type === 'text').map(b => b.text).join('\n') : String(r ?? ''));
export const saidSapDown = r => respText(r).includes(SAP_DOWN_MARKER);

// Wait before each reconnection attempt (ms): 3 s, 8 s, 15 s, then 20 s.
export const reconnectDelay = i => [3000, 8000, 15000][i] ?? 20000;
export const sleep = ms => new Promise(r => setTimeout(r, ms));
