// The settings a file gives a PDS or a group host (pds[].env and grouphosts[].env in snowglobe.yml):
// which names are refused, what the values may name, and what lands in the container. No Docker
// needed, but for one case that asks `docker compose config` to read the result. Run them alone
// with `npx vitest run snowglobe-server-env`.
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
// @ts-expect-error: a plain .mjs module, without types
import { SERVER_ENV, checkGlobe } from '../lib/config.mjs';
// @ts-expect-error: a plain .mjs module, without types
import { loadBase, renderGlobe } from '../lib/render.mjs';
// @ts-expect-error: a plain .mjs module, without types
import { SECRETS } from '../lib/env.mjs';

const ROOT = join(__dirname, '..');
const STATE = '/state/snowglobe/snowglobe';
const base = loadBase(ROOT);
const SECRET_ENV = Object.fromEntries(Object.keys(SECRETS).map((n) => [n, 'x']));

const MAIN = { name: 'main', image: 'ghcr.io/bluesky-social/pds:0.4.600', bare_handles: true };
const file = (pds: object = {}, grouphosts: object[] = [], extra: object = {}) => ({
  globe: 'mine',
  domain: 'mine.test',
  pds: [{ ...MAIN, ...pds }],
  grouphosts,
  accounts: ['alice@main'],
  ...extra,
});
const errorsOf = (doc: object): string[] => checkGlobe(doc).errors;
// The locations a list of errors points at.
const wheres = (errors: string[]) => errors.map((e) => e.split(': ')[0]);
const render = (doc: object) => {
  const { globe, errors } = checkGlobe(doc);
  expect(errors).toEqual([]);
  return parse(renderGlobe(globe, base, { stateDir: STATE })['compose.yml']);
};

describe('pds[].env and grouphosts[].env: the file', () => {
  it('takes a map of NAME: value on a PDS and on a group host of either kind, as strings', () => {
    const { globe, errors } = checkGlobe(
      file({ env: { PDS_SERVICE_NAME: 'atmo.social', PDS_RATE_LIMITS_ENABLED: true } }, [
        { name: 'gh', kind: 'atgrp', env: { SERVICE_NAME: 'atmo.garden', LOGS_KEEP: 100 } },
        { name: 'os', kind: 'opensocial', image: 'ghcr.io/example/grouphost:1', env: { LOG_LEVEL: 'debug' } },
      ]),
    );
    expect(errors).toEqual([]);
    expect({ ...globe.pds[0].env }).toEqual({ PDS_SERVICE_NAME: 'atmo.social', PDS_RATE_LIMITS_ENABLED: 'true' });
    expect({ ...globe.grouphosts[0].env }).toEqual({ SERVICE_NAME: 'atmo.garden', LOGS_KEEP: '100' });
    expect({ ...globe.grouphosts[1].env }).toEqual({ LOG_LEVEL: 'debug' });
  });

  it('has none by default', () => {
    const { globe } = checkGlobe(file({}, [{ name: 'gh', kind: 'atgrp' }]));
    expect({ ...globe.pds[0].env }).toEqual({});
    expect({ ...globe.grouphosts[0].env }).toEqual({});
  });

  it('points a bad map, name or value at where it is', () => {
    const gh = (env: unknown) => [{ name: 'gh', kind: 'atgrp', env }];
    expect(wheres(errorsOf(file({ env: ['x'] })))).toEqual(['pds[0].env']);
    expect(wheres(errorsOf(file({ env: { 'A-B': 'x' } })))).toEqual(['pds[0].env.A-B']);
    expect(wheres(errorsOf(file({ env: { A: ['x'] } })))).toEqual(['pds[0].env.A']);
    expect(wheres(errorsOf(file({ env: { A: 'a\0b' } })))).toEqual(['pds[0].env.A']);
    expect(wheres(errorsOf(file({}, gh('x'))))).toEqual(['grouphosts[0].env']);
    expect(wheres(errorsOf(file({}, gh({ A: { b: 1 } }))))).toEqual(['grouphosts[0].env.A']);
  });

  it('refuses every setting that wires a server into the network, and says why', () => {
    for (const [kind, { refused }] of Object.entries(SERVER_ENV) as [string, { refused: Record<string, string> }][]) {
      for (const [name, why] of Object.entries(refused)) {
        const doc = kind === 'pds' ? file({ env: { [name]: 'x' } }) : file({}, [{ name: 'gh', kind, image: 'ghcr.io/example/gh:1', env: { [name]: 'x' } }]);
        const at = kind === 'pds' ? `pds[0].env.${name}` : `grouphosts[0].env.${name}`;
        expect(errorsOf(doc), `${kind} ${name}`).toEqual([`${at}: snowglobe sets ${name} itself, and a file cannot change it: ${why}`]);
      }
    }
  });

  it('sends a PDS\'s invite setting to invites:, and keeps the group host\'s sign-up setting changeable', () => {
    expect(errorsOf(file({ env: { PDS_INVITE_REQUIRED: 'true' } }))[0]).toContain('invites: open or required');
    // INVITE_REQUIRED is a policy: snowglobe's value, false, is where a file starts.
    expect(errorsOf(file({}, [{ name: 'gh', kind: 'atgrp', env: { INVITE_REQUIRED: 'true', RATE_LIMITS: 'on', SIGNUP_PDS: 'https://x.test' } }]))).toEqual([]);
  });

  it('takes the names the file alone gives in a value, and refuses those known only after up', () => {
    const ok = file({ env: { A: 'https://${grouphosts.gh.host}/terms' } }, [
      { name: 'gh', kind: 'atgrp', env: { SIGNUP_PDS: '${pds.main.url}', B: '${domain} ${accounts.alice.handle} ${services.plc.url} costs $$5' } },
    ]);
    expect(errorsOf(ok)).toEqual([]);
    const later = file({}, [{ name: 'gh', kind: 'atgrp', env: { HOST_ADMINS: '${accounts.alice.did}', X: '${lexicons.authority.did}', Y: '${ca.file}' } }]);
    expect(errorsOf(later).map((e: string) => e.split(' ')[0])).toEqual(['grouphosts[0].env.HOST_ADMINS:', 'grouphosts[0].env.X:', 'grouphosts[0].env.Y:']);
    expect(errorsOf(later)[0]).toMatch(/known only after snowglobe up.*fixed when it starts/);
    expect(errorsOf(file({ env: { A: '${accounts.alice.password}' } }))[0]).toMatch(/^pds\[0\]\.env\.A: /);
  });

  it('points an unknown or malformed name in a value at where it is', () => {
    expect(errorsOf(file({ env: { A: '${pds.nope.url}' } }))).toEqual(['pds[0].env.A: pds.nope is not a PDS in this file: main']);
    expect(errorsOf(file({}, [{ name: 'gh', kind: 'atgrp', env: { A: '${grouphosts.zz.url}' } }]))[0]).toMatch(/^grouphosts\[0\]\.env\.A: grouphosts\.zz is not a group host/);
    expect(errorsOf(file({ env: { A: 'a ${pds.main.url' } }))[0]).toMatch(/^pds\[0\]\.env\.A: .*closing/);
  });
});

