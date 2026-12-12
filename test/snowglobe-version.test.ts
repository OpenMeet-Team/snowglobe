// snowglobe version, --version and -v: "snowglobe <version>" from the package's own package.json,
// found from the module and not from the folder it runs in. Run them alone with
// `npx vitest run snowglobe-version`. That up prints the same line first is in snowglobe-up.test.ts.
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = join(__dirname, '..');
const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
// From a folder that is not the checkout, with no package.json of its own.
const elsewhere = realpathSync(mkdtempSync(join(tmpdir(), 'snowglobe-version-')));
const sg = (...args: string[]) => spawnSync(process.execPath, [join(ROOT, 'bin/snowglobe.mjs'), ...args], { cwd: elsewhere, encoding: 'utf8', timeout: 20000 });

describe('snowglobe version', () => {
  it('prints snowglobe and the package\'s version for version, --version and -v, wherever it runs', () => {
    expect(version).toMatch(/^\d+\.\d+\.\d+/);
    for (const word of ['version', '--version', '-v']) {
      const res = sg(word);
      expect(res.status, word).toBe(0);
      expect(res.stdout, word).toBe(`snowglobe ${version}\n`);
      expect(res.stderr, word).toBe('');
    }
  });

  it('takes no other words, and a command\'s own -v is still its own', () => {
    for (const args of [['version', 'x'], ['--version', 'x'], ['-v', '--help']]) {
      const res = sg(...args);
      expect(res.status, args.join(' ')).toBe(2);
      expect(res.stdout).toBe('');
    }
    // down -v is read after the command's name: with no snowglobe.yml here down refuses for that, not as a usage mistake.
    expect(sg('down', '-v').status).not.toBe(2);
  });

  it('is in the usage text and the command table', () => {
    expect(sg('--help').stdout).toContain('snowglobe version | --version | -v');
    expect(readFileSync(join(ROOT, 'docs/snowglobe.md'), 'utf8')).toMatch(/^\| `version \\\| --version \\\| -v` \|/m);
  });
});
