// bin/snowglobe.mjs version | --version | -v
//
// Prints "snowglobe <version>", the version in the package's own package.json, found from this
// module and not from the folder the command runs in. up prints the same line first, so a log
// says which snowglobe made it.

import { readFileSync } from 'node:fs';

export const command = {
  name: 'version',
  usage: 'version | --version | -v',
  options: {},
  positionals: [0, 0],
};

/** "snowglobe <version>". */
export function versionLine() {
  const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  return `snowglobe ${version}`;
}

export function run() {
  console.log(versionLine());
}
