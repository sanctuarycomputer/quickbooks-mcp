// Sanctuary Computer (quickbooks-mcp-434): the list family as it ships, contract 1.4 §22 (docs/contracts/quickbooks.md in Stacksbot): its
// five names, each def as `entities.json` has it, and its undo of a create on the family `registry.ts` makes.
import { describe, expect, it } from '@jest/globals';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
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
  it('undoes its creates, and the registry hands that on', () => {
    expect(UNDO_CREATE).toBe(undoCreate);
    expect(REAL_FAMILIES.list.undoCreate).toBe(undoCreate);
  });
});

/** Every module of the list family, with its text. */
function modules(dir = join(process.cwd(), 'src/write/general/list')): [string, string][] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry): [string, string][] => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? modules(path) : entry.name.endsWith('.ts') ? [[path, readFileSync(path, 'utf8')]] : [];
  });
}
/** A module-level `let` or `var`, or a container made at the top level. */
const holds = (line: string): boolean => /^(export )?(let|var) /.test(line) || /^(export )?const [^=]+= new (Map|Set|WeakMap|WeakSet|Array)\b/.test(line);
describe('no state of its own (DW4, GC5)', () => {
  it('holds no module-level container, and the scan sees its modules', () => {
    const found = modules();
    expect(found.map(([path]) => path.split('/list/')[1]).sort()).toEqual(['index.ts', 'tools/build.ts', 'tools/entities.ts', 'tools/shapes.ts', 'tools/undo.ts']);
    const held = found.flatMap(([path, text]) =>
      text
        .split('\n')
        .filter(holds)
        .map((line) => `${path}: ${line}`),
    );
    expect(held).toEqual([]);
  });
  it('the scan finds each form it refuses', () => {
    const lines = ['let a = 1;', 'export var b = 2;', 'const c = new Map();', 'export const d: Set<string> = new Set();', 'const e = Object.freeze([]);'];
    const refused = lines.filter(holds);
    expect(refused).toEqual(lines.slice(0, 4));
  });
});
