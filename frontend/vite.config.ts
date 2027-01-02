import { readFileSync, readdirSync } from 'node:fs';
import { request } from 'node:http';
import { connect } from 'node:net';
import { parseEnv } from 'node:util';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

const BACKEND = path.resolve(__dirname, '../backend');

function localCompanies(): { ports: Map<string, string>; mainPort: string; landingPort?: string } {
  const read = (file: string) => parseEnv(readFileSync(path.join(BACKEND, file), 'utf8'));
  const files = readdirSync(BACKEND).filter((f) => /^\.env\.[a-z0-9-]+$/.test(f) && f !== '.env.example');
  const ports = new Map(files.map((f) => [f.slice('.env.'.length), read(f).PORT ?? '']));
  if (!ports.size) return { ports, mainPort: '' };
  const { PORT: mainPort = '4000', COMPANY_CODE, LANDING_PORT } = read('.env');
  if (COMPANY_CODE) ports.set(COMPANY_CODE, mainPort);
  return { ports, mainPort, landingPort: LANDING_PORT };
}

function companySubdomains(): Plugin {
  const { ports, mainPort, landingPort } = localCompanies();
  const companyOf = (host = '') => /^([^.]+)\.localhost(?::\d+)?$/.exec(host)?.[1];
  return {
    name: 'company-subdomains',
    config() {
      if (ports.size) process.env.VITE_API_URL = '/api/v1';
    },
    configureServer(server) {
      if (!ports.size) return;
      server.httpServer?.on('upgrade', (req, socket, head) => {
        const port = ports.get(companyOf(req.headers.host) ?? '');
        if (!port || !req.url?.startsWith('/api/')) return;
        const backend = connect(Number(port), '127.0.0.1');
        backend.on('error', () => socket.destroy());
        socket.on('error', () => backend.destroy());
        const headers = req.rawHeaders.map((part, i) => part + (i % 2 ? '\r\n' : ': ')).join('');
        backend.write(`${req.method} ${req.url} HTTP/1.1\r\n${headers}\r\n`);
        backend.write(head);
        backend.pipe(socket).pipe(backend);
      });
      server.middlewares.use((req, res, next) => {
        const company = companyOf(req.headers.host);
        const port = company ? ports.get(company) : landingPort || mainPort;
        const isLanding = !company && !!landingPort;
        if (!port) {
          res.writeHead(404, { 'content-type': 'text/plain' }).end(`There is no company "${company}" here.`);
        } else if (req.url === '/app.config.json' && !isLanding) {
          const config = JSON.parse(readFileSync(path.join(__dirname, 'public/app.config.json'), 'utf8'));
          const companyUrl = `http://{company}.localhost:${server.config.server.port}`;
          res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ...config, companyUrl }));
        } else if (isLanding || req.url?.startsWith('/api/')) {
          const { url, method, headers } = req;
          const proxied = request({ host: '127.0.0.1', port, path: url, method, headers }, (answer) => {
            res.writeHead(answer.statusCode ?? 502, answer.headers);
            answer.pipe(res);
          });
          proxied.on('error', () => {
            if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ message: `The server on port ${port} is not running.` }));
          });
          req.pipe(proxied);
        } else {
          next();
        }
      });
    },
  };
}

export default defineConfig(({ command }) => ({
  plugins: [react(), command === 'serve' && companySubdomains()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
    host: true,
  },
}));
