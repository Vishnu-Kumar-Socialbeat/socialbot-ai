// Static server for dist/ with the exact headers the widget needs (see docs/WIDGET.md). Used locally and as
// the widget container in staging/production (behind the load balancer and CDN).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const port = Number(process.env.WIDGET_PORT ?? 4100);
const api = process.env.WIDGET_API_ORIGIN ?? process.env.API_ORIGIN ?? 'http://localhost:4000';
// Production: customer sites must be HTTPS. Local development also allows localhost pages.
const ancestors =
  process.env.NODE_ENV === 'production' ? 'https:' : 'https: http://localhost:* http://127.0.0.1:*';
const types = {
  '.js': 'text/javascript; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};

createServer(async (req, res) => {
  const path = normalize(new URL(req.url ?? '/', 'http://x').pathname).replace(/^(\.\.[/\\])+/, '');
  const file = path === '/' ? '/frame.html' : path;
  if (!/^\/(loader\.js|frame\.(html|js|css))$/.test(file)) {
    res.writeHead(404).end('Not found');
    return;
  }
  try {
    const body = await readFile(join('dist', file));
    const headers = {
      'content-type': types[extname(file)],
      'x-content-type-options': 'nosniff',
      'cache-control': file === '/loader.js' ? 'public, max-age=300' : 'public, max-age=3600',
    };
    if (file === '/loader.js') headers['access-control-allow-origin'] = '*';
    if (file === '/frame.html') {
      headers['content-security-policy'] =
        `default-src 'none'; script-src 'self'; style-src 'self'; connect-src ${api}; img-src 'self' data: ${api}; base-uri 'none'; form-action 'none'; frame-ancestors ${ancestors}`;
      headers['referrer-policy'] = 'no-referrer';
    }
    res.writeHead(200, headers).end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
}).listen(port, () => console.warn(`widget on http://localhost:${port} (API ${api})`));
