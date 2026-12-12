// The name router: one per machine, in front of every local snowglobe on it.
//
// Each snowglobe has a domain of its own (<globe>.local.snowglobe.at unless its file names one),
// and public DNS answers every name under local.snowglobe.at, at any depth, with 127.0.0.1. The
// router is published there on port 443, reads the name a TLS connection asks for (SNI) and passes
// the connection, still encrypted, to the nginx of the snowglobe whose domain the name is under.
// Each snowglobe's nginx keeps serving its own certificate. So a browser reaches every snowglobe at
// once by name, and a handle made at any time resolves, with nothing to map: as on a hosted globe,
// where the cluster's Gateway routes by name.
//
// It is a stock nginx (the image each snowglobe's nginx runs) in an ordinary container named
// snowglobe-router: port 443 published on 127.0.0.1, on a network of its own (snowglobe-router,
// which snowglobe puts nothing else on), and joined to the compose network of each snowglobe it
// routes, where it reaches that snowglobe's nginx by container name. So a container in one
// snowglobe reaches another's nginx through it, by name, as a browser does: snowglobes on one
// machine are not kept apart. Since it needs only a published port,
// it works wherever one does, Docker Desktop included, whose host network is Docker's own VM and
// not this machine. Its folder is ~/.local/share/snowglobe/.router whatever XDG_DATA_HOME says,
// because the container serves the whole machine: a snowglobe kept in another state folder (a
// test's copy, say) is routed by the same router. In the folder: nginx.conf, written from routes/,
// one file per compose project it routes ("<domain> <globe>"); compose project names are what is
// unique on a machine. up writes a snowglobe's route and down removes it, each under the router's lock, then
// brings the container in line (syncRouter): its config, and the networks it is joined to. down
// does that before compose removes the snowglobe's network, which Docker refuses while the router
// is joined to it.
// The longest domain wins, so a snowglobe still on the shared local.snowglobe.at keeps working
// beside ones under it. A name under no routed domain is closed. It runs on Linux, WSL 2 with
// Docker Desktop's engine included, not on macOS yet (routerRuns in lib/env.mjs); SG_ROUTER=off turns
// it off. It is published on 127.0.0.1:443, where public DNS sends every name. One router serves the
// machine (its container name is fixed). SG_ROUTER_ADDRESS and SG_ROUTER_PORT say where it is made,
// when 127.0.0.1:443 is taken; they apply only when it is made (a router that runs is never moved:
// up refuses, routerElsewhere), so set them for every snowglobe command alike.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { ROUTER_ADDRESS, ROUTER_PORT, withLock } from './env.mjs';
import { NETWORK } from './render.mjs';

export const ROUTER_CONTAINER = 'snowglobe-router';
// The router's own network: it publishes 443 from this one, which no other container is on. The
// snowglobes' networks are joined only once the router is running, never before it starts: Docker
// Desktop (4.101, engine 29) stopped answering on the published port once a network the router
// had started on was left, with the router up and routing the others, so taking the first
// snowglobe down cut every other. A network joined while it runs can be left safely.
export const ROUTER_NETWORK = 'snowglobe-router';
// How long a connection through the router may sit idle, in nginx's units. nginx's default is 10
// minutes, which would cut an idle websocket (a Jetstream feed on a quiet network, an app's
// socket) mid-session. Each snowglobe's own nginx lets a websocket idle for the same day, at the
// websocket locations of its globe.conf (lib/render.mjs), so neither hop decides before the other:
// a day, longer than a working session. A connection that is gone is closed by its end, not by this.
export const ROUTER_IDLE_TIMEOUT = '24h';
// The label on the router and its network.
const LABEL = 'snowglobe.router=1';
// The image each snowglobe's own nginx runs (lib/render.mjs), so the router pulls nothing new.
export const ROUTER_IMAGE = 'nginx:1.30-alpine';
// Where the router's folder is mounted in its container. A folder, not the file: up and down
// replace nginx.conf by renaming over it, and a file mount would keep the old one.
const MOUNT = '/etc/snowglobe-router';

