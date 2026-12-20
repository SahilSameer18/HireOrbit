import http from 'node:http';
import { readFile } from 'node:fs/promises';

// Serve only the synthetic listing; never expose the workspace or local environment files.
const fixture = await readFile(
  new URL('../../tests/fixtures/portals/generic-job.html', import.meta.url),
);
http
  .createServer((request, response) => {
    if (request.method !== 'GET' || new URL(request.url, 'http://localhost').pathname !== '/job') {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    response.end(fixture);
  })
  .listen(4174, '127.0.0.1', () => {
    console.log('Synthetic job fixture: http://localhost:4174/job?id=42');
  });
