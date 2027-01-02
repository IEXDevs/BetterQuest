import { resolve } from 'node:path';
import { copyFileSync, existsSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const cleanPageRoutes: Record<string, string> = {
  '/privacy': '/privacy/index.html',
  '/thank-you': '/thank-you/index.html',
  '/uninstall': '/uninstall/index.html',
  '/email-preview': '/email-preview/index.html',
};

export default defineConfig({
  root: resolve(__dirname),
  plugins: [
    react(),
    {
      name: 'clean-page-routing',
      configureServer(server) {
        server.middlewares.use((req, _res, next) => {
          if (req.url) {
            const [pathname, search] = req.url.split('?');
            const normalizedPath = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
            const rewrite = cleanPageRoutes[normalizedPath];
            if (rewrite) {
              req.url = rewrite + (search ? `?${search}` : '');
            }
          }
          next();
        });
      },
      closeBundle() {
        const outDir = resolve(__dirname, '../site');
        for (const [route, outputPath] of Object.entries(cleanPageRoutes)) {
          const nestedIndex = resolve(outDir, outputPath.slice(1));
          const cleanHtml = resolve(outDir, `${route.slice(1)}.html`);
          if (existsSync(nestedIndex)) {
            copyFileSync(nestedIndex, cleanHtml);
          }
        }
      },
    },
  ],
  publicDir: 'public',
  build: {
    outDir: resolve(__dirname, '../site'),
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        privacy: resolve(__dirname, 'privacy/index.html'),
        thankYou: resolve(__dirname, 'thank-you/index.html'),
        uninstall: resolve(__dirname, 'uninstall/index.html'),
        emailPreview: resolve(__dirname, 'email-preview/index.html'),
      },
    },
  },
  server: {
    port: 5173,
  },
});
