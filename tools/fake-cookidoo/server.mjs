// Faux connecteur Cookidoo (imite le service FastAPI de home-remote-mcps) pour les tests de bout en bout.
// Sans dépendance, jamais dans l'image Docker. Données fictives. Ne journalise ni mot de passe ni cookie.
import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const DOMAIN = 'cookidoo.example';
const LOCALIZATION = {
  countryCode: 'fr',
  language: 'fr-FR',
  url: `https://${DOMAIN}/foundation/fr-FR`,
};
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const img = (id) => `https://${DOMAIN}/img/${id}.jpg`;
const url = (id) => `https://${DOMAIN}/recipes/recipe/fr-FR/${id}`;

// Recettes fictives. r1 : liste de courses seulement ; r2 : courses et personnelle ; c1 : personnelle seulement.
const SHOPPING = {
  r1: {
    name: 'Soupe de courge au lait de coco',
    ingredients: [
      { id: 'i1', name: 'courge', description: '600 g' },
      { id: 'i2', name: 'lait de coco', description: '200 ml' },
      { id: 'i3', name: 'oignon', description: '1 pièce' },
    ],
    servings: 4,
    difficulty: 'easy',
    active: 900,
    total: 2400,
  },
  r2: {
    name: 'Crêpes maison',
    ingredients: [
      { id: 'i4', name: 'farine', description: '200 g' },
      { id: 'i5', name: 'oeufs', description: '2 pièces' },
      { id: 'i6', name: 'lait', description: '400 ml' },
    ],
    servings: 6,
    difficulty: 'easy',
    active: 600,
    total: 1800,
  },
};
const CUSTOM = {
  r2: {
    name: 'Crêpes maison',
    ingredients: ['200 g de farine', '2 oeufs', '400 ml de lait'],
    instructions: [
      'Mélanger la farine et les oeufs.',
      'Ajouter le lait peu à peu.',
      'Cuire les crêpes à la poêle.',
    ],
    servings: 6,
    active: 600,
    total: 1800,
  },
  c1: {
    name: 'Gâteau au yaourt de la famille',
    ingredients: [
      '1 pot de yaourt',
      '2 pots de farine',
      '3 oeufs',
      '1 sachet de levure',
    ],
    instructions: [
      'Verser le yaourt dans un saladier.',
      'Ajouter les autres ingrédients et mélanger.',
      'Cuire 35 minutes à 180 degrés.',
    ],
    servings: 8,
    active: 600,
    total: 2700,
  },
};
const CATALOG = {
  ...Object.fromEntries(
    Object.entries(SHOPPING).map(([id, r]) => [id, r.name]),
  ),
  r3: 'Ratatouille du soleil',
  r4: 'Tarte aux pommes facile',
};

const shoppingRecipe = (id) => {
  const r = SHOPPING[id];
  return {
    id,
    name: r.name,
    ingredients: r.ingredients,
    thumbnail: img(id),
    image: img(id),
    url: url(id),
  };
};
const customRecipe = (id) => {
  const r = CUSTOM[id];
  return {
    id,
    name: r.name,
    ingredients: r.ingredients,
    instructions: r.instructions,
    tools: [],
    serving_size: r.servings,
    active_time: r.active,
    total_time: r.total,
    thumbnail: img(id),
    image: img(id),
    url: url(id),
    hints: [],
    status: 'PRIVATE',
  };
};

class HttpError extends Error {
  constructor(status, detail) {
    super(detail);
    this.status = status;
  }
}

const METHODS = {
  search_recipes({ query = '', page_size = 10 } = {}) {
    const q = String(query).toLowerCase();
    const all = Object.entries(CATALOG)
      .filter(([, name]) => name.toLowerCase().includes(q))
      .map(([id, name]) => ({
        id,
        name,
        thumbnail: img(id),
        image: img(id),
        url: url(id),
      }));
    const size = Number.isInteger(page_size) && page_size > 0 ? page_size : 10;
    return { recipes: all.slice(0, size), total: all.length };
  },
  get_shopping_list_recipes: () => Object.keys(SHOPPING).map(shoppingRecipe),
  list_custom_recipes: () => Object.keys(CUSTOM).map(customRecipe),
  get_recipe_details({ id } = {}) {
    if (!ID_RE.test(String(id)) || !(id in CATALOG)) {
      throw new HttpError(502, 'Cookidoo injoignable: recette introuvable');
    }
    const known = SHOPPING[id];
    return {
      id,
      name: CATALOG[id],
      ingredients: known ? known.ingredients : [],
      thumbnail: img(id),
      image: img(id),
      url: url(id),
      difficulty: known?.difficulty ?? 'medium',
      notes: [],
      categories: [],
      collections: [],
      utensils: [],
      serving_size: known?.servings ?? 4,
      active_time: known?.active ?? 1200,
      total_time: known?.total ?? 3600,
      nutrition_groups: [],
    };
  },
  get_custom_recipe({ id } = {}) {
    if (!ID_RE.test(String(id)) || !(id in CUSTOM)) {
      throw new HttpError(502, 'Cookidoo injoignable: recette introuvable');
    }
    return customRecipe(id);
  },
};

const token = () => randomBytes(18).toString('base64url');
const same = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};

