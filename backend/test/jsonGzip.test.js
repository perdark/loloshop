'use strict';
// lib/jsonGzip.js — the API's JSON is gzipped again (owner 2026-12-14: «التطبيق بطيء»).
// No DB: a throwaway Express app on an ephemeral port, real HTTP, real zlib.

const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const zlib = require('node:zlib');
const express = require('express');
const { jsonGzip, MIN_BYTES } = require('../lib/jsonGzip');

function rawGet(port, path, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ res, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
  });
}

async function withApp(t) {
  const app = express();
  app.use('/api', jsonGzip);
  const big = { data: Array.from({ length: 400 }, (_, i) => ({ id: i, name: `طالب رقم ${i}`, status: 'embroidery' })) };
  app.get('/api/big', (req, res) => res.json(big));
  app.get('/api/small', (req, res) => res.json({ ok: true }));
  app.get('/api/err', (req, res) => res.status(403).json({ error: 'x'.repeat(MIN_BYTES * 2), code: 'ERR_FORBIDDEN' }));
  app.get('/api/sse', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.write('data: {}\n\n');
    res.end();
  });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  t.after(() => server.close());
  return { port: server.address().port, big };
}

test('a large JSON answer is gzipped and decodes to the same body', async (t) => {
  const { port, big } = await withApp(t);
  const { res, body } = await rawGet(port, '/api/big', { 'accept-encoding': 'gzip, br' });
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.headers['content-encoding'], 'gzip');
  assert.match(res.headers['content-type'], /application\/json/);
  assert.match(String(res.headers.vary), /Accept-Encoding/i);
  assert.ok(res.headers.etag, 'ETag still set');
  const plain = Buffer.byteLength(JSON.stringify(big));
  assert.ok(body.length < plain / 3, `gzip ${body.length} vs plain ${plain}`);
  assert.deepStrictEqual(JSON.parse(zlib.gunzipSync(body).toString('utf8')), big);
});

test('no Accept-Encoding: gzip → the exact old plain answer', async (t) => {
  const { port, big } = await withApp(t);
  const { res, body } = await rawGet(port, '/api/big', {});
  assert.strictEqual(res.headers['content-encoding'], undefined);
  assert.deepStrictEqual(JSON.parse(body.toString('utf8')), big);
});

test('small answers stay plain; status codes survive compression', async (t) => {
  const { port } = await withApp(t);
  const small = await rawGet(port, '/api/small', { 'accept-encoding': 'gzip' });
  assert.strictEqual(small.res.headers['content-encoding'], undefined);
  assert.deepStrictEqual(JSON.parse(small.body.toString()), { ok: true });
  const err = await rawGet(port, '/api/err', { 'accept-encoding': 'gzip' });
  assert.strictEqual(err.res.statusCode, 403);
  assert.strictEqual(err.res.headers['content-encoding'], 'gzip');
  assert.strictEqual(JSON.parse(zlib.gunzipSync(err.body).toString()).code, 'ERR_FORBIDDEN');
});

test('a 304 still comes back when the ETag matches', async (t) => {
  const { port } = await withApp(t);
  const first = await rawGet(port, '/api/big', { 'accept-encoding': 'gzip' });
  const second = await rawGet(port, '/api/big', { 'accept-encoding': 'gzip', 'if-none-match': first.res.headers.etag });
  assert.strictEqual(second.res.statusCode, 304);
});

test('the SSE stream (res.write) is never touched', async (t) => {
  const { port } = await withApp(t);
  const { res, body } = await rawGet(port, '/api/sse', { 'accept-encoding': 'gzip' });
  assert.strictEqual(res.headers['content-encoding'], undefined);
  assert.strictEqual(body.toString(), 'data: {}\n\n');
});
