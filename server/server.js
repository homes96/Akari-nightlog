'use strict';
/* Akari: Nightlog — self-hosted sync server.
   Node only, zero dependencies. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DIR = __dirname;
const CONFIG_FILE = path.join(DIR, 'config.json');
const DATA_FILE = path.join(DIR, 'data.json');
const uid = () => Date.now().toString(36) + crypto.randomBytes(4).toString('hex');

function loadConfig(options = {}) {
  const dir = options.dir || DIR;
  const configFile = options.configFile || path.join(dir, 'config.json');
  let cfg;
  if (!fs.existsSync(configFile)) {
    cfg = {
      port: 8787,
      host: '127.0.0.1',
      ownerToken: crypto.randomBytes(24).toString('hex'),
      aiToken: crypto.randomBytes(24).toString('hex'),
      aiJournalAccess: false,
      encryptionEnabled: false,
    };
    fs.writeFileSync(configFile, JSON.stringify(cfg, null, 2), { mode: 0o600 });
  } else {
    cfg = JSON.parse(fs.readFileSync(configFile, 'utf8'));
  }
  if (cfg.port === undefined) cfg.port = 8787;
  if (!cfg.host) cfg.host = '127.0.0.1';
  if (process.env.NIGHTLOG_ENCRYPTION_ENABLED !== undefined) {
    cfg.encryptionEnabled = /^(1|true|yes)$/i.test(process.env.NIGHTLOG_ENCRYPTION_ENABLED);
  }
  if (process.env.NIGHTLOG_PORT !== undefined) cfg.port = Number(process.env.NIGHTLOG_PORT);
  if (process.env.NIGHTLOG_HOST !== undefined) cfg.host = process.env.NIGHTLOG_HOST;
  if (process.env.NIGHTLOG_OWNER_TOKEN) cfg.ownerToken = process.env.NIGHTLOG_OWNER_TOKEN;
  if (process.env.NIGHTLOG_AI_TOKEN) cfg.aiToken = process.env.NIGHTLOG_AI_TOKEN;
  if (process.env.NIGHTLOG_AI_JOURNAL_ACCESS !== undefined) {
    cfg.aiJournalAccess = /^(1|true|yes)$/i.test(process.env.NIGHTLOG_AI_JOURNAL_ACCESS);
  }
  if (process.env.NIGHTLOG_ENCRYPTION_KEY) cfg.encryptionKey = process.env.NIGHTLOG_ENCRYPTION_KEY;
  if (cfg.encryptionEnabled && !cfg.encryptionKey) {
    cfg.encryptionKey = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(configFile, JSON.stringify(cfg, null, 2), { mode: 0o600 });
  }
  if (cfg.encryptionEnabled) {
    cfg._encryptionKey = /^[0-9a-fA-F]{64}$/.test(cfg.encryptionKey)
      ? Buffer.from(cfg.encryptionKey, 'hex')
      : crypto.createHash('sha256').update(String(cfg.encryptionKey)).digest();
  }
  return cfg;
}

function isEncryptedEnvelope(value) {
  return value && typeof value === 'object' && value.v === 1 &&
    value.alg === 'aes-256-gcm' && typeof value.iv === 'string' &&
    typeof value.tag === 'string' && typeof value.ciphertext === 'string';
}

function encryptJson(value, key) {
  if (!key) throw new Error('journal encryption key is not configured');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = JSON.stringify(value);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return {
    v: 1,
    alg: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    ciphertext: encrypted.toString('base64'),
  };
}

function decryptJson(value, key) {
  if (!isEncryptedEnvelope(value)) return value;
  if (!key) throw new Error('encrypted journal data requires NIGHTLOG_ENCRYPTION_KEY');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(value.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(value.tag, 'base64'));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(value.ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf8');
  return JSON.parse(plaintext);
}

function cleanData(d) {
  return {
    events: Array.isArray(d && d.events) ? d.events : [],
    tasks: Array.isArray(d && d.tasks) ? d.tasks : [],
    journal: Array.isArray(d && d.journal) ? d.journal : [],
    templates: Array.isArray(d && d.templates) ? d.templates : [],
    settings: d && d.settings && typeof d.settings === 'object' && !Array.isArray(d.settings) ? d.settings : {},
  };
}

function tokenEq(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

function dateTimePattern(value) {
  return typeof value === 'string' && (!value || /^\d{4}-\d{2}-\d{2}$/.test(value));
}

function validateRecurrence(recurrence) {
  if (recurrence === undefined || recurrence === null || recurrence === '') return true;
  if (typeof recurrence === 'string') return ['daily', 'weekly', 'monthly', 'yearly'].includes(recurrence);
  if (typeof recurrence !== 'object' || Array.isArray(recurrence)) return false;
  if (!recurrence.frequency) return false;
  if (!['daily', 'weekly', 'monthly', 'yearly'].includes(recurrence.frequency)) return false;
  if (recurrence.interval !== undefined && (!Number.isInteger(recurrence.interval) || recurrence.interval < 1)) return false;
  if (recurrence.until !== undefined && !dateTimePattern(recurrence.until)) return false;
  return true;
}

function validateScheduling(body) {
  if (body.dueDate !== undefined && !dateTimePattern(body.dueDate)) return false;
  if (body.scheduledAt !== undefined) {
    if (typeof body.scheduledAt !== 'string') return false;
    if (!/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(body.scheduledAt)) return false;
  }
  if (body.schedule !== undefined) {
    if (body.schedule !== null && (typeof body.schedule !== 'object' || Array.isArray(body.schedule))) return false;
  }
  return true;
}

function parseIfMatch(req) {
  const value = req.headers['if-match'];
  if (!value) return undefined;
  const match = /^"?([0-9]+)"?$/.exec(String(value).trim().replace(/^W\//, ''));
  return match ? Number(match[1]) : undefined;
}

function createServer(options = {}) {
  const dir = options.dir || DIR;
  const configFile = options.configFile || path.join(dir, 'config.json');
  const dataFile = options.dataFile || path.join(dir, 'data.json');
  const logger = options.logger || console;
  const config = options.config ? Object.assign({}, options.config) : loadConfig({ dir, configFile });
  if (config.port === undefined) config.port = 8787;
  if (!config.host) config.host = '127.0.0.1';
  if (config.encryptionEnabled && !config._encryptionKey) {
    const key = process.env.NIGHTLOG_ENCRYPTION_KEY || config.encryptionKey;
    if (key) {
      config._encryptionKey = /^[0-9a-fA-F]{64}$/.test(key)
        ? Buffer.from(key, 'hex')
        : crypto.createHash('sha256').update(String(key)).digest();
    }
  }

  function serializedStore(current) {
    const copy = JSON.parse(JSON.stringify(current));
    if (config.encryptionEnabled && config._encryptionKey) {
      copy.data.journal = (copy.data.journal || []).map((entry) =>
        isEncryptedEnvelope(entry) ? entry : encryptJson(entry, config._encryptionKey));
    }
    return copy;
  }

  function loadStore() {
    try {
      const s = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
      if (s && s.data) {
        s.data = cleanData(s.data);
        s.data.journal = s.data.journal.map((entry) => decryptJson(entry, config._encryptionKey));
        return s;
      }
    } catch (error) {
      if (error.code !== 'ENOENT') {
        logger.error && logger.error('Failed to load data.json: ' + error.message);
      }
    }
    return { version: 0, updatedAt: null, data: cleanData({}) };
  }
  let store = loadStore();

  function saveStore() {
    fs.mkdirSync(path.dirname(dataFile), { recursive: true });
    const tmp = dataFile + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(serializedStore(store), null, 2), { mode: 0o600 });
    fs.renameSync(tmp, dataFile);
  }
  if (config.encryptionEnabled) saveStore();

  function role(req) {
    const m = /^Bearer\s+(.+)$/.exec(req.headers.authorization || '');
    if (!m) return null;
    if (tokenEq(m[1], config.ownerToken)) return 'owner';
    if (config.aiToken && tokenEq(m[1], config.aiToken)) return 'ai';
    return null;
  }

  function send(res, code, obj, extraHeaders = {}) {
    res.writeHead(code, Object.assign({
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, If-Match',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    }, extraHeaders));
    res.end(JSON.stringify(obj));
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      let raw = '';
      req.on('data', (chunk) => {
        raw += chunk;
        if (raw.length > 10 * 1024 * 1024) reject(new Error('request body too large'));
      });
      req.on('end', () => {
        try { resolve(raw ? JSON.parse(raw) : {}); } catch (_) { reject(new Error('invalid JSON')); }
      });
      req.on('error', reject);
    });
  }

  function validateCollectionItem(key, body) {
    if (!body.title && key !== 'journal') return 'title required';
    if (key === 'tasks' || key === 'events') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(body.date || '')) return 'date required as YYYY-MM-DD';
    }
    if (key === 'events' && !validateRecurrence(body.recurrence)) {
      return 'invalid recurrence';
    }
    if (key === 'tasks' && !validateScheduling(body)) return 'invalid scheduling fields';
    return null;
  }

  function matchesCollectionFilter(key, item, url) {
    const category = url.searchParams.get('category');
    const date = url.searchParams.get('date');
    const done = url.searchParams.get('done');
    if (category && item.category !== category) return false;
    if (date && item.date !== date) return false;
    if (done !== null && String(Boolean(item.done)) !== done && String(item.done) !== done) return false;
    if (key === 'tasks') {
      const scheduled = url.searchParams.get('scheduled');
      const due = url.searchParams.get('due');
      if (scheduled && item.scheduledAt !== scheduled) return false;
      if (due && item.dueDate !== due) return false;
    }
    if (key === 'events') {
      const recurrence = url.searchParams.get('recurrence');
      if (recurrence && (typeof item.recurrence === 'string'
        ? item.recurrence !== recurrence
        : item.recurrence && item.recurrence.frequency !== recurrence)) return false;
    }
    if (key === 'journal') {
      const query = url.searchParams.get('q') || url.searchParams.get('query');
      if (query) {
        const haystack = JSON.stringify(item).toLowerCase();
        if (!haystack.includes(query.toLowerCase())) return false;
      }
    }
    return true;
  }

  function preserveConflictCopy() {
    const name = 'conflict-' + new Date().toISOString().replace(/[:.]/g, '-') + '-v' + store.version + '.json';
    fs.writeFileSync(path.join(dir, name), JSON.stringify(serializedStore(store), null, 2), { mode: 0o600 });
    logger.log && logger.log('Sync conflict: kept overwritten copy as ' + name);
    return name;
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    if (req.method === 'OPTIONS') return send(res, 204, {});
    if (p === '/health') return send(res, 200, {
      ok: true,
      version: store.version,
      encryptionEnabled: Boolean(config.encryptionEnabled),
    });

    const who = role(req);
    if (!who) return send(res, 401, { error: 'unauthorized: missing or wrong token' });

    try {
      if (p === '/api/data' && req.method === 'GET') {
        if (who !== 'owner') return send(res, 403, { error: 'forbidden: full data is owner-only' });
        return send(res, 200, store, { ETag: '"' + store.version + '"' });
      }
      if (p === '/api/data' && req.method === 'PUT') {
        if (who !== 'owner') return send(res, 403, { error: 'forbidden: full data is owner-only' });
        const body = await readBody(req);
        const submittedBaseVersion = typeof body.baseVersion === 'number'
          ? body.baseVersion
          : parseIfMatch(req);
        const conflict = submittedBaseVersion !== undefined &&
          submittedBaseVersion !== store.version && store.version > 0;
        if (conflict) {
          const preservedCopy = preserveConflictCopy();
          return send(res, 409, {
            error: 'conflict',
            serverVersion: store.version,
            submittedBaseVersion,
            baseVersion: store.version,
            preservedCopy,
          }, { ETag: '"' + store.version + '"' });
        }
        const nextData = cleanData(body.data);
        if (config.encryptionEnabled && config._encryptionKey) {
          nextData.journal = nextData.journal.map((entry) =>
            isEncryptedEnvelope(entry) ? decryptJson(entry, config._encryptionKey) : entry);
        }
        store = { version: store.version + 1, updatedAt: new Date().toISOString(), data: nextData };
        saveStore();
        return send(res, 200, {
          ok: true,
          version: store.version,
          updatedAt: store.updatedAt,
          conflict: false,
        }, { ETag: '"' + store.version + '"' });
      }

      if (p === '/api/journal/templates' && who === 'owner') {
        if (req.method === 'GET') {
          const query = url.searchParams.get('q') || url.searchParams.get('query');
          const templates = (store.data.templates || []).filter((item) =>
            !query || JSON.stringify(item).toLowerCase().includes(query.toLowerCase()));
          return send(res, 200, { version: store.version, templates });
        }
        if (req.method === 'POST') {
          const body = await readBody(req);
          if (!body.name && !body.title) return send(res, 400, { error: 'template name required' });
          const template = { id: uid(), createdAt: new Date().toISOString(), ...body };
          if (!Array.isArray(store.data.templates)) store.data.templates = [];
          store.data.templates.push(template);
          store.version += 1;
          store.updatedAt = new Date().toISOString();
          saveStore();
          return send(res, 201, { ok: true, version: store.version, template });
        }
      }

      const collections = { '/api/tasks': 'tasks', '/api/events': 'events', '/api/journal': 'journal' };
      const key = collections[p];
      if (key) {
        if (key === 'journal' && who === 'ai') {
          if (!config.aiJournalAccess) {
            return send(res, 403, { error: 'forbidden: journal access for the AI assistant is off' });
          }
          if (!config.encryptionEnabled || !config._encryptionKey) {
            return send(res, 403, { error: 'forbidden: AI journal access requires journal encryption' });
          }
        }
        if (req.method === 'GET') {
          const all = store.data[key] || [];
          if (key === 'journal' && who === 'ai') {
            const encrypted = all.map((entry) =>
              isEncryptedEnvelope(entry) ? entry : encryptJson(entry, config._encryptionKey));
            const filtered = encrypted.filter((entry) => {
              const query = url.searchParams.get('q') || url.searchParams.get('query');
              return !query || JSON.stringify(entry).toLowerCase().includes(query.toLowerCase());
            });
            return send(res, 200, { version: store.version, journal: filtered, encrypted: true });
          }
          const filtered = all.filter((item) => matchesCollectionFilter(key, item, url));
          return send(res, 200, { version: store.version, [key]: filtered });
        }
        if (req.method === 'POST') {
          const body = await readBody(req);
          const validationError = validateCollectionItem(key, body);
          if (validationError) return send(res, 400, { error: validationError });
          const item = { id: uid(), done: false, category: 'daily', notes: '', ...body, id: uid() };
          if (!Array.isArray(store.data[key])) store.data[key] = [];
          store.data[key].push(item);
          store.version += 1;
          store.updatedAt = new Date().toISOString();
          saveStore();
          return send(res, 201, { ok: true, version: store.version, item });
        }
      }

      const itemMatch = p.match(/^\/api\/(tasks|events|journal)\/([^/]+)$/);
      if (itemMatch) {
        const key = itemMatch[1];
        const id = decodeURIComponent(itemMatch[2]);
        if (key === 'journal' && who === 'ai') {
          return send(res, 403, { error: 'forbidden: AI journal access is collection-only and encrypted' });
        }
        if (!Array.isArray(store.data[key])) store.data[key] = [];
        const index = store.data[key].findIndex((item) => item.id === id);
        if (req.method === 'GET') {
          if (index < 0) return send(res, 404, { error: 'not found' });
          return send(res, 200, { version: store.version, item: store.data[key][index] });
        }
        if (req.method === 'PUT' || req.method === 'PATCH') {
          if (index < 0) return send(res, 404, { error: 'not found' });
          const body = await readBody(req);
          const item = req.method === 'PUT'
            ? { id, done: false, category: 'daily', notes: '', ...body, id }
            : { ...store.data[key][index], ...body, id };
          const validationError = validateCollectionItem(key, item);
          if (validationError) return send(res, 400, { error: validationError });
          store.data[key][index] = item;
          store.version += 1;
          store.updatedAt = new Date().toISOString();
          saveStore();
          return send(res, 200, { ok: true, version: store.version, item });
        }
        if (req.method === 'DELETE') {
          if (index < 0) return send(res, 404, { error: 'not found' });
          const deleted = store.data[key].splice(index, 1)[0];
          store.version += 1;
          store.updatedAt = new Date().toISOString();
          saveStore();
          return send(res, 200, { ok: true, version: store.version, deleted });
        }
      }
      return send(res, 404, { error: 'not found' });
    } catch (error) {
      return send(res, 400, { error: String(error.message || error) });
    }
  });

  return { server, store: () => store, config, saveStore, dataFile, dir };
}

module.exports = { createServer, loadConfig, encryptJson, decryptJson, isEncryptedEnvelope };

if (require.main === module) {
  const configFile = CONFIG_FILE;
  const config = loadConfig({ dir: DIR, configFile });
  const created = createServer({ dir: DIR, configFile, dataFile: DATA_FILE, config });
  created.server.listen(config.port, config.host, () => {
    console.log('Created config.json and first-run tokens are generated on first run.');
    console.log('Sync server listening on http://' + config.host + ':' + config.port);
    console.log('AI journal access: ' + (config.aiJournalAccess ? 'ON' : 'OFF'));
    console.log('Journal encryption: ' + (config.encryptionEnabled ? 'ON' : 'OFF'));
  });
}
