'use strict';
/* AI assistant client for the Akari: Nightlog sync server.
   Uses the AI token only — never the owner token.
   Tasks + calendar allowed. Journal is denied by the server by default.

   Usage (PowerShell):
     $env:NIGHTLOG_SERVER = "http://127.0.0.1:8787"
     $env:NIGHTLOG_AI_TOKEN = "<AI token from the server's first run>"
     node ai-client.js tasks list
     node ai-client.js tasks add "Japanese study" 2026-12-14 goals high
     node ai-client.js events list
     node ai-client.js events add "Japanese meetup" 2026-12-19 goals 15:00
     node ai-client.js journal list        (403 unless journal access is enabled)

   Usage (macOS/Linux):
     export NIGHTLOG_SERVER=http://127.0.0.1:8787
     export NIGHTLOG_AI_TOKEN=<AI token from the server's first run> */
// Older environment variable names still work as a fallback.
const base = (process.env.NIGHTLOG_SERVER || process.env.JCT_SERVER || 'http://127.0.0.1:8787').replace(/\/$/, '');
const token = process.env.NIGHTLOG_AI_TOKEN || process.env.JCT_CLAUDE_TOKEN;
if (!token) { console.error('Set NIGHTLOG_AI_TOKEN first (the AI token, never the owner token).'); process.exit(1); }

async function call(method, pathName, body) {
  const res = await fetch(base + pathName, {
    method,
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch (_) { json = { raw: text }; }
  if (!res.ok) { console.error('HTTP ' + res.status + ': ' + JSON.stringify(json)); process.exit(1); }
  console.log(JSON.stringify(json, null, 2));
}

const [kind, action, title, date, category, extra] = process.argv.slice(2);
const paths = { tasks: '/api/tasks', events: '/api/events', journal: '/api/journal' };
if (!paths[kind] || !['list', 'add'].includes(action)) {
  console.error('Usage: node ai-client.js <tasks|events|journal> <list|add> ["title" YYYY-MM-DD category extra]');
  process.exit(1);
}
if (action === 'list') {
  call('GET', paths[kind]);
} else {
  if (!title || !date) { console.error('add needs "title" and YYYY-MM-DD'); process.exit(1); }
  const body = { title, date, category: category || 'daily', notes: 'Added by AI assistant' };
  if (kind === 'tasks') body.priority = extra || 'normal';
  if (kind === 'events') body.time = extra || '';
  call('POST', paths[kind], body);
}
