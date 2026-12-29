// snowglobe prune (lib/commands/prune.mjs): which snowglobes it takes, that it only lists without
// --yes, and that one failure does not stop the rest. No Docker needed: compose's statuses are
// given, and the removal is a stand-in. Run them alone with `npx vitest run snowglobe-prune`.
import { afterAll, describe, it, expect } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// @ts-expect-error: a plain .mjs module, without types
import { candidates, remove, run } from '../lib/commands/prune.mjs';

const NOW = Date.UTC(2026, 11, 29);
const DAY = 24 * 60 * 60 * 1000;
const made: string[] = [];
afterAll(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

// A state root with snowglobes in it: { name: { days, owner } }, owner 'here' (a file that exists),
// 'gone' or 'none'. Every file in a state folder is dated `days` before NOW.
function box(globes: Record<string, { days: number; owner?: 'here' | 'gone' | 'none' }>) {
  const r = mkdtempSync(join(tmpdir(), 'snowglobe-prune-'));
  made.push(r);
  const base = join(r, 'sg');
  mkdirSync(join(base, 'snowglobe/ca'), { recursive: true });
  for (const [name, { days, owner = 'here' }] of Object.entries(globes)) {
    const state = join(base, 'snowglobe', name);
    mkdirSync(join(state, 'globe'), { recursive: true });
    const file = join(r, `${name}.yml`);
    if (owner === 'here') writeFileSync(file, `globe: ${name}\n`);
    if (owner !== 'none') writeFileSync(join(state, 'owner'), `${file}\n`);
    writeFileSync(join(state, 'globe/compose.yml'), 'services: {}\n');
    const at = new Date(NOW - days * DAY);
    for (const f of ['globe/compose.yml', 'owner', 'globe', '.']) if (existsSync(join(state, f))) utimesSync(join(state, f), at, at);
  }
  return { r, env: { XDG_DATA_HOME: base }, state: (name: string) => join(base, 'snowglobe', name) };
}

const names = (found: { name: string }[]) => found.map((c) => c.name);

describe('prune: which snowglobes it takes', () => {
  it('takes one that is down with its file gone, and leaves one that is up or still has its file', () => {
    const b = box({ gone: { days: 3, owner: 'gone' }, goneup: { days: 3, owner: 'gone' }, kept: { days: 300 }, unowned: { days: 300, owner: 'none' } });
    const statuses = new Map([['goneup', 'running(4)'], ['gone', 'exited(2)']]);
    const found = candidates({ root: b.r, env: b.env, statuses, now: NOW });
    expect(names(found)).toEqual(['gone']);
    expect(found[0]).toMatchObject({ days: 3, why: 'its file is gone', state: b.state('gone') });
  });

  it('with --older takes one not used for that many days, whoever owns it', () => {
    const b = box({ old: { days: 10 }, edge: { days: 7 }, recent: { days: 6 }, unowned: { days: 30, owner: 'none' }, oldup: { days: 30 } });
    const found = candidates({ root: b.r, env: b.env, statuses: new Map([['oldup', 'running(1)']]), older: 7, now: NOW });
    expect(names(found)).toEqual(['edge', 'old', 'unowned']);
    expect(found[1].why).toBe('not used for 10 days');
  });

  it('leaves one used in the last hour, which an up under way looks like', () => {
    const b = box({ fresh: { days: 0, owner: 'gone' }, freshold: { days: 0 } });
    expect(candidates({ root: b.r, env: b.env, statuses: new Map(), older: 0, now: NOW + 60 * 1000 })).toEqual([]);
    expect(names(candidates({ root: b.r, env: b.env, statuses: new Map(), older: 0, now: NOW + 2 * 60 * 60 * 1000 }))).toEqual(['fresh', 'freshold']);
  });

  it('refuses when Docker does not answer, and under SG_PROJECT', () => {
    const b = box({ gone: { days: 3, owner: 'gone' } });
    expect(() => candidates({ root: b.r, env: b.env, statuses: null, now: NOW })).toThrow(/Docker did not answer/);
    expect(() => candidates({ root: b.r, env: { ...b.env, SG_PROJECT: 'x' }, statuses: new Map(), now: NOW })).toThrow(/SG_PROJECT=x/);
  });
});

describe('prune: the command', () => {
  const quiet = () => {
    const lines: string[] = [];
    return { lines, out: (m: string) => lines.push(m), log: (m: string) => lines.push(m) };
  };

  it('only lists without --yes', async () => {
    const b = box({ gone: { days: 3, owner: 'gone' } });
    const q = quiet();
    const removed: string[] = [];
    const code = await run({ values: {} }, { root: b.r, env: b.env, statuses: new Map(), now: NOW, ...q, removeOne: (c: { name: string }) => removed.push(c.name) });
    expect(code).toBe(0);
    expect(removed).toEqual([]);
    expect(q.lines[0].split(/\s+/)).toEqual(['NAME', 'DAYS', 'WHY', 'FILE']);
    expect(q.lines[1]).toMatch(/^gone\s+3\s+its file is gone\s+.*\(gone\)$/);
    expect(q.lines.at(-1)).toContain('snowglobe prune --yes');
    expect(existsSync(b.state('gone'))).toBe(true);
  });

  it('with --yes removes each, goes on past one that fails, and exits 1 for it', async () => {
    const b = box({ a: { days: 9 }, b: { days: 9 }, c: { days: 9 } });
    const q = quiet();
    const removed: string[] = [];
    const removeOne = (c: { name: string }) => {
      if (c.name === 'b') throw new Error('compose said no');
      removed.push(c.name);
    };
    const code = await run({ values: { older: '7', yes: true } }, { root: b.r, env: b.env, statuses: new Map(), now: NOW, ...q, removeOne });
    expect(code).toBe(1);
    expect(removed).toEqual(['a', 'c']);
    expect(q.lines).toContain('b: compose said no');
    expect(q.lines.at(-1)).toBe('\nRemoved 2 of 3 snowglobes. Not removed: b');
  });

  it('says so when there is nothing to prune, and refuses a --older that is not a number', async () => {
    const b = box({ kept: { days: 2 } });
    const q = quiet();
    expect(await run({ values: {} }, { root: b.r, env: b.env, statuses: new Map(), now: NOW, ...q })).toBe(0);
    expect(q.lines[0]).toMatch(/^Nothing to prune/);
    await expect(run({ values: { older: 'week' } }, { root: b.r, env: b.env, statuses: new Map(), now: NOW, ...q })).rejects.toThrow(/--older week is not a number of days/);
  });

  it('keeps the state folder when taking the project down fails', async () => {
    const b = box({ gone: { days: 3, owner: 'gone' } });
    // No docker on this PATH: compose cannot run, so down fails.
    const env = { ...b.env, PATH: join(b.r, 'no-bin'), Path: join(b.r, 'no-bin') };
    await expect(remove({ name: 'gone', state: b.state('gone') }, { root: b.r, env, log: () => {} })).rejects.toThrow();
    expect(existsSync(b.state('gone'))).toBe(true);
  });
});
