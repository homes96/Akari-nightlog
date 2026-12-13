'use strict';
/* Akari: Nightlog — self-hosted sync server.
   Node only, zero dependencies. Run: node server.js
   First run creates config.json with two random tokens (owner + AI assistant)
   and prints them ONCE in this terminal. Keep config.json private.

   The owner token is for the Nightlog app's Sync settings.
   The AI token is optional: give it only to an AI assistant you trust.
   It can list/add tasks and calendar events. Journal access for the AI
   is OFF by default (aiJournalAccess in config.json). */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DIR = __dirname;
const CONFIG_FILE = path.join(DIR, 'config.json');
const DATA_FILE = path.join(DIR, 'data.json');

function loadConfig() {
  if (!fs.existsSync(CONFIG_FILE)) {
    const cfg = {
      port: 8787,
      host: '127.0.0.1',
      ownerToken: crypto.randomBytes(24).toString('hex'),
      aiToken: crypto.randomBytes(24).toString('hex'),
      aiJournalAccess: false,
    };
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2), { mode: 0o600 });
    console.log('Created config.json with fresh tokens. Save these somewhere private:');
    console.log('  Owner token (for the Nightlog app Sync settings): ' + cfg.ownerToken);
    console.log('  AI token (give only this one to your AI assistant): ' + cfg.aiToken);
    console.log('Journal access for the AI assistant is OFF. Flip aiJournalAccess in config.json to change that.');
    return cfg;
  }
  const cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  // Backward compatibility with older config key names.
  if (!cfg.aiToken && cfg.claudeToken) cfg.aiToken = cfg.claudeToken;
  if (cfg.aiJournalAccess === undefined && cfg.claudeJournalAccess !== undefined) {
    cfg.aiJournalAccess = cfg.claudeJournalAccess;
  }
  if (cfg.port === undefined) cfg.port = 8787;
  if (!cfg.host) cfg.host = '127.0.0.1';
  return cfg;
}
const config = loadConfig();

function loadStore() {
  try {
    const s = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    if (s && s.data) return s;
  } catch (_) {}
  return { version: 0, updatedAt: null, data: { events: [], tasks: [], journal: [], settings: {} } };
}
let store = loadStore();

function saveStore() {
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2));
  fs.renameSync(tmp, DATA_FILE);
}
function cleanData(d) {
  return {
    events: Array.isArray(d && d.events) ? d.events : [],
    tasks: Array.isArray(d && d.tasks) ? d.tasks : [],
    journal: Array.isArray(d && d.journal) ? d.journal : [],
    settings: d && d.settings && typeof d.settings === 'object' && !Array.isArray(d.settings) ? d.settings : {},
  };
}
function tokenEq(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}
function role(req) {
  const m = /^Bearer\s+(.+)$/.exec(req.headers.authorization || '');
  if (!m) return null;
  if (tokenEq(m[1], config.ownerToken)) return 'owner';
  if (config.aiToken && tokenEq(m[1], config.aiToken)) return 'ai';
  return null;
}
function send(res, code, obj) {
  res.writeHead(code, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
  });
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 10 * 1024 * 1024) reject(new Error('too big')); });
    req.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}
const uid = () => Date.now().toString(36) + crypto.randomBytes(4).toString('hex');

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  if (req.method === 'OPTIONS') return send(res, 204, {});
  if (p === '/health') return send(res, 200, { ok: true, version: store.version });

  const who = role(req);
  if (!who) return send(res, 401, { error: 'unauthorized: missing or wrong token' });

  try {
    // Full data: owner only. The AI assistant never gets the whole blob
    // (it contains the journal).
    if (p === '/api/data' && req.method === 'GET') {
      if (who !== 'owner') return send(res, 403, { error: 'forbidden: full data is owner-only' });
      return send(res, 200, store);
    }
    if (p === '/api/data' && req.method === 'PUT') {
      if (who !== 'owner') return send(res, 403, { error: 'forbidden: full data is owner-only' });
      const body = await readBody(req);
      const conflict = typeof body.baseVersion === 'number' && body.baseVersion !== store.version && store.version > 0;
      if (conflict) {
        // Last write wins, but the overwritten server copy is kept, never lost.
        const name = 'conflict-' + new Date().toISOString().replace(/[:.]/g, '-') + '-v' + store.version + '.json';
        fs.writeFileSync(path.join(DIR, name), JSON.stringify(store, null, 2));
        console.log('Sync conflict: kept overwritten copy as ' + name);
      }
      store = { version: store.version + 1, updatedAt: new Date().toISOString(), data: cleanData(body.data) };
      saveStore();
      return send(res, 200, { ok: true, version: store.version, updatedAt: store.updatedAt, conflict });
    }

    // Scoped collections. Tasks + calendar: owner and AI assistant. Journal:
    // owner, plus the AI assistant only if aiJournalAccess is enabled.
    const collections = { '/api/tasks': 'tasks', '/api/events': 'events', '/api/journal': 'journal' };
    const key = collections[p];
    if (key && (req.method === 'GET' || req.method === 'POST')) {
      if (key === 'journal' && who === 'ai' && !config.aiJournalAccess) {
        return send(res, 403, { error: 'forbidden: journal access for the AI assistant is off (aiJournalAccess in server config.json)' });
      }
      if (req.method === 'GET') return send(res, 200, { version: store.version, [key]: store.data[key] || [] });
      const body = await readBody(req);
      if (!body.title && key !== 'journal') return send(res, 400, { error: 'title required' });
      if (key !== 'journal' && !/^\d{4}-\d{2}-\d{2}$/.test(body.date || '')) {
        return send(res, 400, { error: 'date required as YYYY-MM-DD' });
      }
      const item = { id: uid(), done: false, category: 'daily', notes: '', ...body, id: uid() };
      if (!Array.isArray(store.data[key])) store.data[key] = [];
      store.data[key].push(item);
      store.version += 1;
      store.updatedAt = new Date().toISOString();
      saveStore();
      return send(res, 201, { ok: true, version: store.version, item });
    }
    return send(res, 404, { error: 'not found' });
  } catch (e) {
    return send(res, 400, { error: String(e.message || e) });
  }
});

server.listen(config.port, config.host, () => {
  console.log('Sync server listening on http://' + config.host + ':' + config.port);
  console.log('AI journal access: ' + (config.aiJournalAccess ? 'ON' : 'OFF'));
});
