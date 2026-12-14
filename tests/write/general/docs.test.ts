// Sanctuary Computer (quickbooks-mcp-433): the docs name the general write tool, its switch and the files its entities are in (A7.2).
import { describe, expect, it } from '@jest/globals';
import { existsSync, readdirSync, readFileSync } from 'fs';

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

  it('the switch is optional in both places that list the keys', () => {
    expect(read('README.md')).toMatch(/^\| `QBO_GENERAL_WRITE_SWITCH` \| no \|/m);
    expect(read('.env.example')).toMatch(/^# Write mode, optional\.[^\n]*\n# QBO_GENERAL_WRITE_SWITCH=\/path\/to\/general-write-enabled$/m);
  });
});
