// Sanctuary Computer (quickbooks-mcp-434): the list entities' build step alone, contract 1.4 §22 and §24 (docs/contracts/quickbooks.md in
// Stacksbot): the names it drops, the `SubAccount` it adds, the query it answers, and what it does with an undo's clears.
import { describe, expect, it } from '@jest/globals';
import { CLEAR } from '../../../../src/write/general/compare/record.js';
import type { BuildAnswer, ById, Prefs, Rec } from '../../../../src/write/general/family.js';
import { buildList } from '../../../../src/write/general/list/tools/build.js';

const PREFS: Prefs = { multiCurrency: true, homeCurrency: 'USD', bookCloseDate: '2025-12-31' };
const readById: ById = async () => {
  throw new Error('the list step reads nothing');
};
const INCLUDE = { include: 'donotupdateaccountontxns' };

/** The step on these fields. */
const step = (entity: string, fields: Rec, op: 'create' | 'update' = 'create'): Promise<BuildAnswer> =>
  buildList(entity)({ op, fields, fetched: op === 'update' ? { Id: '1', SyncToken: '0' } : null, prefs: PREFS, readById });
const sent = async (entity: string, fields: Rec, op: 'create' | 'update' = 'create'): Promise<{ fields: Rec; query: unknown }> => {
  const answer = await step(entity, fields, op);
  if (!answer.ok) throw new Error(`refused ${answer.reason}`);
  return { fields: answer.fields, query: answer.query };
};
const FORK_ERROR = { ok: false, reason: 'fork-error', detail: {} };

describe('names (C2.6)', () => {
  it.each<[string, Rec, Rec, 'create' | 'update']>([
    ['Item', { Name: 'S', IncomeAccountRef: { value: '40', name: 'Wrong' }, ExpenseAccountRef: { value: '84', name: 'Wrong' } }, { Name: 'S', IncomeAccountRef: { value: '40' }, ExpenseAccountRef: { value: '84' } }, 'create'],
    ['Customer', { SalesTermRef: { value: '3', name: 'Net 30?' }, ParentRef: { value: '5201', name: 'x' }, CurrencyRef: { value: 'EUR', name: 'Euro' } }, { SalesTermRef: { value: '3' }, ParentRef: { value: '5201' }, CurrencyRef: { value: 'EUR' } }, 'create'],
    ['Vendor', { TermRef: { value: '2', name: 'n' }, BillAddr: { City: 'NYC' } }, { TermRef: { value: '2' }, BillAddr: { City: 'NYC' } }, 'update'],
  ])('%s: every reference loses a given name, nothing else changes', async (entity, given, expected, op) => {
    expect((await sent(entity, given, op)).fields).toStrictEqual(expected);
  });
});

describe('SubAccount (C2.5)', () => {
  it('an Account create with ParentRef sends SubAccount true', async () => {
    expect((await sent('Account', { Name: 'A', AccountType: 'Expense', ParentRef: { value: '35' } })).fields).toStrictEqual({ Name: 'A', AccountType: 'Expense', ParentRef: { value: '35' }, SubAccount: true });
  });
  it.each<[string, Rec, 'create' | 'update']>([
    ['an Account create without ParentRef', { Name: 'A', AccountType: 'Expense' }, 'create'],
    ['an Account update giving ParentRef', { ParentRef: { value: '35' } }, 'update'],
    ['a Class create with ParentRef', { Name: 'C', ParentRef: { value: '5401' } }, 'create'],
  ])('%s sends none', async (_name, given, op) => {
    const entity = _name.includes('Class') ? 'Class' : 'Account';
    expect((await sent(entity, given, op)).fields).not.toHaveProperty('SubAccount');
  });
});

describe('the query (C2.3)', () => {
  it.each<[string, Rec]>([
    ['an account change', { ExpenseAccountRef: { value: '84' } }],
    ['no account change', { Description: 'd' }],
    ['an inactivate', { Active: false }],
  ])('an Item update with %s asks include=donotupdateaccountontxns', async (_name, fields) => {
    expect((await sent('Item', fields, 'update')).query).toStrictEqual(INCLUDE);
  });
  it.each<[string, string, 'create' | 'update']>([
    ['an Item create', 'Item', 'create'],
    ['a Vendor update', 'Vendor', 'update'],
    ['an Account update', 'Account', 'update'],
  ])('%s asks nothing', async (_name, entity, op) => {
    expect((await sent(entity, { Name: 'n' }, op)).query).toStrictEqual({});
  });
});

describe('clears (C2.7, D5)', () => {
  it.each<[string, Rec]>([
    ['Item', { Description: CLEAR, Name: 'n' }],
    ['Customer', { GivenName: CLEAR }],
  ])('%s: a top-level clear is answered as itself', async (entity, fields) => {
    const answer = await sent(entity, fields, 'update');
    const [name] = Object.keys(fields);
    expect(answer.fields[name]).toBe(CLEAR);
    expect(Object.keys(answer.fields).sort()).toEqual(Object.keys(fields).sort());
  });
  it('a symbol below the top level is fork-error', async () => {
    expect(await step('Vendor', { BillAddr: { City: CLEAR } }, 'update')).toStrictEqual(FORK_ERROR);
    expect(await step('Vendor', { BillAddr: [CLEAR] }, 'update')).toStrictEqual(FORK_ERROR);
  });
});

describe('the round trip', () => {
  it('a nested undefined is gone at every depth', async () => {
    const { fields } = await sent('Customer', { BillAddr: { City: undefined, Line1: 'x' }, Notes: undefined });
    expect(fields).toStrictEqual({ BillAddr: { Line1: 'x' } });
    expect(Object.keys(fields.BillAddr as Rec)).toEqual(['Line1']);
  });
  it('the answer is not what it was given', async () => {
    const given = { BillAddr: { City: 'x' } };
    const { fields } = await sent('Vendor', given, 'update');
    expect(fields.BillAddr).not.toBe(given.BillAddr);
  });
});
