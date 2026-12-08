import { config } from './config.js';
import { connectDb, disconnectDb } from './db.js';
import { createApp } from './app.js';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Hosting without a terminal (e.g. Hostinger Node.js hosting): SEED_ON_START=admin creates the
// Super Admin on first start; SEED_ON_START=sample also loads the two demo clinics (staging only).
// The seed script skips anything that already exists, so restarts are safe.
if (['admin', 'sample'].includes(process.env.SEED_ON_START)) {
  const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const out = spawnSync(process.execPath, ['src/seed.js', process.env.SEED_ON_START === 'admin' ? '--admin' : '--sample'], { cwd: serverDir, env: process.env, encoding: 'utf8' });
  console.log(`Seed (${process.env.SEED_ON_START}): ${(out.stdout || '').trim().split('\n').slice(-3).join(' | ')}${out.status ? ` · failed: ${(out.stderr || '').trim().slice(-300)}` : ''}`);
}

try {
  await connectDb(config.MONGODB_URI);
} catch (e) {
  console.error(`Could not connect to MongoDB at ${config.MONGODB_URI.replace(/\/\/[^@]*@/, '//***@')}\n  ${e.message}\nIs MongoDB running? Check MONGODB_URI in .env.`);
  process.exit(1);
}
const app = createApp();
const server = app.listen(config.PORT, () => {
  console.log(`HMS API listening on http://localhost:${config.PORT}`);
});

async function shutdown(signal) {
  console.log(`${signal} received, shutting down…`);
  server.close(async () => {
    await disconnectDb();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
