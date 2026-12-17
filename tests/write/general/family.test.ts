// Sanctuary Computer (quickbooks-mcp-433): what a family may register, contract 1.4 §22 (docs/contracts/quickbooks.md in Stacksbot):
// each start refusal by its message, the strict schemas the rig builds from entities.json, and the line keys read from a schema.
// Changed by Sanctuary Computer (quickbooks-mcp-435): the money family holds its seven.
// Changed by Sanctuary Computer (quickbooks-mcp-443): the undo family holds its tool.
import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'fs';
import { z } from 'zod';
import { CONTRACT_ENTITIES, checkFamilies, checkNames, declaredFields, lineKeysOf, pathOf } from '../../../src/write/general/family.js';
import * as list from '../../../src/write/general/list/index.js';
import * as money from '../../../src/write/general/money/index.js';
import * as undo from '../../../src/write/general/undo/index.js';
import { fakePath } from '../../helpers/server.js';
import { contractEntity, testFamilies } from '../write-rig.js';

const contract = JSON.parse(readFileSync(fakePath('general/entities.json'), 'utf8')) as { entities: { entity: string }[] };

describe('checkFamilies', () => {
  const vendor = contractEntity('Vendor');
  const purchase = contractEntity('Purchase');
  const good = testFamilies(vendor, purchase);

  it('passes families whose names are their entities, each in its own family', () => {
    expect(() => checkFamilies(good)).not.toThrow();
    expect(() => checkFamilies(testFamilies())).not.toThrow();
  });

  it.each([
    ['a name with no entity', { ...good, list: { names: ['Vendor', 'Class'], entities: [vendor] } }, 'allowlist: family list names Vendor,Class but holds Vendor'],
    ['an entity with no name', { ...good, money: { names: [], entities: [purchase] } }, 'allowlist: family money names  but holds Purchase'],
    ['names in another order', { ...good, list: { names: ['Class', 'Vendor'], entities: [vendor, contractEntity('Class')] } }, 'allowlist: family list names Class,Vendor but holds Vendor,Class'],
    ['one entity twice', { ...good, list: { names: ['Vendor', 'Vendor'], entities: [vendor, vendor] } }, 'allowlist: duplicate entity Vendor'],
    ['an entity outside the twelve', { ...good, list: { names: ['Invoice'], entities: [{ ...vendor, entity: 'Invoice' }] } }, 'allowlist: unlisted entity Invoice'],
    ['a money entity in the list family', { ...good, list: { names: ['Purchase'], entities: [purchase] }, money: { names: [], entities: [] } }, 'allowlist: Purchase in the list family'],
    ['a list entity in the money family', { ...good, list: { names: [], entities: [] }, money: { names: ['Vendor'], entities: [vendor] } }, 'allowlist: Vendor in the money family'],
    ['a money entity that says it is a list one', { ...good, list: { names: ['Purchase'], entities: [{ ...purchase, family: 'list' as const }] }, money: { names: [], entities: [] } }, 'allowlist: Purchase in the list family'],
    ['a list entity that says it is a money one', { ...good, list: { names: [], entities: [] }, money: { names: ['Vendor'], entities: [{ ...vendor, family: 'money' as const }] } }, 'allowlist: Vendor in the money family'],
    ['an entity that says the other family', { ...good, list: { names: ['Vendor'], entities: [{ ...vendor, family: 'money' as const }] } }, 'allowlist: Vendor in the list family'],
  ])('refuses %s', (_name, families, message) => {
    expect(() => checkFamilies(families)).toThrow(new Error(message));
  });

  it('checkNames says what an undo family names and holds', () => {
    expect(() => checkNames('undo', ['qbo_undo_write'], ['qbo_undo_write'])).not.toThrow();
    expect(() => checkNames('undo', ['qbo_undo_write'], [])).toThrow(new Error('allowlist: family undo names qbo_undo_write but holds '));
  });
});

describe('the families as they ship', () => {
  it('list holds what it names (434); money holds its seven, and undo its one tool', () => {
    expect(list.ENTITIES.map(({ entity }) => entity)).toEqual(list.NAMES);
    expect(money.NAMES).toEqual(['Purchase', 'Bill', 'BillPayment', 'JournalEntry', 'Transfer', 'Deposit', 'VendorCredit']);
    expect(money.ENTITIES.map(({ entity }) => entity)).toEqual(money.NAMES);
    expect(undo.TOOL_NAMES).toEqual(['qbo_undo_write']);
    expect(undo.undoTools({ run: async () => ({ content: [] }), entities: new Map(), creates: {} }).map(({ name }) => name)).toEqual(undo.TOOL_NAMES);
  });
});

describe('the contract entities', () => {
  it("are entities.json's twelve in its order, each with its path", () => {
    expect(CONTRACT_ENTITIES).toEqual(contract.entities.map(({ entity }) => entity));
    expect(CONTRACT_ENTITIES.map(pathOf)).toEqual(['vendor', 'customer', 'account', 'class', 'item', 'purchase', 'bill', 'billpayment', 'journalentry', 'transfer', 'deposit', 'vendorcredit']);
  });

  it("the rig's schema is strict at every depth and takes every field as optional", () => {
    const { schema } = contractEntity('Vendor');
    expect(schema.safeParse({ entity: 'Vendor' }).success).toBe(true);
    expect(schema.safeParse({ entity: 'Vendor', DisplayName: 'A', PrimaryEmailAddr: { Address: 'a@b.test' } }).success).toBe(true);
    expect(schema.safeParse({ entity: 'Vendor', TaxIdentifier: 'x' }).success).toBe(false);
    expect(schema.safeParse({ entity: 'Vendor', PrimaryEmailAddr: { Default: true } }).success).toBe(false);
    expect(schema.safeParse({ entity: 'Customer' }).success).toBe(false);
    expect(schema.safeParse({}).success).toBe(false);
  });

  it('declares its schema fields but `entity`, then the fields its step adds', () => {
    expect(declaredFields(contractEntity('Class'))).toEqual(['Name', 'ParentRef', 'SubClass', 'Active']);
    const account = declaredFields(contractEntity('Account'));
    expect(account).not.toContain('entity');
    expect(account.slice(-1)).toEqual(['SubAccount']);
  });
});

describe('lineKeysOf', () => {
  const ref = z.strictObject({ value: z.string() });
  const linked = z.strictObject({ TxnId: z.string(), TxnType: z.string() });

  it("gives a union's shapes together, and the keys of each object and each array of objects on them", () => {
    const schema = z.strictObject({
      entity: z.enum(['X']),
      Line: z
        .array(
          z.union([
            z.strictObject({ Amount: z.number(), Detail: z.strictObject({ AccountRef: ref }), LinkedTxn: z.array(linked).nullable().optional() }),
            z.strictObject({ Amount: z.number(), Detail: z.strictObject({ ItemRef: ref, AccountRef: ref }).optional(), Note: z.string().nullable().optional() }),
          ]),
        )
        .optional(),
    });
    expect(lineKeysOf(schema)).toEqual({
      line: ['Amount', 'Detail', 'LinkedTxn', 'Note'],
      detail: { Detail: ['AccountRef', 'ItemRef'], LinkedTxn: ['TxnId', 'TxnType'] },
    });
  });

  it('gives null for a schema with no Line', () => {
    expect(lineKeysOf(z.strictObject({ entity: z.enum(['X']), Name: z.string().optional() }))).toBeNull();
  });
});
