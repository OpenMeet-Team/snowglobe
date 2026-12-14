// The name router (lib/router.mjs): its routes, the nginx config it is given, and what it asks
// Docker for, with a docker that only records. No Docker needed; run them alone with
// `npx vitest run snowglobe-router`. That a real router reaches two snowglobes at once by name,
// and a handle made after a command started, was checked by hand with two snowglobes up.
import { describe, it, expect } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// @ts-expect-error: a plain .mjs module, without types
import { ROUTER_CONTAINER, ROUTER_IDLE_TIMEOUT, ROUTER_IMAGE, ROUTER_NETWORK, claimDomain, dropRoute, globeNetwork, readRoutes, routerConcerns, routerElsewhere, routerLegacy, routerConfig, syncRouter, writeRoute } from '../lib/router.mjs';

const dir = () => mkdtempSync(join(tmpdir(), 'snowglobe-router-'));
const A = { globe: 'mvpa', domain: 'mvpa.local.snowglobe.at', project: 'mvpa' };
const B = { globe: 'mvpb', domain: 'mvpb.local.snowglobe.at', project: 'mvpb' };
const OLD = { globe: 'atmogroups', domain: 'local.snowglobe.at', project: 'atmogroups' };

// A docker that records each call. inspect answers with `state` ('running', 'stopped' or
// 'missing'), the folder the router reads (`dir`, none by default), the network it was made on
// (`mode`), the address:port it publishes 443 on (`published`) and those it is joined to (`joined`); network ls lists `there`. A router made with
// create is stopped and on its own network; after start it is running, unless `stays` is false.
// A command in `fails` ('rm', 'network connect', ...) fails.
function fakeDocker(
  state: string,
  { stays = true, dir = '', fails = [] as string[], mode = ROUTER_NETWORK, published = '127.0.0.1:443', joined = [ROUTER_NETWORK], there = [ROUTER_NETWORK, 'mvpa_snowglobe', 'mvpb_snowglobe', 'atmogroups_snowglobe'] } = {},
) {
  const calls: string[][] = [];
  const verb = (args: string[]) => (args[0] === 'network' ? `network ${args[1]}` : args[0]);
  const nets = new Set(there);
  let now = state;
  let on = [...joined];
  let made = mode;
  let at = published;
  const docker = (args: string[]) => {
    calls.push(args);
    const v = verb(args);
    if (fails.includes(v)) return { status: 1, stdout: '', stderr: 'failed' };
    if (v === 'inspect') return now === 'missing' ? { status: 1, stdout: '', stderr: 'No such object' } : { status: 0, stdout: `${now === 'running'}|${dir}|${made}|${on.map((n) => `${n} `).join('')}|${at}\n` };
    if (v === 'network ls') return { status: 0, stdout: [...nets].map((n) => `${n}\n`).join(''), stderr: '' };
    if (v === 'network create') nets.add(args.at(-1)!);
    if (v === 'network rm') nets.delete(args.at(-1)!);
    if (v === 'network connect') on.push(args[2]);
    if (v === 'network disconnect') on = on.filter((n) => n !== args[2]);
    if (v === 'create') [now, made, on, at] = ['stopped', ROUTER_NETWORK, [ROUTER_NETWORK], args[args.indexOf('-p') + 1].replace(/:443$/, '')];
    if (v === 'stop') now = 'stopped';
    if (v === 'start') now = stays ? 'running' : 'stopped';
    if (v === 'rm') now = 'missing';
    return { status: 0, stdout: '', stderr: '' };
  };
  const call = (v: string) => calls.find((c) => verb(c) === v);
  return { docker, calls, call, verbs: () => calls.map(verb), joined: () => on, networks: () => nets, state: () => now, mode: () => made };
}

