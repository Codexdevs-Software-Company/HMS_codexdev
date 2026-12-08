import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

test('blank values copied from .env.example do not stop the server from starting', () => {
  const env = { ...process.env, MONGODB_URI: 'mongodb://127.0.0.1:27017/x', JWT_SECRET: 'x'.repeat(40), ALLOW_CLINIC_OVERRIDE: '', SUPER_ADMIN_PASSWORD: '', SEED_ADMIN_PASSWORD: '', PUBLIC_API_KEY: '', WEB_DIST: '' };
  const r = spawnSync(process.execPath, [...process.execArgv, '--input-type=module', '-e', "const { config } = await import('./src/config.js'); console.log(JSON.stringify({ o: config.ALLOW_CLINIC_OVERRIDE }));"], { env, cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /"o":true/);
});
