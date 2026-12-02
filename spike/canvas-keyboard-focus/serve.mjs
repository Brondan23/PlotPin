/**
 * Localhost-only static server for the disposable pp-00006 PoC.
 * Node built-ins only; no network access.
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
};

export function startPocServer(rootDir, port = 0) {
  const server = createServer(async (request, response) => {
    try {
      const urlPath = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
      const filePath = resolve(rootDir, urlPath === '/' ? 'index.html' : urlPath.slice(1));
      if (filePath !== resolve(rootDir) && !filePath.startsWith(resolve(rootDir) + sep)) {
        response.writeHead(403).end('forbidden');
        return;
      }
      const body = await readFile(filePath);
      response.writeHead(200, {
        'content-type': MIME[extname(filePath)] ?? 'application/octet-stream',
      });
      response.end(body);
    } catch {
      response.writeHead(404).end('not found');
    }
  });

  return new Promise((resolvePromise) => {
    server.listen(port, '127.0.0.1', () => {
      const address = server.address();
      const actualPort = typeof address === 'object' && address !== null ? address.port : 0;
      resolvePromise({ server, url: `http://127.0.0.1:${actualPort}/` });
    });
  });
}

const invokedAsScript =
  process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (invokedAsScript) {
  const here = dirname(fileURLToPath(import.meta.url));
  const port = Number(process.env.PORT ?? 4173);
  const { server, url } = await startPocServer(here, port);
  console.log(`pp-00006 PoC serving at ${url} (Ctrl+C to stop)`);
  server.on('close', () => process.exit(0));
}