describe('routes', () => {
  it('keeps one file per snowglobe, read back by name, and drops it', () => {
    const d = dir();
    writeRoute(d, B);
    writeRoute(d, A);
    expect(readRoutes(d)).toEqual([A, B]);
    // One file per compose project, naming the globe.
    expect(readFileSync(join(d, 'routes', 'mvpa'), 'utf8')).toBe('mvpa.local.snowglobe.at mvpa\n');
    expect(dropRoute(d, 'mvpa')).toBe(true);
    expect(dropRoute(d, 'mvpa')).toBe(false);
    expect(readRoutes(d)).toEqual([B]);
  });

  it('still reads a route file with the address in it, from before the address was dropped', () => {
    const d = dir();
    mkdirSync(join(d, 'routes'));
    writeFileSync(join(d, 'routes', 'mvpa'), 'mvpa.local.snowglobe.at 127.0.0.6 mvpa\n');
    expect(readRoutes(d)).toEqual([A]);
  });

  it('skips a file that is not a route, and reads none from a folder that is not there', () => {
    const d = dir();
    mkdirSync(join(d, 'routes'));
    writeFileSync(join(d, 'routes', 'bad'), 'not a route\n');
    writeFileSync(join(d, 'routes', 'far'), 'far.test 10.0.0.1 far\n'); // not loopback
    expect(readRoutes(d)).toEqual([]);
    expect(readRoutes(join(d, 'nope'))).toEqual([]);
  });

  it('leaves no second route from a write that stopped half way', () => {
    const d = dir();
    // A folder where the route would go makes the rename fail, after the file aside was written.
    mkdirSync(join(d, 'routes', 'mvpb', 'x'), { recursive: true });
    expect(() => writeRoute(d, B)).toThrow();
    writeRoute(d, A);
    expect(readRoutes(d)).toEqual([A]);
  });

  it('claims a domain: refused while another snowglobe there is up, and taken from one that is not', () => {
    const d = dir();
    const MINE = { globe: 'mine', domain: A.domain, project: 'mine' };
    for (const r of [A, B, OLD]) writeRoute(d, r);
    expect(claimDomain(d, MINE, (p: string) => p === 'mvpa')).toEqual(A);
    expect(readRoutes(d)).toEqual([OLD, A, B]);
    // mvpa stopped without snowglobe down: its route goes, since nginx refuses two at one domain.
    // The one above it (local.snowglobe.at), though not up either, is another domain and stays.
    const said: string[] = [];
    expect(claimDomain(d, MINE, () => false, (m: string) => said.push(m))).toBeNull();
    expect(readRoutes(d)).toEqual([OLD, MINE, B]);
    expect(said).toHaveLength(1);
    expect(routerConfig(readRoutes(d)).match(/^\s+\.mvpa\.local\.snowglobe\.at /gm)).toHaveLength(1);
  });

});

describe('the router\'s nginx.conf', () => {
  it('passes each domain and every name under it to that snowglobe\'s nginx by container name, longest first, and closes the rest', () => {
    const conf: string = routerConfig([OLD, B, A]);
    // In its own container: Docker publishes the port, so it listens on every address there.
    expect(conf).toMatch(/^\s+listen 443;$/m);
    expect(conf).toContain('ssl_preread on;');
    expect(conf).toContain('hostnames;');
    // Docker's DNS, which knows the containers on the networks the router is joined to.
    expect(conf).toMatch(/^\s+resolver 127\.0\.0\.11 /m);
    const lines = conf.split('\n').filter((l) => /^\s+\.\S+ \S+-nginx-1:443;/.test(l)).map((l) => l.trim().split(/\s+/).slice(0, 2).join(' '));
    expect(lines).toEqual(['.mvpa.local.snowglobe.at mvpa-nginx-1:443;', '.mvpb.local.snowglobe.at mvpb-nginx-1:443;', '.local.snowglobe.at atmogroups-nginx-1:443;']);
    expect(conf).toMatch(/default unix:\S+;/);
    // The TLS stays the snowglobe's own: nothing here holds a certificate.
    expect(conf).not.toMatch(/ssl_certificate|proxy_ssl/);
  });

  it('lets a connection sit idle for a day, not nginx\'s default ten minutes, so a websocket through it is not cut', () => {
    const conf: string = routerConfig([A]);
    expect(ROUTER_IDLE_TIMEOUT).toBe('24h');
    // In the server block that reads the name, beside proxy_pass.
    const server = conf.slice(conf.indexOf('  server {'));
    expect(server).toContain(`proxy_timeout ${ROUTER_IDLE_TIMEOUT};`);
    expect(conf.match(/proxy_timeout/g)).toHaveLength(1);
  });

  it('names the compose project\'s nginx, not the globe\'s, when SG_PROJECT gave the project another name', () => {
    const mine = { ...A, project: 'mine' };
    expect(routerConfig([mine])).toMatch(/^\s+\.mvpa\.local\.snowglobe\.at mine-nginx-1:443;/m);
    expect(globeNetwork('mine')).toBe('mine_snowglobe');
  });
});

