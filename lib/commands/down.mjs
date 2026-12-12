// bin/snowglobe.mjs down [<file> | <name>] [-f <file>] [-v]
//
// down stops the compose project of the snowglobe in this folder (or above, see lib/state.mjs;
// SG_PROJECT if set), or of the one it is pointed at: a file (<file> or -f <file>), or a name
// from snowglobe ls, which works even when the file that owned it is gone, on the globe up last rendered (globe/ in its state folder), and a service an
// earlier render ran and this one does not with it.
//   -v  also drop the project's volumes: every account, DID and record is gone. The PLC's
//       database is a named volume, so without -v the DIDs survive with the PDSes.
//
// The state folder is never deleted. After -v, the next up starts over: the base init reseeds
// alice and bob and rewrites accounts.env from scratch, dropping the logins the tools wrote there
// (their accounts are gone too), and the lexicon authority is made again. The fixed secrets an
// older snowglobe kept for its data (secrets.env) are dropped with it, so up makes random ones. The CA, the leaf and
// the app routes stay either way. The project is guarded as up guards it. First the name router
// stops routing to it and leaves its network, and is removed when no snowglobe is left to route
// (lib/router.mjs); then compose takes the project down.

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, dc, dropLegacySecrets, guardProject, routerAddress, routerPort } from '../env.mjs';
import { dropRoute, routerConcerns, routerDir, syncRouter } from '../router.mjs';
import { byName, pointedAt, session } from '../state.mjs';

export const command = {
  name: 'down',
  usage: 'down [<file> | <name>] [-f <file>] [-v]',
  options: { volumes: { type: 'boolean', short: 'v' }, file: { type: 'string', short: 'f' } },
  positionals: [0, 1],
};

export function run({ values, positionals: [word] }) {
  return down({ volumes: values.volumes, ...pointedAt({ file: values.file, word }) });
}

// Where a router that down has to make again is published: what the settings say (127.0.0.1:443 by
// default). A bad setting is not down's to refuse; the default stands.
function routerSettings(root, env) {
  try {
    return { address: routerAddress({ root, env }), port: routerPort({ root, env }) };
  } catch {
    return {};
  }
}

export async function down({ volumes = false, file, name, root = ROOT, env = process.env, log = (m) => console.error(m) } = {}) {
  // The shared devnet is refused before anything is looked up, even by a file that is not there.
  if (env.SG_PROJECT) guardProject(env);
  const found = name ? byName(name, { env }) : session({ file, env });
  const project = guardProject(env, found.name);
  // Only a snowglobe the router has to do with touches it (routerConcerns): one it routes to, or one
  // whose down failed part way, which leaves the router still joined to its network or still loaded
  // with its name. The route is dropped under the router's lock; when another down got there first,
  // the router is already in line. This comes before compose, which cannot remove the snowglobe's
  // network while the router is joined to it. When it fails, the snowglobe is taken down all the same,
  // and then the failure is reported. A down of any other snowglobe never takes the lock, and a router
  // from 0.9.1 or earlier is left as it is (routerLegacy).
  const rdir = routerDir(env);
  const route = join(rdir, 'routes', project);
  const routed = existsSync(route);
  let unrouted = null;
  if (routerConcerns({ dir: rdir, project, env }))
    unrouted = await syncRouter({
      dir: rdir,
      env,
      log,
      ...routerSettings(root, env),
      change: () => {
        dropRoute(rdir, project);
        return true;
      },
    }).then(
      () => null,
      (e) => (e instanceof Error ? e : new Error(`the name router: ${e}`)),
    );
  const res = dc(project, ['down', '--remove-orphans', ...(volumes ? ['-v'] : [])], { root, state: found.state, env });
  if (res.error) {
    if (unrouted) log(`The name router failed too: ${unrouted.message}`);
    throw res.error;
  }
  // The data the fixed secrets were kept for is gone only once compose says it removed it.
  if (volumes && res.status === 0) dropLegacySecrets({ root, state: found.state });
  // Compose failed after the route was dropped: whatever still runs is not reached by name.
  if (res.status !== 0 && routed && !existsSync(route))
    log(`${found.name} may still be running, and the name router no longer routes to it; snowglobe down it again, or up it to route it again`);
  if (unrouted) throw unrouted;
  return res.status ?? 1;
}
