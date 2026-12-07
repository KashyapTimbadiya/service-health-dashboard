import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { stripTypeScriptTypes } from 'node:module';
import { cleanRecords, validDate } from './clean.ts';
import { summarize } from './analytics.ts';
import type { Meta } from './types.ts';

const PORT = Number(process.env.PORT) || 3000;
const ROOT = path.join(import.meta.dirname, '..');
const DATA_FILE = process.env.DATA_FILE || path.join(ROOT, 'data', 'service-usage.json');
const PUBLIC = path.join(ROOT, 'public');
const CLIENT = path.join(ROOT, 'client');

// Load + clean once at startup; the dataset is a static 30-day file.
const { records, issues } = cleanRecords(JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')));
const services = [...new Set(records.map((r) => r.service))].sort();
const dates = [...new Set(records.map((r) => r.date))].sort();

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.map': 'application/json',
};

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function handleApi(url: URL, res: http.ServerResponse): void {
  if (url.pathname === '/api/meta') {
    const meta: Meta = { services, from: dates[0], to: dates[dates.length - 1], issues };
    return sendJson(res, 200, meta);
  }
  if (url.pathname === '/api/summary') {
    const q = url.searchParams;
    const from = q.get('from') || undefined;
    const to = q.get('to') || undefined;
    const service = q.get('service') || undefined;
    if ((from && !validDate(from)) || (to && !validDate(to))) {
      return sendJson(res, 400, { error: 'from/to must be YYYY-MM-DD' });
    }
    if (from && to && from > to) return sendJson(res, 400, { error: '"from" is after "to"' });
    if (service && !services.includes(service)) return sendJson(res, 404, { error: `Unknown service "${service}"` });
    return sendJson(res, 200, summarize(records, { from, to, service }));
  }
  return sendJson(res, 404, { error: 'Not found' });
}

// Browser code is TypeScript. Browsers can't run it, so strip the types on the way out
// (no bundler, no committed JS). Results are cached; the files never change at runtime.
const clientCache = new Map<string, string>();

function serveClient(file: string, res: http.ServerResponse): void {
  let js = clientCache.get(file);
  if (js === undefined) {
    try {
      js = stripTypeScriptTypes(fs.readFileSync(file, 'utf8'));
    } catch {
      res.writeHead(404);
      return void res.end('Not found');
    }
    clientCache.set(file, js);
  }
  res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
  res.end(js);
}

export const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (url.pathname.startsWith('/api/')) return handleApi(url, res);

  let rel: string;
  try {
    rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).slice(1);
  } catch {
    res.writeHead(400);
    return void res.end('Bad request');
  }
  if (rel.startsWith('client/') && rel.endsWith('.ts')) {
    const tsFile = path.join(ROOT, rel);
    if (!tsFile.startsWith(CLIENT + path.sep)) { res.writeHead(403); return void res.end('Forbidden'); }
    return serveClient(tsFile, res);
  }
  const file = path.join(PUBLIC, rel);
  if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return void res.end('Forbidden'); } // no path traversal
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return void res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream' });
    res.end(buf);
  });
});

if (import.meta.main) {
  server.listen(PORT, () => {
    console.log(`Dashboard: http://localhost:${PORT}  (${records.length} clean records, ${issues.length} data notes)`);
  });
}
