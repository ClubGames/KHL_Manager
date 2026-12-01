// Development-only visual acceptance scene. Uses the normal Vite configuration.
import { createServer } from 'vite';
const server = await createServer({
  plugins: [{
    name: 'grip-preview-entry',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url !== '/') { next(); return; }
        res.statusCode = 302;
        res.setHeader('Location', '/scripts/fixtures/stick-grip-preview.html');
        res.end();
      });
    },
  }],
  server: { host: '0.0.0.0', port: 5174 },
});
await server.listen();
server.printUrls();
