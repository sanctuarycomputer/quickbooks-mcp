// Sanctuary Computer (quickbooks-mcp-434): the list family as it ships, contract 1.4 §22 (docs/contracts/quickbooks.md in Stacksbot): its
// five names, each def as `entities.json` has it, and its undo of a create on the family `registry.ts` makes.
import { describe, expect, it } from '@jest/globals';
import { readdirSync, readFileSync } from 'fs';
import { join, relative, sep } from 'path';
import { fileURLToPath } from 'url';
import { ENTITIES, NAMES, UNDO_CREATE } from '../../../../src/write/general/list/index.js';
import { undoCreate } from '../../../../src/write/general/list/tools/undo.js';
import { REAL_FAMILIES } from '../../../../src/write/general/registry.js';
import { fakePath } from '../../../helpers/server.js';

type Row = { entity: string; family: string; create_required: string[]; update_form: string; compare: unknown };
const CONTRACT = JSON.parse(readFileSync(fakePath('general/entities.json'), 'utf8')) as { entities: Row[] };

describe('the list family (C1.1)', () => {
  it('names its five, written out, in the contract order', () => {
    expect(NAMES).toEqual(['Vendor', 'Customer', 'Account', 'Class', 'Item']);
    expect(ENTITIES.map(({ entity }) => entity)).toEqual(NAMES);
  });
  it.each(['Vendor', 'Customer', 'Account', 'Class', 'Item'])('%s is its entities.json row', (name) => {
    const def = ENTITIES.find(({ entity }) => entity === name)!;
    const row = CONTRACT.entities.find(({ entity }) => entity === name)!;
    expect(row.family).toBe('list');
    expect([def.family, def.createRequired, def.updateForm, def.compare]).toEqual(['list', row.create_required, row.update_form, row.compare]);
    expect(def.stepFields).toEqual(name === 'Account' ? ['SubAccount'] : []);
    expect(typeof def.build).toBe('function');
  });
  it('holds its lists frozen: every call reads the same ones (T2-2)', () => {
    const held = [NAMES, ENTITIES, ...ENTITIES.flatMap((def) => [def, def.createRequired, def.compare, def.compare.derived, def.compare.filled, def.compare.moves, def.stepFields])];
    expect(held.filter((list) => !Object.isFrozen(list))).toEqual([]);
  });
  it('undoes its creates, and the registry hands that on', () => {
    expect(UNDO_CREATE).toBe(undoCreate);
    expect(REAL_FAMILIES.list.undoCreate).toBe(undoCreate);
  });
});

/** Every module of the list family, with its text. */
const LIST_DIR = fileURLToPath(new URL('../../../../src/write/general/list', import.meta.url));
function modules(dir = LIST_DIR): [string, string][] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry): [string, string][] => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? modules(path) : entry.name.endsWith('.ts') ? [[path, readFileSync(path, 'utf8')]] : [];
  });
}
/** A module-level `let` or `var`, or a container made open at the top level: a literal, a `new` one, or one made by a call that makes one. */
const holds = (line: string): boolean =>
  /^(export )?(let|var) /.test(line) || /^(export )?const .*? = (\{|\[|new |Object\.create\(|Array\.(from|of)\(|Object\.freeze\(new )/.test(line);
describe('no state of its own (DW4, GC5)', () => {
  it('holds no module-level container, and the scan sees its modules', () => {
    const found = modules();
    expect(found.map(([path]) => relative(LIST_DIR, path).split(sep).join('/')).sort()).toEqual(['index.ts', 'tools/build.ts', 'tools/entities.ts', 'tools/shapes.ts', 'tools/undo.ts']);
    const held = found.flatMap(([path, text]) =>
      text
        .split('\n')
        .filter(holds)
        .map((line) => `${path}: ${line}`),
    );
    expect(held).toEqual([]);
  });
  it('the scan finds each form it refuses', () => {
    const refused = [
      'let a = 1;',
      'export var b = 2;',
      'const c = new Map();',
      'export const d: Set<string> = new Set();',
      'export const cache: Record<string, unknown> = {};',
      'const e = [];',
      'const f: (key: string) => number = new Map();',
      'const g = Object.freeze(new Map());',
      'const h = Object.create(null);',
      'const i = Array.from(x);',
    ];
    const kept = ['const e = Object.freeze([]);', 'const k = Object.freeze({ a: 1 });', 'export const vendor = list(', 'const isClear = (value: unknown): boolean => typeof value === "symbol";'];
    expect([refused.filter(holds), kept.filter(holds)]).toEqual([refused, []]);
  });
});
