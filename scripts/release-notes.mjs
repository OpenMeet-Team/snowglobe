#!/usr/bin/env node
// Checks a release tag and prints that version's notes. The release workflow
// (.github/workflows/release.yml) runs it before anything is published, so a tag that does not
// match the package, or a version with no CHANGELOG entry, stops the release.
//
//   node scripts/release-notes.mjs v0.10.1
//
// It prints the body of the CHANGELOG section "## v0.10.1 (...)" and exits 0. It exits 1 with a
// reason when the tag is not v<major>.<minor>.<patch>, differs from package.json's version, or has
// no section with text in it.

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The notes for `tag`, or an Error saying why this tag cannot be released. */
export function releaseNotes({ tag, version, changelog }) {
  // A prerelease (v1.0.0-rc.1) would be staged under npm's `latest` tag, so it is refused here.
  if (!/^v\d+\.\d+\.\d+$/.test(tag ?? '')) throw new Error(`The tag ${JSON.stringify(tag)} is not v<major>.<minor>.<patch>; this workflow does not release prereleases.`);
  if (tag !== `v${version}`) throw new Error(`The tag ${tag} does not match package.json's version ${version}.`);
  const lines = changelog.split(/\r?\n/);
  const start = lines.findIndex((l) => l === `## ${tag}` || l.startsWith(`## ${tag} `));
  if (start < 0) throw new Error(`CHANGELOG.md has no "## ${tag}" section.`);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => l.startsWith('## '));
  const body = (end < 0 ? rest : rest.slice(0, end)).join('\n').trim();
  if (!body) throw new Error(`CHANGELOG.md's "## ${tag}" section is empty.`);
  return body;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  try {
    console.log(
      releaseNotes({
        tag: process.argv[2],
        version: JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version,
        changelog: readFileSync(join(root, 'CHANGELOG.md'), 'utf8'),
      }),
    );
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
