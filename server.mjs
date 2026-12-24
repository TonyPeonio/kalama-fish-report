#!/usr/bin/env node
// Optional local server: `npm start`, then open http://localhost:4173
// Serves the site and lets the Refresh button re-run the full scraper
// (including the WDFW PDFs). GitHub Pages does not need this file.

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.join(ROOT, 'site');
const PORT = Number(process.env.PORT) || 4173;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
};

let running = null;
function runScraper() {
  running ||= new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'scraper', 'run.mjs')], { cwd: ROOT });
    let output = '';
    child.stdout.on('data', (d) => { output += d; process.stdout.write(d); });
    child.stderr.on('data', (d) => { output += d; process.stderr.write(d); });
    child.on('close', (code) => { running = null; resolve({ ok: code === 0, output }); });
  });
  return running;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname === '/api/refresh') {
    if (req.method !== 'POST') { res.writeHead(405).end(); return; }
    const result = await runScraper();
    res.writeHead(result.ok ? 200 : 500, { 'Content-Type': 'application/json' }).end(JSON.stringify(result));
    return;
  }
  const rel = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
  const file = path.join(SITE, rel);
  if (!file.startsWith(SITE)) { res.writeHead(403).end(); return; }
  try {
    const body = await fs.readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' }).end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
  }
});

server.listen(PORT, () => console.log(`Fish report running at http://localhost:${PORT}`));