export function createFake(options = {}) {
  const env = options.env ?? process.env;
  const secret = env.FAKE_COOKIDOO_SECRET ?? 'fake-connector-secret';
  const state = {
    password: env.FAKE_COOKIDOO_PASSWORD ?? 'fake-password',
    down: env.FAKE_COOKIDOO_DOWN === '1',
    delayMs: Number(env.FAKE_COOKIDOO_DELAY_MS ?? 0) || 0,
    expireCalls: Number(env.FAKE_COOKIDOO_EXPIRE_CALLS ?? 0) || 0,
    expired: env.FAKE_COOKIDOO_EXPIRED === '1',
  };
  const sessions = new Set(); // identifiants de session émis par /login
  const requests = []; // { method, path } seulement

  const publicState = () => ({
    down: state.down,
    delayMs: state.delayMs,
    expireCalls: state.expireCalls,
    expired: state.expired,
    sessions: sessions.size,
    requests: requests.length,
  });

  const cookies = (sid, rotation) => [
    {
      name: 'v-token',
      value: sid,
      domain: DOMAIN,
      path: '/',
      secure: true,
      httpOnly: true,
    },
    {
      name: 'rotating',
      value: rotation,
      domain: DOMAIN,
      path: '/',
      secure: true,
      httpOnly: false,
    },
  ];

  const send = (res, status, body) => {
    res.writeHead(status, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify(body));
  };

  async function readJson(req) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 256 * 1024) throw new Error('too large');
      chunks.push(chunk);
    }
    const text = Buffer.concat(chunks).toString('utf8');
    return text ? JSON.parse(text) : {};
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function login(body) {
    if (state.down) {
      return {
        status: 'error',
        code: 'unavailable',
        message: 'Cookidoo injoignable (simulation)',
      };
    }
    if (body.countryCode !== 'fr' || body.language !== 'fr-FR') {
      return {
        status: 'error',
        code: 'unavailable',
        message: `Localisation Cookidoo inconnue: ${body.countryCode}/${body.language}`,
      };
    }
    if (!same(body.password ?? '', state.password)) {
      return {
        status: 'error',
        code: 'invalid_credentials',
        message: 'Identifiants Cookidoo invalides (simulation)',
      };
    }
    sessions.clear(); // une nouvelle connexion invalide les anciens cookies
    state.expired = false;
    const sid = `fake-session-${token()}`;
    sessions.add(sid);
    return {
      status: 'success',
      cookiesJson: cookies(sid, token()),
      localization: { ...LOCALIZATION },
    };
  }

  function call(body) {
    const fn = Object.hasOwn(METHODS, body.method)
      ? METHODS[body.method]
      : null;
    if (!fn) {
      throw new HttpError(
        400,
        `Unknown or disallowed Cookidoo method: ${body.method}`,
      );
    }
    if (state.down)
      throw new HttpError(502, 'Cookidoo injoignable (simulation)');
    const sid = (body.cookiesJson ?? []).find(
      (c) => c?.name === 'v-token',
    )?.value;
    if (state.expired || !sessions.has(sid)) {
      throw new HttpError(401, 'Session Cookidoo expiree (simulation)');
    }
    if (state.expireCalls > 0) {
      state.expireCalls -= 1;
      throw new HttpError(401, 'Session Cookidoo expiree (simulation)');
    }
    const data = fn(body.params ?? {});
    return { data, refreshedCookiesJson: cookies(sid, token()) };
  }

  function control(body) {
    if (typeof body.password === 'string') state.password = body.password;
    if (typeof body.down === 'boolean') state.down = body.down;
    if (Number.isFinite(body.delayMs))
      state.delayMs = Math.max(0, body.delayMs);
    if (Number.isFinite(body.expireCalls))
      state.expireCalls = Math.max(0, body.expireCalls);
    if (typeof body.expired === 'boolean') state.expired = body.expired;
    if (body.expireSession === true) sessions.clear();
    if (body.resetRequests === true) requests.length = 0;
    return publicState();
  }

  const server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    const route = `${req.method} ${path}`;
    const handle = async () => {
      if (path.startsWith('/__')) {
        if (route === 'POST /__control')
          return send(res, 200, control(await readJson(req)));
        if (route === 'GET /__control') return send(res, 200, publicState());
        if (route === 'GET /__requests') return send(res, 200, requests);
        if (route === 'DELETE /__requests') {
          requests.length = 0;
          return send(res, 200, publicState());
        }
        return send(res, 404, { detail: 'Not Found' });
      }
      requests.push({ method: req.method, path });
      if (route === 'GET /health') return send(res, 200, { status: 'ok' });
      if (route !== 'POST /login' && route !== 'POST /call') {
        return send(res, 404, { detail: 'Not Found' });
      }
      const header = req.headers['x-internal-secret'];
      if (typeof header !== 'string' || !same(header, secret)) {
        return send(res, 401, { detail: 'Invalid internal secret' });
      }
      const body = await readJson(req);
      if (state.delayMs > 0) await sleep(state.delayMs);
      if (route === 'POST /login') return send(res, 200, login(body));
      return send(res, 200, call(body));
    };
    handle().catch((err) => {
      if (res.headersSent) return res.end();
      if (err instanceof HttpError)
        return send(res, err.status, { detail: err.message });
      send(res, 422, { detail: 'invalid request' });
    });
  });

  return { server, state };
}

const argPort = process.argv.find((a) => a.startsWith('--port='))?.slice(7);
const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) {
  const PORT = Number(argPort ?? process.env.FAKE_COOKIDOO_PORT ?? 4020);
  const argv = process.argv.slice(2);
  const env = { ...process.env };
  if (argv.includes('--down')) env.FAKE_COOKIDOO_DOWN = '1';
  if (argv.includes('--expired')) env.FAKE_COOKIDOO_EXPIRED = '1';
  const opt = (name) =>
    argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
  if (opt('delay-ms')) env.FAKE_COOKIDOO_DELAY_MS = opt('delay-ms');
  if (opt('expire-calls')) env.FAKE_COOKIDOO_EXPIRE_CALLS = opt('expire-calls');
  createFake({ env }).server.listen(PORT, '127.0.0.1', () => {
    console.log(`fake-cookidoo à l'écoute sur http://127.0.0.1:${PORT}`);
  });
}
