// scripts/release-notes.mjs: the check the release workflow runs on a tag before it stages anything
// on npm, and the notes it gives the GitHub release. `npx vitest run snowglobe-release-notes`.

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
// @ts-ignore: a plain .mjs script, with no types
import { releaseNotes } from '../scripts/release-notes.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const changelog = ['# Changelog', '', 'Intro.', '', '## v1.2.3 (2026-01-02)', '', '- **One.** First line', '  and its second.', '- Two.', '', '## v1.2.2 (2026-01-01)', '', '- Older.', '', '## v1.2.1', ''].join('\n');

describe('release notes', () => {
  it('gives the section of the tagged version, and nothing of its neighbours', () => {
    expect(releaseNotes({ tag: 'v1.2.3', version: '1.2.3', changelog })).toBe('- **One.** First line\n  and its second.\n- Two.');
    expect(releaseNotes({ tag: 'v1.2.2', version: '1.2.2', changelog })).toBe('- Older.');
    expect(releaseNotes({ tag: 'v1.2.3', version: '1.2.3', changelog: changelog.replace(/\n/g, '\r\n') })).toBe('- **One.** First line\n  and its second.\n- Two.');
  });

  it('refuses a tag that is not the package\'s version', () => {
    expect(() => releaseNotes({ tag: 'v1.2.3', version: '1.2.4', changelog })).toThrow(/does not match package.json's version 1.2.4/);
  });

  it('refuses a prerelease, a tag with no v, and no tag', () => {
    for (const tag of ['v1.2.3-rc.1', '1.2.3', 'v1.2', '', undefined]) expect(() => releaseNotes({ tag, version: '1.2.3', changelog })).toThrow(/not v<major>.<minor>.<patch>/);
  });

  it('refuses a version with no section, or an empty one', () => {
    expect(() => releaseNotes({ tag: 'v1.3.0', version: '1.3.0', changelog })).toThrow(/no "## v1.3.0" section/);
    expect(() => releaseNotes({ tag: 'v1.2.1', version: '1.2.1', changelog })).toThrow(/section is empty/);
    // v1.2 is not taken for v1.2.3's section.
    expect(() => releaseNotes({ tag: 'v1.2.0', version: '1.2.0', changelog })).toThrow(/no "## v1.2.0" section/);
  });

  it('as a command, prints this checkout\'s own notes for its version and fails on another tag', () => {
    const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    const run = (tag: string) => spawnSync(process.execPath, [join(ROOT, 'scripts/release-notes.mjs'), tag], { encoding: 'utf8', windowsHide: true });
    const ok = run(`v${version}`);
    expect(ok.stderr).toBe('');
    expect(ok.status).toBe(0);
    expect(ok.stdout.trim().length).toBeGreaterThan(0);
    const bad = run('v0.0.0');
    expect(bad.status).toBe(1);
    expect(bad.stdout).toBe('');
    expect(bad.stderr).toMatch(/does not match/);
  });
});
