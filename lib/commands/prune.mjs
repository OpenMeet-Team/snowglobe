// bin/snowglobe.mjs prune [--older <days>] [--yes]
//
// prune removes snowglobes nobody will bring up again: their containers, network and volumes
// (down -v) and then their state folder, which down alone never deletes. Test runs that name a
// snowglobe per run leave one behind each time, and snowglobe ls grows without end.
//
// It takes a snowglobe only when it is down, and one of these holds:
//   - the file that owned it is gone (ls shows "(gone)"): no `up <name>` can find it again;
//   - --older <days> was given and it was last used that many days ago or more.
// One that is up is never taken, nor one used in the last hour (an `up` that has rendered and not
// yet started a container looks down), nor any when Docker does not answer, since then none can be
// told from one that is running. "Last used" is the newest change to the state folder or to the
// files up writes in it.
//
// Without --yes it only lists what it would remove. With --yes it removes them one by one; one that
// fails is reported and the rest go on, and the exit code is 1. What goes with a snowglobe: every
// account, DID and record in it, its secrets and logins, its address and its app routes. The CA
// stays, so nothing has to be trusted again.
//
// SG_PROJECT is refused: it names one compose project for whichever snowglobe a command acts on,
// and prune acts on many, each under its own name.

import { spawnSync } from 'node:child_process';
import { existsSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, UsageError, guardProject, paths, stateRoot } from '../env.mjs';
import { ownerOf } from '../state.mjs';
import { down } from './down.mjs';
import { list, projectStatuses } from './ls.mjs';

export const command = {
  name: 'prune',
  usage: 'prune [--older <days>] [--yes]',
  options: { older: { type: 'string' }, yes: { type: 'boolean' } },
  positionals: [0, 0],
};

const DAY = 24 * 60 * 60 * 1000;
// An `up` under way has written its state and may not have a container running yet.
const FRESH = 60 * 60 * 1000;

/** When the snowglobe in `state` was last used, in ms: the newest change to the folder or to what up writes in it. */
export function lastUsed(root, state) {
  const p = paths(root, state);
  return Math.max(...[state, p.globe, p.compose, p.globeEnv, p.accounts, p.secrets, p.bind].filter((f) => existsSync(f)).map((f) => statSync(f).mtimeMs));
}

/**
 * The snowglobes prune would remove: [{ name, state, file, days, why }], by name. `older` is
 * --older's days, undefined when not given; `statuses` is projectStatuses()'s answer. Throws when
 * Docker did not answer or SG_PROJECT is set.
 */
export function candidates({ root = ROOT, env = process.env, statuses = projectStatuses(), older, now = Date.now() } = {}) {
  if (env.SG_PROJECT) throw new UsageError(`SG_PROJECT=${env.SG_PROJECT} names one compose project, and prune removes each snowglobe under its own name; unset it`);
  if (statuses === null) throw new Error('Docker did not answer, so a snowglobe that is running cannot be told from one that is not; start Docker, then run prune again');
  const base = stateRoot(env);
  return list({ root, env, statuses })
    .filter((row) => row.state === 'down')
    .map((row) => {
      const state = join(base, row.name);
      const owner = ownerOf(state);
      const age = now - lastUsed(root, state);
      const days = Math.floor(age / DAY);
      const gone = owner !== '' && !existsSync(owner);
      const old = older !== undefined && age >= older * DAY;
      const why = gone ? 'its file is gone' : old ? `not used for ${days} day${days === 1 ? '' : 's'}` : '';
      return { name: row.name, state, file: row.file, days, why: age < FRESH ? '' : why };
    })
    .filter((c) => c.why);
}

/**
 * Remove one snowglobe: its compose project with its volumes, then its state folder. A snowglobe
 * that was never rendered has no compose file for down to read, so its project (if Docker has one
 * by that name) is taken down by name alone. Throws when compose fails; the folder is then kept,
 * so the snowglobe is still listed and can be tried again.
 */
export async function remove({ name, state }, { root = ROOT, env = process.env, log = (m) => console.error(m) } = {}) {
  let status;
  if (existsSync(paths(root, state).compose)) status = await down({ volumes: true, name, root, env, log });
  else {
    const project = guardProject(env, name);
    const res = spawnSync('docker', ['compose', '-p', project, 'down', '-v', '--remove-orphans'], { stdio: 'inherit', env });
    if (res.error) throw res.error;
    status = res.status ?? 1;
  }
  if (status !== 0) throw new Error(`docker compose down -v failed for ${name} (exit ${status}); its state folder ${state} is kept`);
  rmSync(state, { recursive: true, force: true });
}

function olderDays(value) {
  if (value === undefined) return undefined;
  if (!/^[0-9]+$/.test(value)) throw new UsageError(`--older ${value} is not a number of days`);
  return Number(value);
}

export async function run({ values }, { out = (m) => console.log(m), log = (m) => console.error(m), removeOne = remove, ...opts } = {}) {
  const found = candidates({ ...opts, older: olderDays(values.older) });
  if (!found.length) {
    out(`Nothing to prune: no snowglobe is down with its file gone${values.older === undefined ? ' (--older <days> also takes ones not used for that long)' : ', or unused that long'}.`);
    return 0;
  }
  const head = { name: 'NAME', days: 'DAYS', why: 'WHY', file: 'FILE' };
  const rows = found.map((c) => ({ ...c, days: String(c.days) }));
  const cols = Object.keys(head);
  const width = Object.fromEntries(cols.map((c) => [c, Math.max(head[c].length, ...rows.map((r) => r[c].length))]));
  for (const r of [head, ...rows]) out(cols.map((c, i) => (i === cols.length - 1 ? r[c] : r[c].padEnd(width[c]))).join('  '));
  const count = `${found.length} snowglobe${found.length === 1 ? '' : 's'}`;
  if (!values.yes) {
    out(`\n${count} would be removed, with every account and record in them, their volumes and their state folders. To remove them: snowglobe prune${values.older === undefined ? '' : ` --older ${values.older}`} --yes`);
    return 0;
  }
  const failed = [];
  for (const c of found) {
    try {
      await removeOne(c, { root: opts.root, env: opts.env, log });
      log(`removed ${c.name}`);
    } catch (e) {
      failed.push(c.name);
      log(`${c.name}: ${e.message}`);
    }
  }
  out(`\nRemoved ${found.length - failed.length} of ${count}.${failed.length ? ` Not removed: ${failed.join(', ')}` : ''}`);
  return failed.length ? 1 : 0;
}
