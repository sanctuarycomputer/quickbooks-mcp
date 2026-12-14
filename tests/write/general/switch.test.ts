// Sanctuary Computer (quickbooks-mcp-433): the general tools' own switch (contract 1.4 §24 General order step 1, docs/contracts/quickbooks.md
// in Stacksbot): optional, never categorize's file under another name, and on only with categorize's.
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, relative } from 'path';
import { loadWriteConfig } from '../../../src/clients/config.js';
import { generalOn } from '../../../src/write/general/path.js';
import { createKit } from '../../../src/write/kit.js';
import { createSwitch } from '../../../src/write/switch.js';
import { writeEnv } from '../write-rig.js';

let dir: string;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'qbo-general-switch-')));
  mkdirSync(join(dir, 'real'));
  symlinkSync(join(dir, 'real'), join(dir, 'linked'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const file = (...parts: string[]): string => {
  const path = join(dir, ...parts);
  writeFileSync(path, '');
  return path;
};
const load = (writeSwitch: string, general?: string) => loadWriteConfig(writeEnv({ QBO_WRITE_SWITCH: writeSwitch, QBO_GENERAL_WRITE_SWITCH: general }));
const REFUSED = new Error("refused to start: QBO_GENERAL_WRITE_SWITCH is QBO_WRITE_SWITCH's file");

describe('QBO_GENERAL_WRITE_SWITCH at start', () => {
  it('unset and empty are one: no general switch', () => {
    expect(load(file('write-enabled')).generalWriteSwitch).toBeNull();
    expect(load(file('write-enabled'), '').generalWriteSwitch).toBeNull();
  });

  it('another file is kept as given, there or not', () => {
    const write = file('write-enabled');
    expect(load(write, file('general-write-enabled')).generalWriteSwitch).toBe(join(dir, 'general-write-enabled'));
    expect(load(write, join(dir, 'linked', 'write-enabled')).generalWriteSwitch).toBe(join(dir, 'linked', 'write-enabled'));
  });

  it.each<[string, () => [string, string]]>([
    ['the same path', () => [file('write-enabled'), join(dir, 'write-enabled')]],
    ['the same path, with neither file there', () => [join(dir, 'write-enabled'), join(dir, 'write-enabled')]],
    [
      'a symlink to it',
      () => {
        const write = file('write-enabled');
        symlinkSync(write, join(dir, 'general-write-enabled'));
        return [write, join(dir, 'general-write-enabled')];
      },
    ],
    ['a missing file in a symlinked directory', () => [join(dir, 'real', 'write-enabled'), join(dir, 'linked', 'write-enabled')]],
    ['a path through `..`', () => [file('write-enabled'), `${dir}/real/../write-enabled`]],
    ['a relative path', () => [file('write-enabled'), relative(process.cwd(), join(dir, 'write-enabled'))]],
    ['one path through `..`, in a directory that is not there', () => ['/nowhere/write-enabled', '/nowhere/a/../write-enabled']],
    [
      'the file the write switch is a symlink to',
      () => {
        const general = file('general-write-enabled');
        symlinkSync(general, join(dir, 'write-enabled'));
        return [join(dir, 'write-enabled'), general];
      },
    ],
    ['a missing file the write switch names in a symlinked directory', () => [join(dir, 'linked', 'write-enabled'), join(dir, 'real', 'write-enabled')]],
    ['the path the write switch names through `..`, in a directory that is not there', () => ['/nowhere/a/../write-enabled', '/nowhere/write-enabled']],
  ])('refuses %s', (_name, paths) => {
    expect(() => load(...paths())).toThrow(REFUSED);
  });

  it('two paths in directories that are not there are compared by their absolute paths', () => {
    expect(load('/nowhere/a/write-enabled', '/nowhere/b/write-enabled').generalWriteSwitch).toBe('/nowhere/b/write-enabled');
  });
});

describe('generalOn', () => {
  const sw = () => createSwitch(createKit().fs);

  it('is on only with both files there', async () => {
    const [write, general] = [file('write-enabled'), file('general-write-enabled')];
    await expect(generalOn(sw(), load(write, general))).resolves.toBe(true);
    await expect(generalOn(sw(), load(write))).resolves.toBe(false);
    await expect(generalOn(sw(), load(write, ''))).resolves.toBe(false);
    await expect(generalOn(sw(), load(write, join(dir, 'missing')))).resolves.toBe(false);
    await expect(generalOn(sw(), load(join(dir, 'missing'), general))).resolves.toBe(false);
  });
});