/** The router's folder: a dot folder beside the default state folders, so no snowglobe can be named for it. */
export const routerDir = (env = process.env) => join(env.HOME || homedir(), '.local', 'share', 'snowglobe', '.router');

/** The compose network of the project `project`, which the router joins to reach that snowglobe's nginx. */
export const globeNetwork = (project) => `${project}_${NETWORK}`;

// That snowglobe's nginx, by the name compose gives its one container, which is unique on the
// machine where the service name nginx is not: the router is on every snowglobe's network at once.
const globeNginx = (project) => `${project}-nginx-1:443`;

// "<domain> <globe>"; files from before the address was dropped, "<domain> <address> <globe>", read too.
const ROUTE_RE = /^([a-z0-9.-]+) (?:127\.[0-9]+\.[0-9]+\.[0-9]+ )?([a-z0-9]+)$/;

/**
 * The routes in `dir`: [{ project, domain, globe }], by project. A file that does not read as
 * one is skipped, and so is one removed while they are read (ls reads them without the lock).
 */
export function readRoutes(dir) {
  const routes = join(dir, 'routes');
  if (!existsSync(routes)) return [];
  return readdirSync(routes)
    .filter((f) => !f.startsWith('.'))
    .sort()
    .flatMap((project) => {
      let text;
      try {
        text = readFileSync(join(routes, project), 'utf8');
      } catch (e) {
        if (e.code === 'ENOENT' || e.code === 'EISDIR') return [];
        throw e;
      }
      const m = text.trim().match(ROUTE_RE);
      return m ? [{ project, domain: m[1], globe: m[2] }] : [];
    });
}

// Written aside and renamed, so nginx never reads half a file. The file aside is a dot file, which
// readRoutes skips, so a write that stops half way leaves no second route.
function put(file, text) {
  const aside = join(dirname(file), `.${basename(file)}.tmp.${process.pid}`);
  writeFileSync(aside, text);
  renameSync(aside, file);
}

/**
 * Why `up` cannot use SG_ROUTER_ADDRESS and SG_ROUTER_PORT now, or '': a router that works is
 * running somewhere else. It is not moved (that would cut every snowglobe's names, and fail half
 * way if the new place is taken), so `up` is refused and the router left as it is. `docker` and
 * `now` are as syncRouter's and routerState's.
 */
export function routerElsewhere({ address, port, docker = dockerCli(process.env), now = routerState(docker) }) {
  const want = `${address}:${port}`;
  if (now.state !== 'running' || now.mode !== ROUTER_NETWORK || !now.published || now.published === want) return '';
  return `the name router is running on ${now.published}, and SG_ROUTER_ADDRESS and SG_ROUTER_PORT ask for ${want}. A router is not moved while a snowglobe is routed: take every snowglobe down (the router goes with the last one), then run snowglobe up again with the setting; or set them as they were`;
}

/**
 * Why `up` refuses to go on, or '': a name router from snowglobe 0.9.1 or earlier, made on the
 * host's network (any container named snowglobe-router that is not on the router's own network).
 * `up` does not replace it: those versions' `down` removes the router with the last route, so
 * taking every snowglobe down with that version first leaves none. `down` leaves it alone.
 */
export function routerLegacy({ docker = dockerCli(process.env), now = routerState(docker) } = {}) {
  if (now.state === 'missing' || now.mode === ROUTER_NETWORK) return '';
  return `A name router from snowglobe 0.9.1 or earlier is still running. Take every snowglobe down with that version first, or run \`docker rm -f ${ROUTER_CONTAINER}\`, then run up again.`;
}

/** Route `domain` and every name under it to the nginx of the compose project `project` (the snowglobe `globe`). */
export function writeRoute(dir, { project, domain, globe }) {
  mkdirSync(join(dir, 'routes'), { recursive: true });
  put(join(dir, 'routes', project), `${domain} ${globe}\n`);
}

/** Stop routing to the compose project `project`. Returns whether it had a route. */
export function dropRoute(dir, project) {
  const file = join(dir, 'routes', project);
  if (!existsSync(file)) return false;
  unlinkSync(file);
  return true;
}

