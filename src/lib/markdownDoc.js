// HTML document of a markdown text (test plans, adjustment plans): header with the platform mark, meta table,
// headings, lists, numbered lists, bold lines and tables. Used by the case screens and the SAP panels.

export function buildMarkdownHtmlDoc({ eyebrow, title, caseTitle, date, accentRgb, metaRows, markdown }) {
  const e = s => String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  const accent = `rgb(${accentRgb.join(',')})`;
  const accentAlpha = `rgba(${accentRgb.join(',')},0.08)`;
  const lines = markdown.split('\n');
  let body = '';
  let inList = false, inTable = false;
  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    // Tables: | a | b | rows (the |---| separator row is skipped; the first row is the header).
    if (/^\|.*\|$/.test(line.trim())) {
      if (inList) { body += '</ul>'; inList = false; }
      if (/^\|[\s:|-]+\|$/.test(line.trim())) continue;
      const cells = line.trim().slice(1, -1).split('|').map(c => c.trim());
      if (!inTable) { body += '<table class="grid"><thead><tr>' + cells.map(c => `<th>${e(c)}</th>`).join('') + '</tr></thead><tbody>'; inTable = true; }
      else body += '<tr>' + cells.map(c => `<td>${e(c)}</td>`).join('') + '</tr>';
      continue;
    }
    if (inTable) { body += '</tbody></table>'; inTable = false; }
    if (line.startsWith('## ')) {
      if (inList) { body += '</ul>'; inList = false; }
      body += `<h2>${e(line.slice(3))}</h2>`;
    } else if (line.startsWith('### ')) {
      if (inList) { body += '</ul>'; inList = false; }
      body += `<h3>${e(line.slice(4))}</h3>`;
    } else if ((line.startsWith('- ') || line.startsWith('* '))) {
      if (!inList) { body += '<ul>'; inList = true; }
      body += `<li>${e(line.slice(2))}</li>`;
    } else if (/^\d+\. /.test(line)) {
      if (inList) { body += '</ul>'; inList = false; }
      body += `<li style="list-style:decimal;margin-left:20px">${e(line.replace(/^\d+\. /,''))}</li>`;
    } else if (line.startsWith('**') && line.endsWith('**') && line.length > 4) {
      if (inList) { body += '</ul>'; inList = false; }
      body += `<p><strong>${e(line.slice(2,-2))}</strong></p>`;
    } else if (line.trim()) {
      if (inList) { body += '</ul>'; inList = false; }
      body += `<p>${e(line).replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>')}</p>`;
    } else {
      if (inList) { body += '</ul>'; inList = false; }
      body += '<div style="height:8px"></div>';
    }
  }
  if (inList) body += '</ul>';
  if (inTable) body += '</tbody></table>';
  const metaHtml = (metaRows ?? []).map(([k,v]) => `<tr><td class="k">${e(k)}</td><td>${e(v)}</td></tr>`).join('');
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${e(title)}</title><style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:system-ui,-apple-system,sans-serif;font-size:13px;line-height:1.6;color:#1a1a2e;background:#fff;max-width:860px;margin:0 auto;padding:32px 24px}
header{background:#1A2A4A;color:#fff;padding:24px 28px 20px;border-radius:8px;margin-bottom:24px;display:flex;align-items:flex-start;justify-content:space-between;gap:1rem}
header .hdr-left{flex:1;min-width:0}
header .ey{font-size:10px;font-weight:600;letter-spacing:.1em;text-transform:uppercase;opacity:.75;margin-bottom:6px}
header h1{font-size:22px;font-weight:700;margin-bottom:4px}
header .ct{font-size:13px;opacity:.85;margin-bottom:4px}
header .dt{font-size:11px;opacity:.7}
.hdr-brand{display:flex;align-items:center;gap:0.5rem;flex-shrink:0}
.hdr-brand-text{line-height:1.25}
.hdr-brand-name{font-size:0.6rem;font-weight:700;color:rgba(255,255,255,0.8);white-space:nowrap}
.hdr-brand-name span{color:#7B9BFF}
.hdr-brand-tag{font-size:0.5rem;color:#93C5FD;letter-spacing:0.06em;white-space:nowrap}
table.meta{width:100%;border-collapse:collapse;margin-bottom:24px;font-size:12px}
table.meta td{padding:6px 10px;border-bottom:1px solid #e5e7eb}
table.meta td.k{font-weight:600;color:#6b7280;width:160px;background:#f9fafb}
h2{font-size:14px;font-weight:700;color:#fff;background:${accent};padding:6px 12px;border-radius:4px;margin:20px 0 8px}
h3{font-size:13px;font-weight:600;color:${accent};margin:14px 0 4px}
p{margin:4px 0 8px;color:#374151}
ul{padding-left:20px;margin:6px 0 10px}
li{margin:3px 0;color:#374151}
table.grid{width:100%;border-collapse:collapse;margin:6px 0 12px;font-size:11.5px}
table.grid th{background:#f1f5f9;text-align:left;padding:5px 7px;border:1px solid #e2e8f0;font-weight:600;color:#334155}
table.grid td{padding:5px 7px;border:1px solid #e2e8f0;vertical-align:top;color:#374151}
@media print{body{max-width:none;padding:0}}
</style></head><body>
<header><div class="hdr-left"><div class="ey">${e(eyebrow)}</div><h1>${e(title)}</h1><p class="ct">${e(caseTitle)}</p><p class="dt">${e(date)}</p></div><div class="hdr-brand"><svg width="36" height="36" viewBox="0 0 80 80" xmlns="http://www.w3.org/2000/svg"><defs><radialGradient id="og" cx="36%" cy="33%" r="78%"><stop offset="0%" stop-color="#4F6EF7"/><stop offset="100%" stop-color="#0D1F3C"/></radialGradient></defs><circle cx="40" cy="40" r="39" fill="none" stroke="#4F6EF7" stroke-opacity="0.18" stroke-width="1"/><circle cx="40" cy="40" r="28" fill="none" stroke="#4F6EF7" stroke-opacity="0.35" stroke-width="1"/><circle cx="40" cy="40" r="13" fill="url(#og)"/><text x="40" y="46" text-anchor="middle" font-family="Arial,sans-serif" font-weight="800" font-size="16" fill="#fff">A</text><circle cx="40" cy="1.5" r="3" fill="#4F6EF7"/><circle cx="13" cy="64" r="2.2" fill="#818cf8" opacity="0.8"/><circle cx="68" cy="18" r="2.5" fill="#6366f1"/></svg><div class="hdr-brand-text"><div class="hdr-brand-name"><span>Arena</span> Solutions Platform</div><div class="hdr-brand-tag">Consultant Case Management</div></div></div></header>
${metaHtml ? `<table class="meta">${metaHtml}</table>` : ''}
${body}
</body></html>`;
}
