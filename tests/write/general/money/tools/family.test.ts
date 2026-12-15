// Sanctuary Computer (quickbooks-mcp-435): the money family as it ships, contract 1.4 §22 (docs/contracts/quickbooks.md in Stacksbot):
// its seven entities, each with entities.json's required fields, update form and compare row. 433's contract walk checks the schemas.
import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'fs';
import { checkFamilies } from '../../../../../src/write/general/family.js';
import { ENTITIES, NAMES } from '../../../../../src/write/general/money/index.js';
import { fakePath } from '../../../../helpers/server.js';

type Row = { entity: string; family: string; create_required: string[]; update_form: string; compare: unknown };
const ROWS = (JSON.parse(readFileSync(fakePath('general/entities.json'), 'utf8')) as { entities: Row[] }).entities.filter(({ family }) => family === 'money');

describe('the money family (C1.1)', () => {
  it('names and holds the seven, in the contract\'s order', () => {
    expect(NAMES).toEqual(['Purchase', 'Bill', 'BillPayment', 'JournalEntry', 'Transfer', 'Deposit', 'VendorCredit']);
    expect(ROWS.map(({ entity }) => entity)).toEqual(NAMES);
    expect(ENTITIES.map(({ entity }) => entity)).toEqual(NAMES);
    expect(() => checkFamilies({ list: { names: [], entities: [] }, money: { names: NAMES, entities: ENTITIES } })).not.toThrow();
  });
  it.each(ROWS)('$entity says what entities.json says', (row) => {
    const def = ENTITIES.find(({ entity }) => entity === row.entity)!;
    expect({ ...def, schema: undefined, build: undefined }).toEqual({
      entity: row.entity,
      family: 'money',
      createRequired: row.create_required,
      updateForm: row.update_form,
      compare: row.compare,
      stepFields: [],
    });
    expect(def.build).toBeInstanceOf(Function);
    const { compare } = def;
    expect([def, def.createRequired, def.stepFields, compare, compare.derived, compare.filled, compare.moves].every(Object.isFrozen)).toBe(true);
  });
});
