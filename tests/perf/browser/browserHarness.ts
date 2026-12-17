/**
 * Node-side plumbing for the browser bench: a loopback static server for the built
 * bench page, and the spike-local Chromium it drives.
 *
 * Playwright stays in `spike/leaflet-prototype/` (tests/perf/prototype.test.ts forbids
 * it in the root package), so it is loaded from there. The loopback server only serves
 * the bench bundle to Chromium; nothing in PlotPin's runtime touches the network.
 */
import { createReadStream } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer, type Server } from 'node:http';
import { extname, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The subset of Playwright's API the bench uses; the real objects carry more. */
export interface BenchPage {
  on(event: 'pageerror', listener: (error: Error) => void): void;
  goto(url: string): Promise<unknown>;
  evaluate<Arg, Result>(fn: (arg: Arg) => Result | Promise<Result>, arg: Arg): Promise<Result>;
}

export interface BenchBrowser {
  version(): string;
  newPage(options: { viewport: { width: number; height: number } }): Promise<BenchPage>;
  close(): Promise<void>;
}

const SPIKE_PLAYWRIGHT = fileURLToPath(
  new URL('../../../spike/leaflet-prototype/node_modules/playwright/index.js', import.meta.url),
);

export async function launchSpikeChromium(): Promise<BenchBrowser> {
  const { chromium } = createRequire(import.meta.url)(SPIKE_PLAYWRIGHT) as {
    chromium: { launch(options: { headless: boolean; args: string[] }): Promise<BenchBrowser> };
  };
  return chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
}

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

export interface StaticServer {
  readonly url: string;
  close(): Promise<void>;
}

/** Resolves a request path inside `base`, or null when it is malformed or escapes it. */
function resolveInside(base: string, requestPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(requestPath);
  } catch {
    return null;
  }
  // Node rejects NUL bytes in file paths by throwing, which would escape the handler.
  if (decoded.includes('\0')) return null;
  const candidate = resolve(base, normalize(decoded).replace(/^[/\\]+/, ''));
  return candidate === base || candidate.startsWith(base + sep) ? candidate : null;
}

/** Serves one built directory on 127.0.0.1 with a random free port. */
export async function serveDirectory(directory: string): Promise<StaticServer> {
  const base = resolve(directory);
  const server: Server = createServer((request, response) => {
    const requested = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
    const path = resolveInside(base, requested === '/' ? '/index.html' : requested);
    const contentType = path === null ? undefined : CONTENT_TYPES[extname(path)];
    if (path === null || contentType === undefined) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'content-type': contentType });
    createReadStream(path)
      .on('error', (error) => {
        // The bench must not hide a broken bundle as a silent 404.
        console.error(`bench server could not read ${path}: ${error.message}`);
        response.destroy(error);
      })
      .pipe(response);
  });

  await new Promise<void>((resolveListening) => {
    server.listen(0, '127.0.0.1', () => { resolveListening(); });
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('static server has no TCP address');

  return {
    url: `http://127.0.0.1:${String(address.port)}/`,
    close: () => new Promise<void>((resolveClosed, reject) => {
      server.close((error) => {
        if (error) reject(error);
        else resolveClosed();
      });
    }),
  };
}
