import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client } from './helpers.js';

test('login endpoints are rate limited per IP', async () => {
  const S = await startServer({ rateLimit: true, loginRateLimitPerWindow: 3 });
  const c = new Client(S.base);
  const codes = [];
  for (let i = 0; i < 5; i++) codes.push((await c.login('admin', 'nobody@x.com', 'Wrong-pass-1')).status);
  assert.deepEqual(codes, [401, 401, 401, 429, 429]);
  await S.close();
});
