import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFake } from './server.mjs';

const SECRET = 'test-secret';
async function start(env = {}) {
  const { server } = createFake({
    env: { FAKE_COOKIDOO_SECRET: SECRET, FAKE_COOKIDOO_PASSWORD: 'pw', ...env },
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (path, body, secret = SECRET) => {
    const res = await fetch(base + path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Internal-Secret': secret,
      },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  const control = (body) =>
    fetch(`${base}/__control`, { method: 'POST', body: JSON.stringify(body) });
  const login = (password = 'pw') =>
    post('/login', {
      email: 'parent@example.com',
      password,
      countryCode: 'fr',
      language: 'fr-FR',
    });
  return { server, base, post, control, login };
}

test('secret, login et appels', async () => {
  const f = await start();
  try {
    assert.equal((await fetch(`${f.base}/health`)).status, 200);
    assert.equal((await f.post('/login', {}, 'bad')).status, 401);
    const bad = await f.login('nope');
    assert.equal(bad.body.code, 'invalid_credentials');
    const ok = await f.login();
    assert.equal(ok.body.status, 'success');
    const { cookiesJson, localization } = ok.body;
    const call = (method, params = {}) =>
      f.post('/call', { cookiesJson, localization, method, params });

    const first = await call('search_recipes', {
      query: 'crêpes',
      page_size: 5,
    });
    assert.equal(first.body.data.total, 1);
    assert.ok(first.body.refreshedCookiesJson);
    assert.equal((await call('get_shopping_list_recipes')).body.data.length, 2);
    const custom = await call('get_custom_recipe', { id: 'c1' });
    assert.equal(custom.body.data.ingredients[0], '1 pot de yaourt');
    assert.equal((await call('get_recipe_details', { id: 'r1' })).status, 200);
    assert.equal((await call('nope')).status, 400);

    await f.control({ expireCalls: 1 });
    assert.equal((await call('list_custom_recipes')).status, 401);
    assert.equal((await call('list_custom_recipes')).status, 200);

    await f.control({ expireSession: true });
    assert.equal((await call('list_custom_recipes')).status, 401);
    const again = await f.login();
    assert.equal(
      (await f.post('/call', { ...again.body, method: 'list_custom_recipes' }))
        .status,
      200,
    );

    await f.control({ down: true });
    assert.equal((await call('list_custom_recipes')).status, 502);
    assert.equal((await f.login()).body.code, 'unavailable');

    const log = await (await fetch(`${f.base}/__requests`)).json();
    assert.ok(log.length > 5);
    assert.deepEqual(Object.keys(log[0]).sort(), ['method', 'path']);
  } finally {
    f.server.close();
  }
});