/**
 * Write `route` ({ project, domain, globe }) in `dir`, unless another project's route at the
 * same domain is up (`isUp(project)`): that route is returned and nothing is written. Another's
 * route there whose project is not up was left by a snowglobe stopped without snowglobe down; it is
 * dropped, since nginx refuses the whole config with two routes at one domain. Returns null once
 * written. Run it under the router's lock, as syncRouter's `change`.
 */
export function claimDomain(dir, route, isUp, log = () => {}) {
  const others = readRoutes(dir).filter((r) => r.project !== route.project && r.domain === route.domain);
  const live = others.find((r) => isUp(r.project));
  if (live) return live;
  for (const r of others) {
    dropRoute(dir, r.project);
    log(`Dropped the route ${r.globe} (compose project ${r.project}) left at ${r.domain}: it is not up`);
  }
  writeRoute(dir, route);
  return null;
}

/**
 * The router's nginx.conf for `routes`: a domain and every name under it (nginx's ".domain" form)
 * to that snowglobe's nginx on 443, the longest domain first (nginx prefers it whatever the order).
 */
export function routerConfig(routes) {
  const map = [...routes]
    .sort((a, b) => b.domain.length - a.domain.length || a.domain.localeCompare(b.domain))
    .map((r) => `    .${r.domain} ${globeNginx(r.project)};  # ${r.globe}`);
  return [
    '# The snowglobe name router (lib/router.mjs). Written by snowglobe up and down from routes/; edits are lost.',
    'worker_processes 1;',
    'events { worker_connections 1024; }',
    'stream {',
    // Docker's DNS, which answers the container names on the networks the router is joined to.
    // Asked when a connection comes and kept 10 s, so a snowglobe's nginx made again is found.
    '  resolver 127.0.0.11 valid=10s ipv6=off;',
    '  map $ssl_preread_server_name $snowglobe {',
    '    hostnames;',
    ...map,
    // A name under no routed domain: nothing listens there, so the connection is closed.
    '    default unix:/run/snowglobe-router-none.sock;',
    '  }',
    '  server {',
    // In its own container; Docker publishes it on the router's address and port (sync).
    '    listen 443;',
    '    ssl_preread on;',
    `    proxy_timeout ${ROUTER_IDLE_TIMEOUT};`,
    '    proxy_pass $snowglobe;',
    '  }',
    '}',
    '',
  ].join('\n');
}

const dockerCli = (env) => (args) => spawnSync('docker', args, { encoding: 'utf8', env });

/**
 * The router container: { state: 'running' | 'stopped' | 'missing', dir, mode, networks, published }:
 * dir is the folder it reads ('' when Docker does not say), mode the network it was made on ('host'
 * for one made before it was an ordinary container), networks those it is joined to, published the
 * "address:port" it publishes 443 on ('' when Docker does not say). `docker` runs a docker command
 * (spawnSync's result).
 */
export function routerState(docker = dockerCli(process.env)) {
  // --type: the router's network has the same name.
  const res = docker([
    'inspect', '--type', 'container', '-f',
    `{{.State.Running}}|{{range .Mounts}}{{if eq .Destination "${MOUNT}"}}{{.Source}}{{end}}{{end}}|{{.HostConfig.NetworkMode}}|{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}|{{range $b := index .HostConfig.PortBindings "443/tcp"}}{{$b.HostIp}}:{{$b.HostPort}}{{end}}`,
    ROUTER_CONTAINER,
  ]);
  if (res.error || res.status !== 0) return { state: 'missing', dir: '', mode: '', networks: [], published: '' };
  const [running = '', dir = '', mode = '', networks = '', published = ''] = (res.stdout ?? '').trim().split('|');
  return { state: running === 'true' ? 'running' : running === 'false' ? 'stopped' : 'missing', dir, mode, networks: networks.split(' ').filter(Boolean), published };
}

// The same folder, though the two may be spelled differently (a HOME reached through a link).
// Docker reports a mount's folder as it was given; one this machine cannot see is compared as text.
export function sameFolder(a, b) {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return a === b;
  }
}