describe('pds[].env and grouphosts[].env: the compose file', () => {
  const GH = (env: object) => [{ name: 'gh', kind: 'atgrp', env }];

  it('hands a PDS and a group host the settings after snowglobe\'s own, placeholders filled', () => {
    const compose = render(
      file(
        { invites: 'required', env: { PDS_SERVICE_NAME: 'atmo.social', PDS_PRIMARY_COLOR: '#155dfc', PDS_TERMS_OF_SERVICE_URL: 'https://legal.${domain}/terms' } },
        GH({ INVITE_REQUIRED: 'true', RESERVED_ADDRESSES: 'www,pds,help', SERVICE_NAME: 'atmo.garden', SIGNUP_PDS: '${pds.main.url}', HOME: '${grouphosts.gh.url}' }),
      ),
    );
    const pds = compose.services['pds-main'].environment;
    expect(pds).toMatchObject({ PDS_SERVICE_NAME: 'atmo.social', PDS_PRIMARY_COLOR: '#155dfc', PDS_TERMS_OF_SERVICE_URL: 'https://legal.mine.test/terms', PDS_INVITE_REQUIRED: 'true' });
    const gh = compose.services['grouphost-gh'].environment;
    expect(gh).toMatchObject({ RESERVED_ADDRESSES: 'www,pds,help', SERVICE_NAME: 'atmo.garden', SIGNUP_PDS: 'https://main.mine.test', HOME: 'https://gh.mine.test' });
    // snowglobe sets INVITE_REQUIRED to false; the file's value replaces it, and nothing else of snowglobe's moves.
    expect(gh.INVITE_REQUIRED).toBe('true');
    expect(gh).toMatchObject({ PUBLIC_URL: 'https://gh.mine.test', PLC_URL: 'http://plc:2582', PRIVATE_ADDRESSES: 'on', EXTRA_CA_CERTS: '/https/ca.crt' });
    // The console is not given them: it asks the host for how it shows itself.
    expect(compose.services['grouphost-gh-console'].environment).not.toHaveProperty('SERVICE_NAME');
  });

  it('starts a group host that lets anyone start a group, as the file did not say otherwise', () => {
    expect(render(file({}, GH({}))).services['grouphost-gh'].environment.INVITE_REQUIRED).toBe('false');
  });

  it('writes a $ so compose reads it as one, not as one of its own ${...}', () => {
    // In the file, $$ is one literal $; compose wants each literal $ doubled again.
    const compose = render(file({ env: { PRICE: 'costs $5', LITERAL: 'a $${b}' } }));
    expect(compose.services['pds-main'].environment).toMatchObject({ PRICE: 'costs $$5', LITERAL: 'a $${b}' });
  });

  it('hands an opensocial group host its settings too', () => {
    const compose = render(file({}, [{ name: 'os', kind: 'opensocial', image: 'ghcr.io/example/grouphost:1', env: { LOG_LEVEL: 'debug', X: '${pds.main.host}' } }]));
    expect(compose.services['grouphost-os'].environment).toMatchObject({ LOG_LEVEL: 'debug', X: 'main.mine.test', PDS_HOSTNAME: 'os.mine.test' });
  });

  // Every setting snowglobe puts in a server's environment is either one a file may not change or
  // one it may (SERVER_ENV): a name snowglobe starts to set has to be put in a list, or this fails.
  it('has every setting snowglobe sets listed as refused or changeable, and every changeable one set', () => {
    const compose = render(
      file({}, [
        { name: 'gh', kind: 'atgrp' },
        { name: 'os', kind: 'opensocial', image: 'ghcr.io/example/grouphost:1' },
      ]),
    );
    const services = { pds: 'pds-main', atgrp: 'grouphost-gh', opensocial: 'grouphost-os' } as const;
    for (const [kind, service] of Object.entries(services)) {
      const set = Object.keys(compose.services[service].environment).sort();
      const { refused, own } = SERVER_ENV[kind] as { refused: object; own: string[] };
      const known = new Set([...Object.keys(refused), ...own]);
      expect(set.filter((n) => !known.has(n)), `${kind}: set by snowglobe but in neither list`).toEqual([]);
      expect(own.filter((n) => !set.includes(n)), `${kind}: listed as changeable but not set`).toEqual([]);
      expect(own.filter((n) => n in refused), `${kind}: in both lists`).toEqual([]);
    }
  });

  const docker = spawnSync('docker', ['compose', 'version']).status === 0;
  it.skipIf(!docker)('writes settings docker compose reads back as the file wrote them', () => {
    const dir = mkdtempSync(join(tmpdir(), 'snowglobe-server-env-'));
    writeFileSync(
      join(dir, 'snowglobe.yml'),
      [
        'globe: mine',
        'pds:',
        '  - name: main',
        '    image: ghcr.io/bluesky-social/pds:0.4.600',
        '    env:',
        '      PDS_SERVICE_NAME: atmo.social',
        '      PRICE: costs $$5 and ${domain}',
        'grouphosts:',
        '  - name: gh',
        '    kind: atgrp',
        '    env:',
        '      SIGNUP_PDS: ${pds.main.url}',
        '      INVITE_REQUIRED: "true"',
        '',
      ].join('\n'),
    );
    const out = join(dir, 'out');
    const r = spawnSync('node', [join(ROOT, 'bin/snowglobe.mjs'), 'render', join(dir, 'snowglobe.yml'), '--out', out], { encoding: 'utf8', env: { ...process.env, XDG_DATA_HOME: join(dir, 'xdg') } });
    expect(r.status, r.stderr).toBe(0);
    const c = spawnSync('docker', ['compose', '-p', 'snowglobe-server-env-test', '--project-directory', ROOT, '-f', join(out, 'compose.yml'), 'config', '--format', 'json'], { encoding: 'utf8', env: { ...process.env, ...SECRET_ENV } });
    expect(c.status, c.stderr).toBe(0);
    const services = JSON.parse(c.stdout).services;
    // compose config prints each literal $ doubled, so that its output can be read back as a compose file:
    // a $ the file wrote as $$ comes out as $$ (had the value been read as $$ it would come out $$$$).
    expect(services['pds-main'].environment).toMatchObject({ PDS_SERVICE_NAME: 'atmo.social', PRICE: 'costs $$5 and mine.local.snowglobe.at' });
    expect(services['grouphost-gh'].environment).toMatchObject({ SIGNUP_PDS: 'https://main.mine.local.snowglobe.at', INVITE_REQUIRED: 'true' });
  });
});
