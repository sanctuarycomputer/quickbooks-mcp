// Sanctuary Computer (quickbooks-mcp-433): the docs name the general write tool, its switch and the files its entities are in (A7.2).
import { describe, expect, it } from '@jest/globals';
import { existsSync, readdirSync, readFileSync } from 'fs';
import { REAL_FAMILIES } from '../../../src/write/general/registry.js';

const ROOT = new URL('../../../', import.meta.url);
const read = (file: string): string => readFileSync(new URL(file, ROOT), 'utf8').replace(/\r\n/g, '\n');
/** The whole name: `qbo_write_check` isn't `qbo_write`. */
const names = (text: string, name: string): boolean => new RegExp(`\\b${name}\\b`).test(text);

/** A family's file is the one that writes its names out, for start to check. */
const GENERAL = 'src/write/general/';
const FAMILIES = readdirSync(new URL(GENERAL, ROOT), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map(({ name }) => `${GENERAL}${name}/index.ts`)
  .filter((file) => existsSync(new URL(file, ROOT)) && /^export const (TOOL_)?NAMES\b/m.test(read(file)));

describe('the docs on general writes (A7.2)', () => {
  it.each(['README.md', 'docs/ARCHITECTURE.md', '.env.example'].flatMap((file) => ['qbo_write', 'QBO_GENERAL_WRITE_SWITCH'].map((name) => [file, name])))('%s names %s', (file, name) => {
    expect(names(read(file), name)).toBe(true);
  });

  it('the families are the three', () => expect(FAMILIES).toEqual(['list', 'money', 'undo'].map((name) => `${GENERAL}${name}/index.ts`)));
  it.each(FAMILIES)('README names %s', (file) => expect(read('README.md')).toContain(`\`${file}\``));

  it('they say a family is empty exactly while it is (T8-4)', () => {
    const held: Record<string, number> = Object.fromEntries(Object.entries(REAL_FAMILIES).map(([family, { names: own }]) => [`${GENERAL}${family}/index.ts`, own.length]));
    const [readme, architecture] = [read('README.md'), read('docs/ARCHITECTURE.md')];
    const row = (file: string): string => readme.split('\n').find((line) => line.startsWith(`| \`${file}\` |`)) ?? '';
    expect(FAMILIES.map((file) => [file, row(file).includes('Empty today')])).toEqual(FAMILIES.map((file) => [file, held[file] === 0]));
    const noEntity = REAL_FAMILIES.list.names.length + REAL_FAMILIES.money.names.length === 0;
    expect(readme.includes('only when an entity is built for it, and none is yet')).toBe(noEntity);
    expect(readme.includes('once an entity is built for it; none is yet')).toBe(noEntity);
    expect(architecture.includes('all three are empty today')).toBe(Object.values(held).every((count) => count === 0));
  });

  it('the switch is optional in both places that list the keys', () => {
    expect(read('README.md')).toMatch(/^\| `QBO_GENERAL_WRITE_SWITCH` \| no \|/m);
    expect(read('.env.example')).toMatch(/^# Write mode, optional\.[^\n]*\n# QBO_GENERAL_WRITE_SWITCH=\/path\/to\/general-write-enabled$/m);
  });
});
