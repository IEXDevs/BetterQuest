import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';
const configFile = fileURLToPath(new URL('./vite.config.ts', import.meta.url));
const server = await createServer({ configFile, mode: 'fixed' });
await server.listen();
console.log('fixture: http://127.0.0.1:4179/');
const close = async () => { await server.close(); process.exit(); };
process.once('SIGINT', close); process.once('SIGTERM', close);
