// Scenario matrix of a markdown specification ("| CP-01 | scenario | data | expected | refs |" rows).
// Shared by the process blueprint and the scenario test plan, which keeps these ids.
const clip = (s, n) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

// Rows of the "| TP-01 | scenario | data | expected | refs |" tables of a markdown specification.
export function parseScenarioRows(md) {
  const out = [], seen = new Set();
  for (const line of String(md ?? "").split("\n")) {
    const m = line.match(/^\s*\|\s*\**((?:TP|ESC|CP)-?\d+[a-z]?)\**\s*\|(.*)\|\s*$/i);
    if (!m) continue;
    const id = m[1].toUpperCase();
    if (seen.has(id)) continue;
    seen.add(id);
    const cells = m[2].split("|").map(c => c.trim());
    out.push({ id, title: clip(cells[0], 200), data: clip(cells[1], 300), expected: clip(cells[2], 300), refs: clip(cells[3], 200) });
  }
  return out;
}
