'use strict';
// gzip for the API's JSON — WITHOUT a new dependency (the npm-audit deploy gate checks every
// package, and this needs nothing but Node's own zlib).
//
// ⚠️ WHY (owner 2026-12-14: «التطبيق بطيء يمه»). Until the 2026-08-16 move the box ran nginx
// with `gzip on` for application/json (see nginx.conf). The new box is fronted by RevoArt's
// Caddy, whose Caddyfile is not in this repo and compresses nothing unless it says `encode`.
// Express itself never compressed. Meanwhile the station consoles fetch the WHOLE line —
// the presser view was 8,676 rows on 2026-10-25, ~1 KB a row — and re-fetch it on every
// production event, every 60 s, and every time a worker comes back from an order page.
// JSON like that shrinks ~8-12x under gzip, which is the difference between a list that
// appears and one an iPad on workshop Wi-Fi waits seconds for, many times an hour.
//
// If the proxy turns out to compress already, nothing breaks: Caddy's `encode` passes an
// already-encoded response through untouched.
//
// Deliberately narrow:
//   · only `res.json` (never the SSE stream, static uploads or file downloads, which do not
//     go through res.json — an SSE stream must never sit in a compression buffer);
//   · only when the client says it accepts gzip, and only above MIN_BYTES;
//   · compression runs on libuv's thread pool (async zlib), never blocking the event loop;
//   · the body is still sent through res.send, so ETag + 304 keep working as before.

const zlib = require('zlib');

const MIN_BYTES = 1024;

function acceptsGzip(req) {
  const h = String(req.headers['accept-encoding'] || '');
  // «gzip;q=0» is an explicit refusal.
  return /(^|,)\s*gzip\s*(;\s*q=(?!0(\.0+)?\s*(,|$))[\d.]+)?\s*(,|$)/i.test(h);
}

function jsonGzip(req, res, next) {
  if (!acceptsGzip(req)) return next();
  const plainJson = res.json.bind(res);
  res.json = function gzipJson(body) {
    let str;
    try {
      str = JSON.stringify(body);
    } catch {
      return plainJson(body); // let Express raise exactly what it always raised
    }
    if (str === undefined || Buffer.byteLength(str) < MIN_BYTES || res.getHeader('Content-Encoding')) {
      return plainJson(body);
    }
    zlib.gzip(str, { level: 6 }, (err, buf) => {
      if (res.headersSent || res.writableEnded) return;
      if (err) {
        plainJson(body);
        return;
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Encoding', 'gzip');
      res.vary('Accept-Encoding');
      res.send(buf);
    });
    return res;
  };
  next();
}

module.exports = { jsonGzip, acceptsGzip, MIN_BYTES };
