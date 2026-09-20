#!/usr/bin/env node
'use strict';

/**
 * GodsZealot.com — a static host for a single document.
 *
 * The contract is served at "/" and nowhere else: one canonical URL, so the
 * thing people are told to save always has the same address. No dependencies.
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const DOC = path.join(__dirname, process.env.DOC || 'index.html');

// Optional, for production. Unset in development so localhost just works.
const CANONICAL_HOST = process.env.CANONICAL_HOST || '';   // e.g. godszealot.com
const FORCE_HTTPS = process.env.FORCE_HTTPS === '1';
const ORIGIN = CANONICAL_HOST ? `https://${CANONICAL_HOST}` : '';
const QUIET = process.env.QUIET === '1';

// ---------------------------------------------------------------- document --

/** Everything the server needs to answer a request, computed once per load. */
let doc = null;

function buildVariants(body, type) {
  const raw = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
  return {
    type,
    etag: '"' + crypto.createHash('sha256').update(raw).digest('base64url').slice(0, 27) + '"',
    identity: raw,
    gzip: zlib.gzipSync(raw, { level: 9 }),
    br: zlib.brotliCompressSync(raw, {
      params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
        [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length,
      },
    }),
  };
}

/**
 * Content-Security-Policy pinned to this exact page: the inline <style> and
 * <script> are allowed by hash, so an injected one would be refused. Recomputed
 * on every reload, which means editing index.html can never silently break it.
 */
function policyFor(html) {
  const sha = (s) => "'sha256-" + crypto.createHash('sha256').update(s, 'utf8').digest('base64') + "'";
  const hashes = (tag) =>
    [...html.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'g'))]
      .map((m) => sha(m[1]));

  return [
    "default-src 'none'",
    `style-src ${hashes('style').join(' ')} https://fonts.googleapis.com`,
    "font-src https://fonts.gstatic.com",
    `script-src ${hashes('script').join(' ')}`,
    "img-src 'self' data:",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'self'",
  ].join('; ');
}

function load() {
  const html = fs.readFileSync(DOC, 'utf8');
  const stat = fs.statSync(DOC);
  const lastmod = stat.mtime.toISOString().slice(0, 10);

  // The page carries its icon as a data URI; decode that one rather than keep
  // a second copy on disk, so the star can never drift from the <link>.
  const iconHref = html.match(/<link rel="icon" href="data:image\/svg\+xml,([^"]*)"/);

  doc = {
    page: buildVariants(html, 'text/html; charset=utf-8'),
    csp: policyFor(html),
    icon: iconHref ? buildVariants(decodeURIComponent(iconHref[1]), 'image/svg+xml; charset=utf-8') : null,
    robots: buildVariants(
      `User-agent: *\nAllow: /\n` + (ORIGIN ? `\nSitemap: ${ORIGIN}/sitemap.xml\n` : ''),
      'text/plain; charset=utf-8'
    ),
    sitemap: buildVariants(
      `<?xml version="1.0" encoding="UTF-8"?>\n` +
        `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
        `  <url>\n    <loc>${ORIGIN || 'https://godszealot.com'}/</loc>\n` +
        `    <lastmod>${lastmod}</lastmod>\n    <priority>1.0</priority>\n  </url>\n` +
        `</urlset>\n`,
      'application/xml; charset=utf-8'
    ),
  };
  log(`loaded ${path.basename(DOC)} — ${doc.page.identity.length} B, ` +
      `${doc.page.br.length} B brotli, etag ${doc.page.etag}`);
}

// ----------------------------------------------------------------- serving --

function log(msg) {
  if (!QUIET) console.log(`[${new Date().toISOString()}] ${msg}`);
}

function negotiate(accept = '') {
  if (/\bbr\b/.test(accept)) return ['br', 'br'];
  if (/\bgzip\b/.test(accept)) return ['gzip', 'gzip'];
  return ['identity', null];
}

function send(req, res, variant, { cache = 'public, max-age=300, must-revalidate' } = {}) {
  const [key, encoding] = negotiate(req.headers['accept-encoding']);
  const body = variant[key];

  const headers = {
    'Content-Type': variant.type,
    'Content-Length': body.length,
    'Cache-Control': cache,
    'ETag': variant.etag,
    'Vary': 'Accept-Encoding',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Content-Security-Policy': doc.csp,
  };
  if (encoding) headers['Content-Encoding'] = encoding;
  if (FORCE_HTTPS) headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';

  // Conditional GET: the contract is meant to be kept, not re-downloaded.
  const inm = req.headers['if-none-match'];
  if (inm && inm.split(',').some((t) => t.trim().replace(/^W\//, '') === variant.etag)) {
    res.writeHead(304, {
      'ETag': variant.etag,
      'Cache-Control': cache,
      'Vary': 'Accept-Encoding',
    });
    return res.end();
  }

  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : body);
}

function redirect(res, location, code = 301) {
  res.writeHead(code, { Location: location, 'Cache-Control': 'public, max-age=3600' });
  res.end();
}

function notFound(req, res) {
  const body = Buffer.from('404 Not Found\n', 'utf8');
  res.writeHead(404, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': body.length,
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(req.method === 'HEAD' ? undefined : body);
}

const server = http.createServer((req, res) => {
  const started = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    log(`${req.method} ${req.url} ${res.statusCode} ${ms.toFixed(1)}ms`);
  });

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Length': 0 });
    return res.end();
  }

  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    return notFound(req, res);
  }

  // Health checks arrive by loopback or bare IP, never by canonical name, so
  // they answer before canonicalization gets a chance to redirect them away.
  if (pathname === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(req.method === 'HEAD' ? undefined : 'ok\n');
  }

  // Canonicalize before serving, so the document has exactly one address.
  if (CANONICAL_HOST) {
    const host = String(req.headers.host || '').split(':')[0].toLowerCase();
    const proto = req.headers['x-forwarded-proto'] || 'http';
    const wrongHost = host && host !== CANONICAL_HOST;
    const wrongProto = FORCE_HTTPS && proto !== 'https';
    if (wrongHost || wrongProto) return redirect(res, `${ORIGIN}${req.url}`, 301);
  }

  switch (pathname) {
    case '/':
      return send(req, res, doc.page);
    case '/index.html':
      return redirect(res, '/');
    case '/favicon.ico':
      if (!doc.icon) return notFound(req, res);
      return send(req, res, doc.icon, { cache: 'public, max-age=604800' });
    case '/robots.txt':
      return send(req, res, doc.robots, { cache: 'public, max-age=86400' });
    case '/sitemap.xml':
      return send(req, res, doc.sitemap, { cache: 'public, max-age=86400' });
    default:
      return notFound(req, res);
  }
});

// ------------------------------------------------------------------- boot ---

load();

// Pick up edits to index.html without a restart; the CSP hashes follow along.
let reloading = null;
try {
  fs.watch(DOC, () => {
    clearTimeout(reloading);
    reloading = setTimeout(() => {
      try { load(); } catch (err) { console.error('reload failed:', err.message); }
    }, 120);
  });
} catch { /* watching is a convenience, not a requirement */ }

server.listen(PORT, HOST, () => {
  log(`serving the contract at http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}/`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    log(`${signal} — closing`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
