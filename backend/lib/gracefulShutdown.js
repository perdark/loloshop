'use strict';
// Stop the HTTP server FAST and with exit code 0.
//
// ⚠️ WHY THIS IS NOT JUST server.close() (outage 2026-12-26, 18:30–18:52 Baghdad). server.close()
// waits for every open connection, and each staff/admin/TV screen holds an SSE stream that never
// ends by itself. So with ONE screen open the close never finished: measured 10,014 ms, then the
// hard cap. PM2 waits only 1.6 s by default, so every restart ended in SIGKILL, and on that day
// PM2 logged «could not be stopped», left the API `errored`, and never started it again.
// The shop sat on the «صيانة» page until someone restarted it by hand.
//
// Now: end the streams first (EventSource reconnects by itself), let in-flight requests finish,
// and drop each keep-alive socket as it goes idle. HARD_CAP_MS must stay BELOW `kill_timeout`
// in ecosystem.config.js, so the process always leaves before PM2 has to kill it.
const HARD_CAP_MS = 5_000;

function createShutdown(server, { closeStreams, exit = process.exit, hardCapMs = HARD_CAP_MS }) {
  let started = false;
  return function shutdown(signal) {
    if (started) return; // PM2 can signal twice
    started = true;
    console.log(`${signal} received — closing server…`);
    const sweep = setInterval(() => server.closeIdleConnections(), 100);
    sweep.unref();
    server.close(() => {
      clearInterval(sweep);
      console.log('Server closed.');
      exit(0);
    });
    closeStreams();
    server.closeIdleConnections();
    // A request still running at the cap (an AI call can take minutes) is cut here.
    setTimeout(() => {
      console.error(`Shutdown cap (${hardCapMs} ms) reached — exiting with requests still open.`);
      exit(1);
    }, hardCapMs).unref();
  };
}

module.exports = { createShutdown, HARD_CAP_MS };