describe('syncRouter', () => {
  // The value given after `flag` in a docker command.
  const opt = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

  it('makes the router when there is none: stock nginx publishing 127.0.0.1:443 from a network of its own, joined to the snowglobe\'s network', async () => {
    const d = dir();
    writeRoute(d, A);
    const f = fakeDocker('missing', { there: ['mvpa_snowglobe'] });
    await syncRouter({ dir: d, docker: f.docker, wait: 0 });
    expect(f.verbs()).toEqual(['inspect', 'network ls', 'network create', 'create', 'start', 'inspect', 'network connect']);
    // The container, not a network of the same name.
    expect(f.calls[0]).toEqual(expect.arrayContaining(['--type', 'container']));
    expect(f.calls[0].at(-1)).toBe(ROUTER_CONTAINER);
    expect(f.call('network create')!.at(-1)).toBe(ROUTER_NETWORK);
    const create = f.call('create')!;
    expect(create).toEqual(expect.arrayContaining(['--name', ROUTER_CONTAINER, '--restart', 'unless-stopped', ROUTER_IMAGE]));
    expect(opt(create, '--network')).toBe(ROUTER_NETWORK);
    expect(opt(create, '-p')).toBe('127.0.0.1:443:443');
    expect(create).toContain(`${d}:/etc/snowglobe-router:ro`);
    expect(f.call('network connect')).toEqual(['network', 'connect', 'mvpa_snowglobe', ROUTER_CONTAINER]);
    expect(readFileSync(join(d, 'nginx.conf'), 'utf8')).toBe(routerConfig([A]));
  });

  it('joins the snowglobe networks only once the router is running, never before it starts', async () => {
    const d = dir();
    writeRoute(d, A);
    writeRoute(d, B);
    const f = fakeDocker('missing', { there: ['mvpa_snowglobe', 'mvpb_snowglobe'] });
    await syncRouter({ dir: d, docker: f.docker, wait: 0 });
    // Docker Desktop stops answering on the published port when a network the router started on is left.
    expect(f.verbs()).toEqual(['inspect', 'network ls', 'network create', 'create', 'start', 'inspect', 'network connect', 'network connect']);
    expect(f.joined()).toEqual([ROUTER_NETWORK, 'mvpa_snowglobe', 'mvpb_snowglobe']);
  });

  it('publishes the router where it is told, SG_ROUTER_ADDRESS and SG_ROUTER_PORT, and says so', async () => {
    const d = dir();
    writeRoute(d, A);
    const f = fakeDocker('missing', { there: ['mvpa_snowglobe'] });
    const said: string[] = [];
    await syncRouter({ dir: d, docker: f.docker, wait: 0, address: '127.0.0.4', port: 8443, log: (m: string) => said.push(m) });
    expect(opt(f.call('create')!, '-p')).toBe('127.0.0.4:8443:443');
    // The config in the container still listens on 443: only Docker's side moves.
    expect(readFileSync(join(d, 'nginx.conf'), 'utf8')).toMatch(/^\s+listen 443;$/m);
    expect(said).toEqual(['Started the name router on 127.0.0.4:8443']);
  });

  it('names the address it could not take when the router will not start there', async () => {
    const d = dir();
    writeRoute(d, A);
    const f = fakeDocker('missing', { there: ['mvpa_snowglobe'], fails: ['start'] });
    await expect(syncRouter({ dir: d, docker: f.docker, wait: 0, address: '127.0.0.4', port: 8443 })).rejects.toThrow(/Something else may hold 127\.0\.0\.4:8443/);
  });

  it('reloads a running router, after joining a new snowglobe\'s network and leaving an unrouted one\'s', async () => {
    const d = dir();
    writeRoute(d, A);
    writeRoute(d, B);
    const f = fakeDocker('running', { joined: [ROUTER_NETWORK, 'mvpa_snowglobe', 'gone_snowglobe'] });
    await syncRouter({ dir: d, docker: f.docker, wait: 0 });
    expect(f.verbs()).toEqual(['inspect', 'network ls', 'network disconnect', 'network connect', 'exec']);
    expect(f.call('network connect')![2]).toBe('mvpb_snowglobe');
    // With the config named, so the reload fails when nginx would refuse it.
    expect(f.call('exec')).toEqual(['exec', ROUTER_CONTAINER, 'nginx', '-s', 'reload', '-c', '/etc/snowglobe-router/nginx.conf']);
    expect(f.call('network disconnect')![2]).toBe('gone_snowglobe');
    expect(f.joined().sort()).toEqual([ROUTER_NETWORK, 'mvpa_snowglobe', 'mvpb_snowglobe'].sort());
    expect(readFileSync(join(d, 'nginx.conf'), 'utf8')).toContain('.mvpb.local.snowglobe.at');
  });

  it('leaves an unrouted snowglobe\'s network even when the reload fails, so compose can still remove it', async () => {
    const d = dir();
    writeRoute(d, A);
    const f = fakeDocker('running', { joined: [ROUTER_NETWORK, 'mvpa_snowglobe', 'mvpb_snowglobe'], fails: ['exec'] });
    await expect(syncRouter({ dir: d, docker: f.docker, wait: 0 })).rejects.toThrow(/docker exec/);
    expect(f.joined().sort()).toEqual([ROUTER_NETWORK, 'mvpa_snowglobe'].sort());
  });

  it('makes a stopped router again, since it may be joined to a network that is gone', async () => {
    const d = dir();
    writeRoute(d, A);
    const f = fakeDocker('stopped', { joined: [ROUTER_NETWORK, 'mvpa_snowglobe', 'gone_snowglobe'] });
    await syncRouter({ dir: d, docker: f.docker, wait: 0 });
    expect(f.verbs()).toEqual(['inspect', 'network ls', 'rm', 'create', 'start', 'inspect', 'network connect']);
    expect(f.joined()).toEqual([ROUTER_NETWORK, 'mvpa_snowglobe']);
  });

  it('says a router from 0.9.1 or earlier is in the way, whatever its state, and nothing for none or for one on its own network', () => {
    const said = (f: ReturnType<typeof fakeDocker>) => routerLegacy({ docker: f.docker });
    expect(said(fakeDocker('running', { mode: 'host', published: '', joined: ['host'] }))).toBe(
      'A name router from snowglobe 0.9.1 or earlier is still running. Take every snowglobe down with that version first, or run `docker rm -f snowglobe-router`, then run up again.',
    );
    expect(said(fakeDocker('stopped', { mode: 'host', published: '' }))).toMatch(/0\.9\.1 or earlier/);
    expect(said(fakeDocker('missing'))).toBe('');
    expect(said(fakeDocker('running'))).toBe('');
  });

  it('refuses an up (refuseElsewhere) when a router from 0.9.1 or earlier runs: no route written, nothing asked of Docker but the router\'s own state, and the router is as it was', async () => {
    const d = dir();
    const f = fakeDocker('running', { mode: 'host', published: '', joined: ['host'] });
    let wrote = false;
    await expect(
      syncRouter({ dir: d, docker: f.docker, wait: 0, refuseElsewhere: true, change: () => (wrote = true) }),
    ).rejects.toThrow(/A name router from snowglobe 0\.9\.1 or earlier is still running.*docker rm -f snowglobe-router.*run up again/);
    expect(wrote).toBe(false);
    expect(f.verbs()).toEqual(['inspect']);
    expect(f.state()).toBe('running');
    expect(f.mode()).toBe('host');
    expect(readRoutes(d)).toEqual([]);
  });

  it('leaves a router from 0.9.1 or earlier as it is for a down, which does not replace it, and does not touch its config', async () => {
    const d = dir();
    writeRoute(d, A);
    writeFileSync(join(d, 'nginx.conf'), 'the old router\'s config\n');
    const f = fakeDocker('running', { mode: 'host', published: '', joined: ['host'] });
    await syncRouter({ dir: d, docker: f.docker, wait: 0 });
    expect(f.verbs()).toEqual(['inspect']);
    expect(f.state()).toBe('running');
    expect(f.mode()).toBe('host');
    expect(readFileSync(join(d, 'nginx.conf'), 'utf8')).toBe('the old router\'s config\n');
    // With no route left, down removes it, as 0.9.1's own down does.
    const none = dir();
    const g = fakeDocker('running', { mode: 'host', published: '', joined: ['host'] });
    await syncRouter({ dir: none, docker: g.docker, wait: 0 });
    expect(g.state()).toBe('missing');
  });

  it('routes the others when a snowglobe\'s network is not there, and says which it left out', async () => {
    const d = dir();
    const GONE = { globe: 'gone', domain: 'gone.local.snowglobe.at', project: 'gone' };
    writeRoute(d, A);
    writeRoute(d, GONE);
    const said: string[] = [];
    const f = fakeDocker('missing', { there: ['mvpa_snowglobe'] });
    await syncRouter({ dir: d, docker: f.docker, wait: 0, log: (m: string) => said.push(m) });
    expect(f.calls.filter((c) => c[0] === 'network' && c[1] === 'connect').map((c) => c[2])).toEqual(['mvpa_snowglobe']);
    expect(f.verbs()).toContain('start');
    expect(said.filter((m) => m.includes(GONE.project))).toHaveLength(1);
  });

  it('removes the router and its network when no route is left, and asks nothing more when there is none', async () => {
    const d = dir();
    const running = fakeDocker('running');
    await syncRouter({ dir: d, docker: running.docker, wait: 0 });
    expect(running.calls.slice(-2)).toEqual([['rm', '-f', ROUTER_CONTAINER], ['network', 'rm', ROUTER_NETWORK]]);
    expect(running.networks().has(ROUTER_NETWORK)).toBe(false);
    const missing = fakeDocker('missing');
    await syncRouter({ dir: d, docker: missing.docker, wait: 0 });
    expect(missing.verbs()).toEqual(['inspect']);
  });

  it('removes a host-network router of 0.5.0 to 0.9.1 on a later sync with no routes, when the first removal failed', async () => {
    const d = dir();
    const first = fakeDocker('running', { mode: 'host', joined: ['host'], fails: ['rm'] });
    await expect(syncRouter({ dir: d, docker: first.docker, wait: 0 })).rejects.toThrow();
    // Nothing is left on any network to show it, so the second sync goes by the router being there at all.
    const again = fakeDocker('running', { mode: 'host', joined: ['host'] });
    await syncRouter({ dir: d, docker: again.docker, wait: 0 });
    expect(first.state()).toBe('running');
    expect(again.state()).toBe('missing');
    expect(again.networks().has(ROUTER_NETWORK)).toBe(false);
  });

  it('fails, and says nothing was removed, when the router cannot be removed or reloaded', async () => {
    const d = dir();
    const said: string[] = [];
    const rm = fakeDocker('running', { fails: ['rm'] });
    await expect(syncRouter({ dir: d, docker: rm.docker, wait: 0, log: (m: string) => said.push(m) })).rejects.toThrow(/docker rm -f for the name router failed/);
    expect(said).toEqual([]);
    expect(rm.state()).toBe('running');
    writeRoute(d, A);
    const reload = fakeDocker('running', { fails: ['exec'], joined: [ROUTER_NETWORK, 'mvpa_snowglobe'] });
    await expect(syncRouter({ dir: d, docker: reload.docker, wait: 0 })).rejects.toThrow(/docker exec snowglobe-router for the name router failed/);
    expect(reload.state()).toBe('running');
  });

  it('fails, and says it started nothing, when the router cannot start (something else on 127.0.0.1:443)', async () => {
    const d = dir();
    writeRoute(d, A);
    const said: string[] = [];
    const f = fakeDocker('missing', { fails: ['start'] });
    await expect(syncRouter({ dir: d, docker: f.docker, wait: 0, log: (m: string) => said.push(m) })).rejects.toThrow(/docker start snowglobe-router for the name router failed.*Something else may hold 127\.0\.0\.1:443/);
    expect(said).toEqual([]);
    // Nothing runs, and no snowglobe's network was joined.
    expect(f.state()).toBe('stopped');
    expect(f.joined()).toEqual([ROUTER_NETWORK]);
  });

  it('keeps a running router where it is, whatever address the settings now say: it is never moved', async () => {
    const d = dir();
    writeRoute(d, A);
    const f = fakeDocker('running', { published: '127.0.0.1:443', joined: [ROUTER_NETWORK, 'mvpa_snowglobe'] });
    await syncRouter({ dir: d, docker: f.docker, wait: 0, address: '127.0.0.4', port: 443 });
    expect(f.verbs()).toEqual(['inspect', 'network ls', 'exec']);
    // Where a lost router is made again is what the settings say, 127.0.0.1:443 with none.
    const gone = fakeDocker('missing', { there: ['mvpa_snowglobe'] });
    await syncRouter({ dir: d, docker: gone.docker, wait: 0 });
    expect(opt(gone.call('create')!, '-p')).toBe('127.0.0.1:443:443');
    const set = fakeDocker('stopped', { published: '127.0.0.1:443' });
    await syncRouter({ dir: d, docker: set.docker, wait: 0, address: '127.0.0.4', port: 8443 });
    expect(opt(set.call('create')!, '-p')).toBe('127.0.0.4:8443:443');
  });

  it('says up is refused when a router that works runs somewhere other than the settings ask', () => {
    const run = fakeDocker('running', { published: '127.0.0.1:443' });
    expect(routerElsewhere({ address: '127.0.0.4', port: 443, docker: run.docker })).toMatch(/running on 127\.0\.0\.1:443.*ask for 127\.0\.0\.4:443.*take every snowglobe down.*up again/);
    expect(routerElsewhere({ address: '127.0.0.1', port: 8443, docker: run.docker })).toMatch(/ask for 127\.0\.0\.1:8443/);
    // The same place, no router, a stopped one, or an old host-network one: nothing to refuse.
    expect(routerElsewhere({ address: '127.0.0.1', port: 443, docker: run.docker })).toBe('');
    expect(routerElsewhere({ address: '127.0.0.4', port: 443, docker: fakeDocker('missing').docker })).toBe('');
    expect(routerElsewhere({ address: '127.0.0.4', port: 443, docker: fakeDocker('stopped', { published: '127.0.0.1:443' }).docker })).toBe('');
    expect(routerElsewhere({ address: '127.0.0.4', port: 443, docker: fakeDocker('running', { mode: 'host', published: '' }).docker })).toBe('');
  });

  it('leaves the dropped snowglobe\'s network before any join, so a failed join cannot keep the router on it, and a retry finishes', async () => {
    const d = dir();
    writeRoute(d, A);
    // The router is on mvpb's network, whose route is gone; mvpa's network is new and cannot be joined.
    const f = fakeDocker('running', { joined: [ROUTER_NETWORK, 'mvpb_snowglobe'], fails: ['network connect'] });
    await expect(syncRouter({ dir: d, docker: f.docker, wait: 0 })).rejects.toThrow(/network connect/);
    expect(f.joined()).toEqual([ROUTER_NETWORK]);
    expect(f.verbs().indexOf('network disconnect')).toBeLessThan(f.verbs().indexOf('network connect'));
    // A disconnect that fails stops there, with the join not tried; run again it goes through.
    const g = fakeDocker('running', { joined: [ROUTER_NETWORK, 'mvpb_snowglobe'], fails: ['network disconnect'] });
    await expect(syncRouter({ dir: d, docker: g.docker, wait: 0 })).rejects.toThrow(/network disconnect/);
    expect(g.verbs()).not.toContain('network connect');
    const retry = fakeDocker('running', { joined: [ROUTER_NETWORK, 'mvpb_snowglobe'] });
    await syncRouter({ dir: d, docker: retry.docker, wait: 0 });
    expect(retry.joined().sort()).toEqual([ROUTER_NETWORK, 'mvpa_snowglobe'].sort());
  });

  it('says so when the router is removed but its network is not, and not when the network was already gone', async () => {
    const d = dir();
    const said: string[] = [];
    const f = fakeDocker('running', { fails: ['network rm'] });
    await syncRouter({ dir: d, docker: f.docker, wait: 0, log: (m: string) => said.push(m) });
    expect(said[0]).toMatch(/Removed the name router, but not its network snowglobe-router: failed/);
    expect(said[1]).toBe('Removed the name router: no snowglobe is routed');
  });

  it('puts back the config the running router has when it cannot be brought in line, so a down run again still finds the snowglobe it dropped named there', async () => {
    const d = dir();
    writeRoute(d, A);
    writeRoute(d, B);
    const before = routerConfig([A, B]);
    writeFileSync(join(d, 'nginx.conf'), before);
    dropRoute(d, 'mvpb');
    const f = fakeDocker('running', { joined: [ROUTER_NETWORK, 'mvpa_snowglobe', 'mvpb_snowglobe'], fails: ['exec'] });
    await expect(syncRouter({ dir: d, docker: f.docker, wait: 0 })).rejects.toThrow(/docker exec/);
    // The router left mvpb's network but still runs by the config that names it; the file says the same.
    expect(readFileSync(join(d, 'nginx.conf'), 'utf8')).toBe(before);
    expect(routerConcerns({ dir: d, project: 'mvpb', docker: () => ({ status: 1 }) })).toBe(true);
    // Run again, with the reload working: the config is the routes' and mvpb is no longer named.
    const retry = fakeDocker('running', { joined: [ROUTER_NETWORK, 'mvpa_snowglobe'] });
    await syncRouter({ dir: d, docker: retry.docker, wait: 0 });
    expect(readFileSync(join(d, 'nginx.conf'), 'utf8')).toBe(routerConfig([A]));
    expect(routerConcerns({ dir: d, project: 'mvpb', docker: () => ({ status: 1 }) })).toBe(false);
  });

  it('has to do with a snowglobe when it has a route, is named in the config, or has the router joined to its network, and with no other', () => {
    const d = dir();
    // No router folder, or a router that never knew the snowglobe: no, and for the folder none, no docker call.
    const calls: string[][] = [];
    const net = (joined: string) => (args: string[]) => (calls.push(args), { status: 0, stdout: joined, stderr: '' });
    expect(routerConcerns({ dir: join(d, 'none'), project: 'mvpa', docker: net(`${ROUTER_CONTAINER} `) })).toBe(false);
    expect(calls).toEqual([]);
    writeRoute(d, B);
    writeFileSync(join(d, 'nginx.conf'), routerConfig([B]));
    expect(routerConcerns({ dir: d, project: 'mvpa', docker: net('mvpa-nginx-1 ') })).toBe(false);
    // Only the globe's network is asked about, not the router.
    expect(calls).toEqual([['network', 'inspect', 'mvpa_snowglobe', '-f', '{{range .Containers}}{{.Name}} {{end}}']]);
    // A route; the name in the config (a project whose name ends in another's is not it); the join.
    expect(routerConcerns({ dir: d, project: 'mvpb', docker: net('') })).toBe(true);
    dropRoute(d, 'mvpb');
    expect(routerConcerns({ dir: d, project: 'mvpb', docker: net('') })).toBe(true);
    expect(routerConcerns({ dir: d, project: 'vpb', docker: net('') })).toBe(false);
    expect(routerConcerns({ dir: d, project: 'mvpa', docker: net(`mvpa-nginx-1 ${ROUTER_CONTAINER} `) })).toBe(true);
    expect(routerConcerns({ dir: d, project: 'mvpa', docker: () => ({ status: 1, stdout: '', stderr: 'No such network' }) })).toBe(false);
  });

  it('refuses, under the lock and before any route is written, a router another up just made somewhere else; two ups at once with different settings leave one router', async () => {
    const d = dir();
    const f = fakeDocker('missing');
    const results = await Promise.allSettled([
      syncRouter({ dir: d, docker: f.docker, wait: 0, refuseElsewhere: true, change: () => writeRoute(d, A) }),
      syncRouter({ dir: d, docker: f.docker, wait: 0, refuseElsewhere: true, address: '127.0.0.4', port: 8443, change: () => writeRoute(d, B) }),
    ]);
    // Whichever got the lock first made the router; the other, wanting it elsewhere, was refused.
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    const refused = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(String(refused.reason.message)).toMatch(/the name router is running on 127\.0\.0\.1:443.*ask for 127\.0\.0\.4:8443/);
    expect(f.verbs().filter((v) => v === 'create')).toHaveLength(1);
    // The refused up wrote no route: one is routed, and the router joined one network.
    expect(readRoutes(d)).toHaveLength(1);
    expect(f.joined()).toHaveLength(2);
    // A router at the place wanted is not refused.
    const g = fakeDocker('running', { published: '127.0.0.4:8443', joined: [ROUTER_NETWORK] });
    await syncRouter({ dir: d, docker: g.docker, wait: 0, refuseElsewhere: true, address: '127.0.0.4', port: 8443, change: () => writeRoute(d, B) });
    expect(g.verbs()).toContain('exec');
  });

  it('runs the change under its lock, and leaves the router alone when nothing changed', async () => {
    const d = dir();
    const f = fakeDocker('running');
    await syncRouter({ dir: d, docker: f.docker, wait: 0, change: () => false });
    expect(f.calls).toEqual([]);
    // A change that throws (a domain refused) leaves the router as it was, and the lock free.
    const refused = syncRouter({ dir: d, docker: f.docker, wait: 0, change: () => { throw new Error('refused'); } });
    await expect(refused).rejects.toThrow();
    expect(f.calls).toEqual([]);
    await syncRouter({ dir: d, docker: f.docker, wait: 0, change: () => writeRoute(d, A) });
    expect(f.verbs()).toEqual(['inspect', 'network ls', 'network connect', 'exec']);
  });

  it('makes one router for two ups at once, with both routes and both networks', async () => {
    const d = dir();
    const f = fakeDocker('missing');
    await Promise.all([A, B].map((r) => syncRouter({ dir: d, docker: f.docker, wait: 0, change: () => writeRoute(d, r) })));
    expect(f.verbs().filter((v) => v === 'create')).toHaveLength(1);
    expect(readFileSync(join(d, 'nginx.conf'), 'utf8')).toBe(routerConfig([A, B]));
    expect(f.joined().sort()).toEqual([ROUTER_NETWORK, 'mvpa_snowglobe', 'mvpb_snowglobe'].sort());
  });

  it('refuses a running router that reads another folder: it would never see these routes', async () => {
    const d = dir();
    writeRoute(d, A);
    const joined = [ROUTER_NETWORK, 'mvpa_snowglobe'];
    const same = fakeDocker('running', { dir: d, joined });
    await syncRouter({ dir: d, docker: same.docker, wait: 0 });
    expect(same.verbs()).toEqual(['inspect', 'network ls', 'exec']);
    // The same folder through a link (a HOME reached by another path) is the same router.
    const link = join(dir(), 'link');
    symlinkSync(d, link);
    const linked = fakeDocker('running', { dir: link, joined });
    await syncRouter({ dir: d, docker: linked.docker, wait: 0 });
    expect(linked.verbs()).toEqual(['inspect', 'network ls', 'exec']);
    const other = fakeDocker('running', { dir: '/home/someone/.local/share/snowglobe/.router', joined });
    await expect(syncRouter({ dir: d, docker: other.docker, wait: 0 })).rejects.toThrow(/another HOME/);
    expect(other.verbs()).toEqual(['inspect']);
  });

  it('says where to look when the router does not stay up', async () => {
    const d = dir();
    writeRoute(d, A);
    const f = fakeDocker('missing', { stays: false });
    await expect(syncRouter({ dir: d, docker: f.docker, wait: 0 })).rejects.toThrow(/docker logs snowglobe-router/);
  });
});
