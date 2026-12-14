'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer, isEncryptedEnvelope } = require('../server');

async function startServer(t, overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'akari-server-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const config = {
    port: 0,
    host: '127.0.0.1',
    ownerToken: 'owner-test-token',
    aiToken: 'ai-test-token',
    aiJournalAccess: false,
    encryptionEnabled: false,
    ...overrides,
  };
  if (config.encryptionEnabled) {
    config.encryptionKey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  }
  const created = createServer({
    dir,
    configFile: path.join(dir, 'config.json'),
    dataFile: path.join(dir, 'data.json'),
    config,
  });
  await new Promise((resolve) => created.server.listen(0, '127.0.0.1', resolve));
  const address = created.server.address();
  const base = 'http://127.0.0.1:' + address.port;
  t.after(() => new Promise((resolve) => created.server.close(resolve)));
  return { base, dir, created, config };
}

async function call(base, method, route, token, body, headers = {}) {
  const response = await fetch(base + route, {
    method,
    headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json;
  try { json = text ? JSON.parse(text) : {}; } catch (_) { json = { raw: text }; }
  return { response, json };
}

test('health and auth', async (t) => {
  const { base } = await startServer(t);
  let result = await call(base, 'GET', '/health');
  assert.equal(result.response.status, 200);
  assert.equal(result.json.ok, true);
  result = await call(base, 'GET', '/api/data');
  assert.equal(result.response.status, 401);
  result = await call(base, 'GET', '/api/data', 'wrong');
  assert.equal(result.response.status, 401);
});

test('owner and AI permissions and collection CRUD', async (t) => {
  const { base } = await startServer(t);
  let result = await call(base, 'GET', '/api/data', 'ai-test-token');
  assert.equal(result.response.status, 403);

  result = await call(base, 'POST', '/api/tasks', 'owner-test-token', {
    title: 'Fixture task',
    date: '2026-12-14',
    category: 'daily',
    scheduledAt: '2026-12-14T09:30:00',
  });
  assert.equal(result.response.status, 201);
  const id = result.json.item.id;

  result = await call(base, 'GET', '/api/tasks?category=daily', 'ai-test-token');
  assert.equal(result.response.status, 200);
  assert.equal(result.json.tasks[0].title, 'Fixture task');

  result = await call(base, 'PATCH', '/api/tasks/' + id, 'owner-test-token', { done: true });
  assert.equal(result.response.status, 200);
  assert.equal(result.json.item.done, true);

  result = await call(base, 'DELETE', '/api/tasks/' + id, 'owner-test-token');
  assert.equal(result.response.status, 200);
  result = await call(base, 'GET', '/api/tasks/' + id, 'owner-test-token');
  assert.equal(result.response.status, 404);
});

test('encrypted journal is migrated and AI receives no plaintext', async (t) => {
  const { base, dir, config } = await startServer(t, {
    encryptionEnabled: true,
    aiJournalAccess: true,
  });
  config._encryptionKey = Buffer.from('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef', 'hex');
  let result = await call(base, 'POST', '/api/journal', 'owner-test-token', {
    date: '2026-12-14',
    title: 'Private fixture',
    body: 'Secret fixture body',
  });
  assert.equal(result.response.status, 201);

  result = await call(base, 'GET', '/api/journal', 'owner-test-token');
  assert.equal(result.response.status, 200);
  assert.equal(result.json.journal[0].body, 'Secret fixture body');

  result = await call(base, 'GET', '/api/journal', 'ai-test-token');
  assert.equal(result.response.status, 200);
  assert.equal(result.json.encrypted, true);
  assert.equal(JSON.stringify(result.json.journal).includes('Secret fixture body'), false);
  assert.equal(isEncryptedEnvelope(result.json.journal[0]), true);

  const disk = JSON.parse(fs.readFileSync(path.join(dir, 'data.json'), 'utf8'));
  assert.equal(isEncryptedEnvelope(disk.data.journal[0]), true);
});

test('plaintext compatibility and journal migration', async (t) => {
  const { base } = await startServer(t);
  let result = await call(base, 'POST', '/api/journal', 'owner-test-token', {
    date: '2026-12-14',
    title: 'Plain fixture',
    body: 'Plain fixture body',
  });
  assert.equal(result.response.status, 201);
  result = await call(base, 'GET', '/api/journal', 'owner-test-token');
  assert.equal(result.response.status, 200);
  assert.equal(result.json.journal[0].body, 'Plain fixture body');
});

test('optimistic sync returns 409 and preserves server copy', async (t) => {
  const { base, dir } = await startServer(t);
  let result = await call(base, 'PUT', '/api/data', 'owner-test-token', {
    baseVersion: 0,
    data: { events: [], tasks: [], journal: [{ id: 'one', body: 'server one' }], settings: {} },
  });
  assert.equal(result.response.status, 200);
  const serverVersion = result.json.version;

  result = await call(base, 'PUT', '/api/data', 'owner-test-token', {
    baseVersion: serverVersion - 1,
    data: { events: [], tasks: [], journal: [{ id: 'two', body: 'submitted two' }], settings: {} },
  });
  assert.equal(result.response.status, 409);
  assert.equal(result.json.serverVersion, serverVersion);
  assert.equal(result.json.submittedBaseVersion, serverVersion - 1);
  assert.equal(typeof result.json.preservedCopy, 'string');
  assert.equal(fs.existsSync(path.join(dir, result.json.preservedCopy)), true);
});

test('recurrence and scheduling validation', async (t) => {
  const { base } = await startServer(t);
  let result = await call(base, 'POST', '/api/events', 'owner-test-token', {
    title: 'Recurring fixture',
    date: '2026-12-14',
    recurrence: { frequency: 'weekly', interval: 1 },
  });
  assert.equal(result.response.status, 201);

  result = await call(base, 'POST', '/api/events', 'owner-test-token', {
    title: 'Bad fixture',
    date: '2026-12-14',
    recurrence: { frequency: 'sometimes' },
  });
  assert.equal(result.response.status, 400);

  result = await call(base, 'POST', '/api/tasks', 'owner-test-token', {
    title: 'Scheduled fixture',
    date: '2026-12-14',
    dueDate: '2026-12-15',
    scheduledAt: '2026-12-14T09:30:00',
  });
  assert.equal(result.response.status, 201);

  result = await call(base, 'POST', '/api/tasks', 'owner-test-token', {
    title: 'Bad fixture',
    date: '2026-12-14',
    dueDate: 'Dec 15',
  });
  assert.equal(result.response.status, 400);
});

test('journal templates and search', async (t) => {
  const { base } = await startServer(t);
  let result = await call(base, 'POST', '/api/journal/templates', 'owner-test-token', {
    name: 'Morning pages',
    title: 'Morning',
    body: 'What am I noticing?',
  });
  assert.equal(result.response.status, 201);
  result = await call(base, 'GET', '/api/journal/templates?q=morning', 'owner-test-token');
  assert.equal(result.response.status, 200);
  assert.equal(result.json.templates.length, 1);

  await call(base, 'POST', '/api/journal', 'owner-test-token', {
    date: '2026-12-14',
    title: 'Search fixture',
    body: 'Unique searchable words',
  });
  result = await call(base, 'GET', '/api/journal?q=searchable', 'owner-test-token');
  assert.equal(result.response.status, 200);
  assert.equal(result.json.journal.length, 1);
});
