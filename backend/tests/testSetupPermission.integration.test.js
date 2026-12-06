// Test setup permission: Employees manage the test catalog (tests, normal
// ranges, prices, categories, panels, packages) unless their testSetup tick
// is switched off. Admin always may; Doctor never; other admin-only routes
// stay closed to employees.
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-setup-permission';
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const User = require('../src/models/User');
const Activity = require('../src/models/Activity');
require('../src/models/Branch');
const { canManageTestSetup, requirePermission } = require('../src/middleware/permissionMiddleware');

let database, server, base;
const tokens = {};

async function call(path, { method = 'GET', body, auth } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (auth) headers.Authorization = `Bearer ${auth}`;
  const res = await fetch(`${base}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let json = null;
  try { json = await res.json(); } catch { /* no body */ }
  return { status: res.status, json };
}

before(async () => {
  database = await MongoMemoryServer.create();
  await mongoose.connect(database.getUri());
  const people = {
    admin: { role: 'Admin' },
    // Saved before the key existed: no testSetup entry at all.
    legacy: { role: 'Employee', permissions: {} },
    configured: { role: 'Employee', permissions: { billing: true, reports: true } },
    denied: { role: 'Employee', permissions: { billing: true, testSetup: false } },
    deniedOnly: { role: 'Employee', permissions: { testSetup: false } },
    doctor: { role: 'Doctor' }
  };
  for (const [key, extra] of Object.entries(people)) {
    const user = await User.create({ name: key, email: `${key}@example.test`, password: 'test-only', ...extra });
    tokens[key] = jwt.sign({ id: String(user._id) }, process.env.JWT_SECRET);
    tokens[`${key}Id`] = String(user._id);
  }
  const app = express();
  app.use(express.json());
  app.use('/api/tests', require('../src/routes/testRoutes'));
  app.use('/api/users', require('../src/routes/userRoutes'));
  app.use('/api/setup', require('../src/routes/setupRoutes'));
  app.use((error, req, res, next) => res.status(error.statusCode || 500).json({ success: false, message: error.message }));
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await mongoose.disconnect();
  await database?.stop();
});

// Runs the whole Test Setup round trip as one user and returns each status.
async function fullCatalogRoundTrip(who) {
  const auth = tokens[who];
  const tag = `${who}${Date.now()}`;
  const steps = {};
  const cat = await call('/api/tests/categories', { method: 'POST', auth, body: { name: `Cat ${tag}` } });
  steps.createCategory = cat.status;
  const catId = cat.json?.data?._id;
  steps.updateCategory = (await call(`/api/tests/categories/${catId}`, { method: 'PUT', auth, body: { description: 'edited' } })).status;

  const created = await call('/api/tests', { method: 'POST', auth, body: { name: `Test ${tag}`, code: `C${tag}`, category: catId, sampleType: 'Blood', price: 100 } });
  steps.createTest = created.status;
  const testId = created.json?.data?._id;
  steps.listTests = (await call('/api/tests', { auth })).status;
  steps.editTest = (await call(`/api/tests/${testId}`, { method: 'PUT', auth, body: { name: `Test ${tag} edited` } })).status;
  // Normal ranges screen saves through the same test update.
  steps.normalRange = (await call(`/api/tests/${testId}`, { method: 'PUT', auth, body: { normalLow: 10, normalHigh: 20, referenceRange: '10 - 20' } })).status;
  steps.rate = (await call(`/api/tests/${testId}/rate`, { method: 'PUT', auth, body: { price: 150 } })).status;
  steps.bulkRate = (await call('/api/tests/bulk-rate-update', { method: 'PUT', auth, body: { updates: [{ id: testId, price: 175 }] } })).status;

  const panel = await call('/api/tests/panels', { method: 'POST', auth, body: { name: `Panel ${tag}`, tests: [testId], price: 300 } });
  steps.createPanel = panel.status;
  steps.updatePanel = (await call(`/api/tests/panels/${panel.json?.data?._id}`, { method: 'PUT', auth, body: { price: 320 } })).status;
  steps.deletePanel = (await call(`/api/tests/panels/${panel.json?.data?._id}`, { method: 'DELETE', auth })).status;

  const pkg = await call('/api/tests/packages', { method: 'POST', auth, body: { name: `Package ${tag}`, includedTests: [testId], price: 500 } });
  steps.createPackage = pkg.status;
  steps.updatePackage = (await call(`/api/tests/packages/${pkg.json?.data?._id}`, { method: 'PUT', auth, body: { price: 550 } })).status;
  steps.deletePackage = (await call(`/api/tests/packages/${pkg.json?.data?._id}`, { method: 'DELETE', auth })).status;

  steps.deleteTest = (await call(`/api/tests/${testId}`, { method: 'DELETE', auth })).status;
  steps.deleteCategory = (await call(`/api/tests/categories/${catId}`, { method: 'DELETE', auth })).status;
  return steps;
}

for (const who of ['admin', 'legacy', 'configured']) {
  test(`${who} can list, create, edit, price and delete across test setup`, async () => {
    const steps = await fullCatalogRoundTrip(who);
    for (const [step, got] of Object.entries(steps)) {
      const ok = step.startsWith('create') ? 201 : 200;
      assert.equal(got, ok, `${who}: ${step} returned ${got}`);
    }
  });
}

test('employee with test setup switched off is refused every catalog write', async () => {
  // Seed a test as admin so edit/delete targets exist.
  const auth = tokens.admin;
  const cat = await call('/api/tests/categories', { method: 'POST', auth, body: { name: 'Seed cat' } });
  const catId = cat.json.data._id;
  const t = await call('/api/tests', { method: 'POST', auth, body: { name: 'Seed test', code: 'SEED1', category: catId, sampleType: 'Blood', price: 50 } });
  const testId = t.json.data._id;
  const panel = await call('/api/tests/panels', { method: 'POST', auth, body: { name: 'Seed panel', tests: [testId], price: 90 } });
  const pkg = await call('/api/tests/packages', { method: 'POST', auth, body: { name: 'Seed package', includedTests: [testId], price: 90 } });
  const writes = [
    ['POST', '/api/tests/categories', { name: 'x' }],
    ['PUT', `/api/tests/categories/${catId}`, { description: 'x' }],
    ['DELETE', `/api/tests/categories/${catId}`],
    ['POST', '/api/tests', { name: 'x', code: 'X1', category: catId, sampleType: 'Blood', price: 1 }],
    ['PUT', `/api/tests/${testId}`, { name: 'x' }],
    ['PUT', `/api/tests/${testId}`, { normalLow: 1, normalHigh: 2 }],
    ['PUT', `/api/tests/${testId}/rate`, { price: 1 }],
    ['PUT', '/api/tests/bulk-rate-update', { updates: [{ id: testId, price: 1 }] }],
    ['DELETE', `/api/tests/${testId}`],
    ['POST', '/api/tests/panels', { name: 'x', tests: [testId], price: 1 }],
    ['PUT', `/api/tests/panels/${panel.json.data._id}`, { price: 1 }],
    ['DELETE', `/api/tests/panels/${panel.json.data._id}`],
    ['POST', '/api/tests/packages', { name: 'x', includedTests: [testId], price: 1 }],
    ['PUT', `/api/tests/packages/${pkg.json.data._id}`, { price: 1 }],
    ['DELETE', `/api/tests/packages/${pkg.json.data._id}`]
  ];
  for (const who of ['denied', 'deniedOnly', 'doctor']) {
    for (const [method, path, body] of writes) {
      const { status } = await call(path, { method, auth: tokens[who], body });
      assert.equal(status, 403, `${who} ${method} ${path} returned ${status}`);
    }
  }
  // Nothing changed.
  const list = await call('/api/tests', { auth: tokens.admin });
  const seed = list.json.data.find((row) => String(row._id) === testId);
  assert.equal(seed.price, 50);
  assert.equal(seed.name, 'Seed test');
});

test('unrelated admin-only routes stay closed to employees with test setup', async () => {
  for (const who of ['legacy', 'configured']) {
    assert.equal((await call('/api/users', { auth: tokens[who] })).status, 403);
    assert.equal((await call('/api/users', { method: 'POST', auth: tokens[who], body: { name: 'x', email: 'x@x.test', password: 'xxxx', role: 'Admin' } })).status, 403);
    assert.equal((await call('/api/setup/lab-profile', { method: 'PUT', auth: tokens[who], body: { name: 'Hijack' } })).status, 403);
    // Interpretations keep their admin-only writes.
    assert.equal((await call('/api/tests/interpretations', { method: 'POST', auth: tokens[who], body: {} })).status, 403);
  }
});

test('catalog edits are logged against the user who made them', async () => {
  const id = tokens.legacyId;
  const actions = (await Activity.find({ user: id }).lean()).map((row) => row.action);
  for (const action of ['Create Category', 'Create Test', 'Update Test', 'Update Test Rate', 'Bulk Rate Revision', 'Create Panel', 'Update Panel', 'Delete Panel', 'Create Package', 'Update Package', 'Delete Package', 'Delete Test', 'Delete Category']) {
    assert.ok(actions.includes(action), `missing activity ${action}`);
  }
});

test('helper: default on for employees, explicit false off, other roles unchanged', () => {
  assert.equal(canManageTestSetup({ role: 'Admin', permissions: { testSetup: false } }), true);
  assert.equal(canManageTestSetup({ role: 'Employee' }), true);
  assert.equal(canManageTestSetup({ role: 'Employee', permissions: new Map([['billing', true]]) }), true);
  assert.equal(canManageTestSetup({ role: 'Employee', permissions: new Map([['testSetup', false]]) }), false);
  assert.equal(canManageTestSetup({ role: 'Doctor' }), false);
  assert.equal(canManageTestSetup({ role: 'Referrer' }), false);
  assert.equal(canManageTestSetup(null), false);
});

test('switching only test setup off keeps the legacy allow-all for other permissions', () => {
  let nextCalled = false;
  const res = { status() { return this; }, json() { return this; } };
  requirePermission('billing')({ user: { role: 'Employee', permissions: { testSetup: false } } }, res, () => { nextCalled = true; });
  assert.equal(nextCalled, true);
});
