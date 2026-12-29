// Faux serveur OAuth Google pour le travail local. Sans dépendance, jamais dans l'image Docker.
// Ne journalise ni code ni jeton.
import { createServer } from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const PORT = Number(process.env.FAKE_GOOGLE_PORT ?? 4010);
const CLIENT_ID = process.env.FAKE_GOOGLE_CLIENT_ID ?? 'fake-client-id';
const CLIENT_SECRET =
  process.env.FAKE_GOOGLE_CLIENT_SECRET ?? 'fake-client-secret';
const CAL_LIST =
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly';
const CAL_EVENTS = 'https://www.googleapis.com/auth/calendar.events';
const GRANT_SCOPES =
  process.env.FAKE_GOOGLE_GRANT_SCOPES ?? `${CAL_LIST} ${CAL_EVENTS}`;
const OMIT_REFRESH = process.env.FAKE_GOOGLE_OMIT_REFRESH === '1';
const REQUIRED_SCOPES = [CAL_LIST, CAL_EVENTS];

const codes = new Map(); // code -> { redirectUri, challenge, scope }
const refreshTokens = new Map(); // token -> { scope, state: 'active' | 'revoked' | 'expired' }
let accessTokensIssued = 0;
let down = false;

const token = () => randomBytes(24).toString('base64url');
const sha256url = (value) =>
  createHash('sha256').update(value).digest('base64url');
const same = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};
const escapeHtml = (value) =>
  value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function json(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

function html(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(
    `<!doctype html><meta charset="utf-8"><title>Faux Google</title>${body}`,
  );
}

async function readForm(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 64 * 1024) {
      throw new Error('too large');
    }
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

function authPage(url, res) {
  const q = url.searchParams;
  const redirectUri = q.get('redirect_uri') ?? '';
  const state = q.get('state') ?? '';
  const scopes = (q.get('scope') ?? '').split(' ');
  const problems = [];
  if (q.get('client_id') !== CLIENT_ID) problems.push('client_id');
  if (!/^https?:\/\//.test(redirectUri)) problems.push('redirect_uri');
  if (q.get('response_type') !== 'code') problems.push('response_type');
  if (!REQUIRED_SCOPES.every((s) => scopes.includes(s))) problems.push('scope');
  if (!state) problems.push('state');
  if (!q.get('code_challenge')) problems.push('code_challenge');
  if (q.get('code_challenge_method') !== 'S256')
    problems.push('code_challenge_method');
  if (q.get('access_type') !== 'offline') problems.push('access_type');
  const prompts = (q.get('prompt') ?? '').split(' ');
  if (!prompts.includes('consent') || !prompts.includes('select_account'))
    problems.push('prompt');
  if (problems.length > 0) {
    return html(
      res,
      400,
      `<h1>Erreur 400</h1><p>Paramètres invalides : ${escapeHtml(problems.join(', '))}</p>`,
    );
  }
  const code = token();
  codes.set(code, {
    redirectUri,
    challenge: q.get('code_challenge'),
    scope: GRANT_SCOPES,
  });
  const ok = new URL(redirectUri);
  ok.searchParams.set('code', code);
  ok.searchParams.set('state', state);
  const denied = new URL(redirectUri);
  denied.searchParams.set('error', 'access_denied');
  denied.searchParams.set('state', state);
  html(
    res,
    200,
    `<h1>Faux Google</h1><p>Autoriser la lecture des agendas ?</p>
<p><a href="${escapeHtml(ok.toString())}">Autoriser</a> · <a href="${escapeHtml(denied.toString())}">Refuser</a></p>`,
  );
}

async function tokenEndpoint(req, res) {
  if (down) return json(res, 503, { error: 'backend_error' });
  const form = await readForm(req);
  if (
    form.get('client_id') !== CLIENT_ID ||
    !same(form.get('client_secret') ?? '', CLIENT_SECRET)
  ) {
    return json(res, 401, { error: 'invalid_client' });
  }
  const grant = form.get('grant_type');
  if (grant === 'authorization_code') {
    const entry = codes.get(form.get('code') ?? '');
    codes.delete(form.get('code') ?? ''); // usage unique
    if (
      !entry ||
      entry.redirectUri !== form.get('redirect_uri') ||
      sha256url(form.get('code_verifier') ?? '') !== entry.challenge
    ) {
      return json(res, 400, { error: 'invalid_grant' });
    }
    accessTokensIssued += 1;
    const body = {
      access_token: `fake-access-${token()}`,
      expires_in: 3599,
      scope: entry.scope,
      token_type: 'Bearer',
    };
    if (!OMIT_REFRESH) {
      const refresh = `fake-refresh-${token()}`;
      refreshTokens.set(refresh, { scope: entry.scope, state: 'active' });
      body.refresh_token = refresh;
    }
    return json(res, 200, body);
  }
  if (grant === 'refresh_token') {
    const entry = refreshTokens.get(form.get('refresh_token') ?? '');
    if (!entry || entry.state !== 'active') {
      return json(res, 400, { error: 'invalid_grant' });
    }
    accessTokensIssued += 1;
    return json(res, 200, {
      access_token: `fake-access-${token()}`,
      expires_in: 3599,
      scope: entry.scope,
      token_type: 'Bearer',
    });
  }
  return json(res, 400, { error: 'unsupported_grant_type' });
}

async function revokeEndpoint(req, res) {
  if (down) return json(res, 503, { error: 'backend_error' });
  const form = await readForm(req);
  const entry = refreshTokens.get(form.get('token') ?? '');
  if (entry) entry.state = 'revoked';
  json(res, 200, {});
}

function state() {
  const counts = { active: 0, revoked: 0, expired: 0 };
  for (const entry of refreshTokens.values()) counts[entry.state] += 1;
  return {
    pendingCodes: codes.size,
    refreshTokens: counts,
    accessTokensIssued,
    down,
  };
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
  const route = `${req.method} ${url.pathname}`;
  const handle = async () => {
    switch (route) {
      case 'GET /o/oauth2/v2/auth':
        return authPage(url, res);
      case 'POST /token':
        return tokenEndpoint(req, res);
      case 'POST /revoke':
        return revokeEndpoint(req, res);
      case 'POST /_control/expire-refresh-tokens':
        for (const entry of refreshTokens.values()) entry.state = 'expired';
        return json(res, 200, state());
      case 'POST /_control/down':
        down = url.searchParams.get('on') === '1';
        return json(res, 200, state());
      case 'GET /_control/state':
        return json(res, 200, state());
      default:
        return json(res, 404, { error: 'not_found' });
    }
  };
  handle().catch(() => {
    if (!res.headersSent) json(res, 400, { error: 'invalid_request' });
    else res.end();
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`fake-google à l'écoute sur http://127.0.0.1:${PORT}`);
});
