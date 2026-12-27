'use strict';
// The per-account login limiter must count by the identifier the handler checks, so nothing
// else in the request can buy a fresh counter. Drives the real routers; every attempt carries a
// wrong portal key / malformed login, so no password is ever compared.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');

const app = express();
app.use(express.json());
app.use('/auth', require('../routes/auth'));
app.use('/workshop', require('../routes/workshop'));
app.use('/design-team', require('../routes/designTeam'));
app.use((err, _req, res, _next) => res.status(500).json({ error: String(err) }));

let server; let base;
test.before(async () => {
  server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => new Promise((r) => server.close(r)));

const post = async (path, body) =>
  (await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).status;
const randomPhone = () => `077${String(crypto.randomInt(1e8)).padStart(8, '0')}`;

for (const [path, field] of [
  ['/auth/staff-portal-login', 'staff_id'],
  ['/workshop/portal-login', 'worker_id'],
  ['/design-team/portal/login', 'user_id'],
]) {
  test(`${path}: decoy identifiers and URL spelling do not reset the counter`, async () => {
    const id = crypto.randomUUID();
    const decoy = () => ({
      phone: randomPhone(), staff_id: crypto.randomUUID(), worker_id: crypto.randomUUID(), user_id: crypto.randomUUID(),
    });
    for (let i = 0; i < 10; i++) {
      const status = await post(path, { key: 'wrong', password: 'x', ...decoy(), [field]: id });
      assert.ok(status >= 400 && status !== 429, `attempt ${i + 1} answered ${status}`);
    }
    assert.equal(await post(path, { key: 'wrong', password: 'x', ...decoy(), [field]: id }), 429);
    assert.equal(await post(`${path.toUpperCase()}/`, { key: 'wrong', password: 'x', [field]: id }), 429);
    // Another account is not locked out by this one.
    assert.notEqual(await post(path, { key: 'wrong', password: 'x', [field]: crypto.randomUUID() }), 429);
  });
}

test('/auth/login counts by phone, whatever else is sent', async () => {
  const phone = randomPhone();
  for (let i = 0; i < 10; i++) assert.equal(await post('/auth/login', { phone, staff_id: crypto.randomUUID() }), 400);
  assert.equal(await post('/auth/login', { phone, user_id: crypto.randomUUID() }), 429);
});
