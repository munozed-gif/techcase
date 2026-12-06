// AI session mode of the analysis runner (--ai=session or AI_MODE=session).
//
// The platform screen calls the AI through POST /api/claude (one JSON request, one JSON answer, no streaming).
// In this mode the runner intercepts those calls in the headless browser and does NOT send them to the platform's
// AI proxy (no Anthropic API credit is used). Each call is written to the AI queue folder, and the runner waits
// until the operator session that runs it (e.g. a Claude Code session) writes the answer:
//
//   <id>.req.json        the request as the screen sent it (system, messages, max_tokens, model, feature,
//                        mcp_servers WITH their tokens: the folder must stay private)
//   <id>.prompt.md       the same, readable: system prompt, message texts, attachments and live SAP servers
//   <id>-att-<n>.<ext>   attachments of the messages (PDF documents, images), decoded
//
//   <id>.res.md          answer: the text the model would return   → the screen receives it as the model's text
//   <id>.res.json        answer: a full Messages API response body  (when the text form is not enough)
//   <id>.err.txt         the call fails with this message (the screen shows it as an AI error)
//
// The screen keeps all its logic (prompts, parsing, saving the spec, hours, documents): only who answers changes.
// Every answered call is appended to <queue>/usage.jsonl (feature, case, project, sizes) so it can be recorded in
// ai_usage_events with model "claude-session" and cost 0.
import { writeFileSync, existsSync, readFileSync, mkdirSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';

const EXT = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'text/plain': 'txt' };

function blockText(b, id, dir, att) {
  if (typeof b === 'string') return b;
  if (!b || typeof b !== 'object') return '';
  if (b.type === 'text') return b.text ?? '';
  if ((b.type === 'document' || b.type === 'image') && b.source) {
    const n = att.length + 1;
    if (b.source.type === 'base64' && b.source.data) {
      const file = `${id}-att-${n}.${EXT[b.source.media_type] ?? 'bin'}`;
      writeFileSync(join(dir, file), Buffer.from(b.source.data, 'base64'));
      att.push(file);
      return `[${b.type} ${n}: ${b.title ?? b.source.media_type} → ${file}]`;
    }
    if (b.source.type === 'text' && b.source.data) {
      const file = `${id}-att-${n}.txt`;
      writeFileSync(join(dir, file), String(b.source.data));
      att.push(file);
      return `[${b.type} ${n} (text): ${b.title ?? ''} → ${file}]`;
    }
    if (b.source.type === 'url') return `[${b.type} ${n}: ${b.source.url}]`;
  }
  if (b.type === 'tool_result') return `[tool_result ${b.tool_use_id}]\n${(Array.isArray(b.content) ? b.content : [b.content]).map(c => blockText(c, id, dir, att)).join('\n')}`;
  if (b.type === 'tool_use') return `[tool_use ${b.name} ${JSON.stringify(b.input)}]`;
  return `[${b.type}]`;
}

function promptMarkdown(id, body, dir) {
  const att = [];
  const sys = Array.isArray(body.system) ? body.system.map(b => blockText(b, id, dir, att)).join('\n\n') : (body.system ?? '');
  const msgs = (body.messages ?? []).map((m, i) => {
    const content = Array.isArray(m.content) ? m.content.map(b => blockText(b, id, dir, att)).join('\n\n') : String(m.content ?? '');
    return `## Message ${i + 1} — ${m.role}\n\n${content}`;
  });
  const mcp = (body.mcp_servers ?? []).map(s => `- ${s.name ?? '?'}: ${s.url ?? '?'}${s.authorization_token ? ' (token in the .req.json)' : ''}`);
  return [
    `# AI request ${id}`,
    `feature: ${body.feature ?? 'other'} · model asked: ${body.model ?? '?'} · max_tokens: ${body.max_tokens ?? '?'} · case: ${body.case_id ?? '-'}`,
    mcp.length ? `\nLive SAP servers (MCP) the API would have used — run the read-only checks yourself:\n${mcp.join('\n')}` : '',
    att.length ? `\nAttachments: ${att.join(', ')}` : '',
    `\n## System\n\n${sys}`,
    ...msgs,
    `\n---\nAnswer with ${id}.res.md (the text only) or ${id}.res.json (a Messages API body); ${id}.err.txt makes the call fail.`,
  ].filter(Boolean).join('\n');
}

export async function enableSessionAi(page, { app, dir, log, pollMs = 2000 }) {
  mkdirSync(dir, { recursive: true });
  let seq = 0;
  await page.route(`${app}/api/claude`, async route => {
    const req = route.request();
    if (req.method() !== 'POST') return route.continue();
    let body = {};
    try { body = req.postDataJSON() ?? {}; } catch { body = {}; }
    const id = `${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}-${String(++seq).padStart(3, '0')}-${String(body.feature ?? 'other').replace(/[^a-z0-9_]+/gi, '_').slice(0, 40)}`;
    writeFileSync(join(dir, `${id}.req.json`), JSON.stringify(body, null, 2), { mode: 0o600 });
    writeFileSync(join(dir, `${id}.prompt.md`), promptMarkdown(id, body, dir));
    log(`AI request ${id} waiting (feature ${body.feature ?? 'other'}, max_tokens ${body.max_tokens ?? '?'}${body.mcp_servers?.length ? ', live SAP' : ''})`);
    const started = Date.now();
    for (;;) {
      const md = join(dir, `${id}.res.md`), js = join(dir, `${id}.res.json`), er = join(dir, `${id}.err.txt`);
      if (existsSync(er)) {
        const msg = readFileSync(er, 'utf8').trim() || 'AI session error';
        log(`AI request ${id} → error`);
        return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { type: 'session_error', message: msg } }) });
      }
      let out = null;
      if (existsSync(js)) { try { out = JSON.parse(readFileSync(js, 'utf8')); } catch { out = null; } }
      else if (existsSync(md)) {
        await new Promise(r => setTimeout(r, 500));   // the answer file may still be being written
        const text = readFileSync(md, 'utf8');
        out = { id: `msg_session_${id}`, type: 'message', role: 'assistant', model: 'claude-session',
          content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 0, output_tokens: 0 } };
      }
      if (out) {
        const outText = (out.content ?? []).filter(b => b.type === 'text').map(b => b.text).join('');
        appendFileSync(join(dir, 'usage.jsonl'), JSON.stringify({ id, at: new Date().toISOString(), feature: body.feature ?? 'other',
          case_id: body.case_id ?? null, project_id: body.project_id ?? null, user_id: body.user_id ?? null, mcp: !!body.mcp_servers?.length,
          request_chars: JSON.stringify(body.messages ?? []).length + String(body.system ?? '').length, answer_chars: outText.length,
          seconds: Math.round((Date.now() - started) / 1000) }) + '\n');
        log(`AI request ${id} → answered (${outText.length} chars)`);
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(out) });
      }
      await new Promise(r => setTimeout(r, pollMs));
    }
  });
}
