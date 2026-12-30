import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (path) => readFileSync(join(root, path), 'utf8');
const compose = read('deploy/docker-compose.yml');
const update = read('deploy/scripts/update-vps.sh');
const workflow = read('.github/workflows/deploy-vps.yml');

const dockerCompose =
  spawnSync('docker', ['compose', 'version'], { stdio: 'ignore' }).status === 0;
const resolved = (env) => {
  const dir = mkdtempSync(join(tmpdir(), 'compose-'));
  cpSync(
    join(root, 'deploy/docker-compose.yml'),
    join(dir, 'docker-compose.yml'),
  );
  writeFileSync(join(dir, '.env'), '');
  const run = spawnSync('docker', ['compose', 'config', '--format', 'json'], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      IMAGE: 'ghcr.io/example/auth',
      IMAGE_TAG: 'sha-abcdef0',
      COOKIDOO_CONNECTOR_IMAGE: 'ghcr.io/example/connector',
      COOKIDOO_CONNECTOR_TAG: '1.2.3',
      ...env,
    },
  });
  return { status: run.status, out: run.stdout, err: run.stderr };
};
const secret = { COOKIDOO_CONNECTOR_SECRET: 'test-secret' };

test('the connector is pinned by one constant, in update-vps.sh only', () => {
  const pins = update.match(
    /COOKIDOO_CONNECTOR_TAG="\$\{COOKIDOO_CONNECTOR_TAG:-([^}]+)\}"/g,
  );
  assert.equal(pins?.length, 1);
  assert.doesNotMatch(compose, /COOKIDOO_CONNECTOR_TAG:-/);
  assert.match(
    compose,
    /image: \$\{COOKIDOO_CONNECTOR_IMAGE\}:\$\{COOKIDOO_CONNECTOR_TAG\}/,
  );
  assert.match(
    update,
    /export COOKIDOO_CONNECTOR_IMAGE\nexport COOKIDOO_CONNECTOR_TAG/,
  );
});

test('the connector image is known to both prune phases, next to the auth image', () => {
  const calls = update.match(
    /prune-service-images\.sh" --phase (pre|post)[^\n]*\\\n[^\n]*/g,
  );
  assert.equal(calls?.length, 2);
  for (const call of calls) {
    assert.match(
      call,
      /--image ghcr\.io\/slobodafr\/home-auth --image "\$COOKIDOO_CONNECTOR_IMAGE"/,
    );
  }
});

test('the connector secret comes from 1Password and reaches the remote .env', () => {
  assert.match(
    workflow,
    /COOKIDOO_CONNECTOR_SECRET: op:\/\/TECH\/thomassloboda_home_secrets\/AUTH_COOKIDOO_CONNECTOR_SECRET/,
  );
  assert.match(workflow, /envs: [^\n]*,COOKIDOO_CONNECTOR_SECRET,/);
  assert.match(
    workflow,
    /\n {12}COOKIDOO_CONNECTOR_SECRET=\$COOKIDOO_CONNECTOR_SECRET\n/,
  );
});

test('no depends_on and no published port in the compose file', () => {
  assert.doesNotMatch(compose, /depends_on/);
  const ports = compose.match(
    /^ {2}[a-z-]+:|^ {4}ports:[\s\S]*?(?=^ {4}\S|^ {2}\S|^\S)/gm,
  );
  assert.equal(ports.filter((p) => p.includes('ports:')).length, 1);
  assert.ok(ports.find((p) => p.includes('127.0.0.1:3000:3000')));
});

test(
  'resolved compose: connector isolated, capped, healthchecked, no secret in the file',
  { skip: !dockerCompose },
  () => {
    const run = resolved(secret);
    assert.equal(run.status, 0, run.err);
    const cfg = JSON.parse(run.out);
    const connector = cfg.services['cookidoo-connector'];
    const auth = cfg.services['auth-service'];
    assert.equal(connector.image, 'ghcr.io/example/connector:1.2.3');
    assert.equal(connector.ports, undefined);
    assert.equal(connector.depends_on, undefined);
    assert.equal(auth.depends_on, undefined);
    assert.equal(connector.mem_limit, String(256 * 1024 * 1024));
    assert.equal(connector.environment.COOKIDOO_LOG_LEVEL, 'INFO');
    assert.equal(
      connector.environment.COOKIDOO_CONNECTOR_SECRET,
      'test-secret',
    );
    assert.deepEqual(Object.keys(connector.networks), ['cookidoo']);
    assert.ok('cookidoo' in auth.networks && 'default' in auth.networks);
    assert.match(
      connector.healthcheck.test.join(' '),
      /127\.0\.0\.1:8000\/health/,
    );
    assert.equal(
      auth.environment.COOKIDOO_CONNECTOR_URL,
      'http://cookidoo-connector:8000',
    );
    assert.equal(auth.environment.COOKIDOO_CONNECTOR_SECRET, 'test-secret');
  },
);

test(
  'resolved compose: a missing connector secret fails, naming the 1Password item',
  { skip: !dockerCompose },
  () => {
    const run = resolved({});
    assert.notEqual(run.status, 0);
    assert.match(run.err, /AUTH_COOKIDOO_CONNECTOR_SECRET/);
  },
);

test('update-vps.sh stays valid POSIX shell', () => {
  execFileSync('sh', ['-n', join(root, 'deploy/scripts/update-vps.sh')]);
});
