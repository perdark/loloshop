// The 2026-12-26 outage: one open staff screen kept the API from ever closing, PM2 gave up on
// it, and the shop stayed on «صيانة» for 22 minutes. See lib/gracefulShutdown.js.
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const path = require('node:path');
const { createShutdown, HARD_CAP_MS } = require('../lib/gracefulShutdown');

const BUS = require.resolve('../lib/eventBus');
function freshBus() {
  delete require.cache[BUS]; // closeAll() is one-way, so each test gets its own bus
  return require('../lib/eventBus');
}

async function start(handler) {
  const server = http.createServer(handler);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

function stop(server, bus, hardCapMs = 2000) {
  const t0 = Date.now();
  return new Promise((resolve) => {
    const shutdown = createShutdown(server, {
      closeStreams: bus.closeAll,
      hardCapMs,
      exit: (code) => resolve({ code, ms: Date.now() - t0 }),
    });
    shutdown('SIGINT');
    shutdown('SIGINT'); // a second signal must be harmless
  });
}

test('an open live screen does not hold the shutdown', async () => {
  const bus = freshBus();
  const { server, url } = await start((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write('retry: 3000\n\n');
    bus.addClient(res);
  });
  const screen = await fetch(url);
  const ended = screen.text();
  const { code, ms } = await stop(server, bus);
  assert.strictEqual(code, 0);
  assert.ok(ms < 1000, `took ${ms} ms`);
  await ended; // the stream ended cleanly, so EventSource will reconnect
});

test('a request already running still gets its answer', async () => {
  const bus = freshBus();
  let arrived;
  const inside = new Promise((r) => (arrived = r));
  const { server, url } = await start((req, res) => {
    arrived();
    setTimeout(() => res.end('saved'), 300);
  });
  const answer = fetch(url).then((r) => r.text());
  await inside;
  const { code } = await stop(server, bus);
  assert.strictEqual(await answer, 'saved');
  assert.strictEqual(code, 0);
});

test('a stuck request is cut at the cap', async () => {
  const bus = freshBus();
  let arrived;
  const inside = new Promise((r) => (arrived = r));
  const { server, url } = await start(() => arrived());
  fetch(url).catch(() => {});
  await inside;
  const { code } = await stop(server, bus, 200);
  assert.strictEqual(code, 1);
  server.closeAllConnections();
});

test('a stream opened during shutdown is ended at once', () => {
  const bus = freshBus();
  bus.closeAll();
  let ended = false;
  bus.addClient({ end: () => (ended = true) });
  assert.ok(ended);
});

test('PM2 waits longer than the hard cap', () => {
  const { apps } = require(path.join(__dirname, '..', '..', 'ecosystem.config.js'));
  const api = apps.find((a) => a.name === 'loloshop-api');
  assert.ok(api.kill_timeout > HARD_CAP_MS);
});