/**
 * Whether the router has anything to do with the compose project `project`, so a `down` of it
 * brings the router in line, and a `down` of any other snowglobe leaves the router alone: the
 * project has a route, or the config the router loaded names its nginx (a down whose reload failed
 * leaves the route gone and the old config on disk), or the router is joined to its network (a
 * down that failed to leave it). Asked of files, then of the project's network, never of the router.
 */
export function routerConcerns({ dir, project, env = process.env, docker = dockerCli(env) }) {
  if (!existsSync(dir)) return false;
  if (existsSync(join(dir, 'routes', project))) return true;
  const conf = join(dir, 'nginx.conf');
  if (existsSync(conf) && readFileSync(conf, 'utf8').includes(` ${globeNginx(project)};`)) return true;
  const res = docker(['network', 'inspect', globeNetwork(project), '-f', '{{range .Containers}}{{.Name}} {{end}}']);
  return !res.error && res.status === 0 && (res.stdout ?? '').split(/\s+/).includes(ROUTER_CONTAINER);
}

/**
 * Bring the router in line with the routes in `dir`: write nginx.conf, join the network of each
 * snowglobe routed and leave the others, and reload a running router or make it; with no routes
 * left, remove it and its network. A router that reads another folder (started under another
 * HOME) is refused, since it would never see these routes.
 * `change`, run first under the same lock, changes the routes (claimDomain, dropRoute); when it
 * returns false nothing changed and the router is left as it is. `docker` runs a docker command
 * (spawnSync's result); `wait` is how long a router just started gets before it is checked.
 * `address` and `port` are where a router that has to be made is published (default 127.0.0.1:443;
 * up and down pass what the settings say). A router that runs is kept where it is, never moved.
 * `refuseElsewhere` (up's) makes a router from 0.9.1 or earlier (routerLegacy), or one already
 * running somewhere other than `address`:`port`, an error, asked under the lock before `change`
 * writes a route: a router another up just made is not joined by one that wants it elsewhere. A
 * router from 0.9.1 or earlier is left as it is by down (syncRouter with no refusal).
 */
export async function syncRouter({ dir = routerDir(), env = process.env, docker = dockerCli(env), log = () => {}, wait = 1000, change = () => true, address = ROUTER_ADDRESS, port = ROUTER_PORT, refuseElsewhere = false } = {}) {
  // Two ups at once would both make the router, or one would write a config without the other's
  // route, or both take one domain; one at a time, under a lock in the router's folder.
  return withLock(
    join(dir, '.lock'),
    async () => {
      if (refuseElsewhere) {
        const now = routerState(docker);
        const refused = routerLegacy({ now }) || routerElsewhere({ address, port, now });
        if (refused) throw new Error(refused);
      }
      if ((await change()) !== false) await sync({ dir, docker, log, wait, address, port });
    },
    { doing: 'updating the name router' },
  );
}

async function sync({ dir, docker, log, wait, address, port }) {
  const routes = readRoutes(dir);
  const now = routerState(docker);
  // Where a router made now is published; one that runs stays where it is.
  const want = `${address}:${port}`;
  if (now.state !== 'missing' && now.dir && !sameFolder(now.dir, dir))
    throw new Error(`the name router on this machine reads ${now.dir}, not ${dir} (it was started under another HOME); bring snowglobes up under that one, or docker rm -f ${ROUTER_CONTAINER} once none of its snowglobes is up`);
  const held =
    ` Something else may hold ${want}: a snowglobe made before 0.5.0 that kept that address (snowglobe down it, and up it again to move it), ` +
    "or an editor forwarding a dev container's port 443 to this machine.";
  const must = (args, more = '') => {
    const res = docker(args);
    if (res.error) throw res.error;
    if (res.status !== 0) throw new Error(`docker ${args.slice(0, 2).join(' ')} for the name router failed: ${(res.stderr ?? '').trim()}${more}`);
    return res;
  };
  if (!routes.length) {
    if (now.state !== 'missing') {
      must(['rm', '-f', ROUTER_CONTAINER]);
      // Its network goes with it; a failure is said, since a network left would be found by the next up.
      const rm = docker(['network', 'rm', ROUTER_NETWORK]);
      if (rm.error || (rm.status !== 0 && !/not found|no such/i.test(rm.stderr ?? ''))) log(`Removed the name router, but not its network ${ROUTER_NETWORK}: ${rm.error?.message ?? (rm.stderr ?? '').trim()}`);
      log('Removed the name router: no snowglobe is routed');
    }
    return;
  }
  // A router from 0.9.1 or earlier is left as it is (up has refused before this, routerLegacy).
  if (routerLegacy({ now })) return;
  mkdirSync(dir, { recursive: true });
  const conf = join(dir, 'nginx.conf');
  // Until the router has loaded a config, the one on disk is the one it runs by: kept to be put back
  // if the running router cannot be brought in line, so that down, run again, still finds the snowglobe it
  // dropped named there (routerConcerns).
  const before = existsSync(conf) ? readFileSync(conf, 'utf8') : null;
  put(conf, routerConfig(routes));
  const there = new Set((must(['network', 'ls', '--format', '{{.Name}}']).stdout ?? '').split('\n').filter(Boolean));
  // Only a running router is kept, wherever it is published. A stopped one is made again, since it
  // may still be joined to a snowglobe's network that is gone, and Docker would not start it.
  const keep = now.state === 'running' && now.mode === ROUTER_NETWORK;
  if (!keep) {
    if (now.state !== 'missing') must(['rm', '-f', ROUTER_CONTAINER]);
    if (!there.has(ROUTER_NETWORK)) must(['network', 'create', '--label', LABEL, ROUTER_NETWORK]);
    must([
      'create', '--name', ROUTER_CONTAINER, '--label', LABEL, '--restart', 'unless-stopped',
      '--network', ROUTER_NETWORK, '-p', `${want}:443`, '-v', `${dir}:${MOUNT}:ro`,
      ROUTER_IMAGE, 'nginx', '-g', 'daemon off;', '-c', `${MOUNT}/nginx.conf`,
    ]);
  }
  const joined = keep ? now.networks : [ROUTER_NETWORK];
  const wanted = new Set(routes.map((r) => globeNetwork(r.project)));
  // Joined before the reload, so the new routes' names resolve once it has them.
  const joinNetworks = () => {
    for (const r of routes) {
      const net = globeNetwork(r.project);
      if (joined.includes(net)) continue;
      if (there.has(net)) {
        must(['network', 'connect', net, ROUTER_CONTAINER]);
        joined.push(net);
      } else log(`The name router cannot reach ${r.globe} (compose project ${r.project}): its network ${net} is not there, so it is not up; snowglobe up starts it`);
    }
  };
  if (keep) {
    try {
      // Left first, before any join or the reload, so a failure further on cannot keep the router on
      // a network compose is about to remove. Until the reload, a connection for a name the old
      // config still routes there finds no nginx and is closed, as it would be once the route is gone.
      for (const n of [...joined]) if (n !== ROUTER_NETWORK && !wanted.has(n)) must(['network', 'disconnect', n, ROUTER_CONTAINER]);
      joined.splice(0, joined.length, ...joined.filter((n) => n === ROUTER_NETWORK || wanted.has(n)));
      joinNetworks();
      // With -c the reload reads this config before it signals, and fails when nginx would refuse it.
      // Without it, it reads the image's own config and says nothing, while the router keeps the old routes.
      must(['exec', ROUTER_CONTAINER, 'nginx', '-s', 'reload', '-c', `${MOUNT}/nginx.conf`]);
    } catch (e) {
      // The router still runs by the config it had.
      if (before !== null) put(conf, before);
      throw e;
    }
    return;
  }
  must(['start', ROUTER_CONTAINER], held);
  // nginx that cannot read its config exits at once; give it a moment, then look.
  await sleep(wait);
  if (routerState(docker).state !== 'running') throw new Error(`the name router did not stay up (docker logs ${ROUTER_CONTAINER} says why).${held}`);
  // It looks each name up when a connection comes, so the networks joined now are found at once.
  joinNetworks();
  log(`Started the name router on ${want}`);
}
