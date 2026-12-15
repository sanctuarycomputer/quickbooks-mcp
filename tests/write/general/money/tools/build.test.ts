// Sanctuary Computer (quickbooks-mcp-435): the money entities' build step alone, contract 1.4 §24 (docs/contracts/quickbooks.md in
// Stacksbot): the names it drops and reads, the currency it adds, and what it answers on the fields a reversal and a restore give it.
import { describe, expect, it } from '@jest/globals';
import { compareStored } from '../../../../../src/write/general/compare/compare.js';
import { CLEAR } from '../../../../../src/write/general/compare/record.js';
import type { BuildAnswer, ById, Prefs, Rec } from '../../../../../src/write/general/family.js';
import { buildMoney, dropNames } from '../../../../../src/write/general/money/tools/build.js';
import { contractEntity } from '../../../write-rig.js';

const SINGLE: Prefs = { multiCurrency: false, homeCurrency: 'USD', bookCloseDate: '2025-12-31' };
const MULTI: Prefs = { ...SINGLE, multiCurrency: true };
const BOOKS: Record<string, Rec> = {
  'vendor/5101': { Id: '5101', DisplayName: 'Fixture Vendor' },
  'customer/5201': { Id: '5201', DisplayName: 'Fixture Customer' },
  'vendor/7': { Id: '7', DisplayName: 'Vendor Seven' },
  'customer/7': { Id: '7', DisplayName: 'Customer Seven' },
  'vendor/8': { Id: '8', DisplayName: 8 },
};

/** The step on these fields, and the reads it made. */
async function step(entity: string, fields: Rec, { op = 'create', prefs = SINGLE }: { op?: 'create' | 'update'; prefs?: Prefs } = {}) {
  const reads: string[] = [];
  const readById: ById = async (path, id) => {
    reads.push(`${path}/${id}`);
    if (id === '500') return { kind: 'failed', failure: { reason: 'http-500', intuitTid: 'tid-1' } };
    const record = BOOKS[`${path}/${id}`];
    return record === undefined ? { kind: 'missing' } : { kind: 'found', record };
  };
  const answer = await buildMoney(entity)({ op, fields, fetched: op === 'update' ? { Id: '1', SyncToken: '0' } : null, prefs, readById });
  return { answer, reads };
}
const fieldsOf = (answer: BuildAnswer): Rec => {
  if (!answer.ok) throw new Error(`refused ${answer.reason}`);
  expect(answer.query).toEqual({});
  return answer.fields;
};
const FORK_ERROR = { ok: false, reason: 'fork-error', detail: {} };
const payeeLine = (value: string, Type: string, more: Rec = {}): Rec => ({
  DetailType: 'JournalEntryLineDetail',
  Amount: 5,
  JournalEntryLineDetail: { PostingType: 'Debit', AccountRef: { value: '77' }, Entity: { EntityRef: { value, ...more }, Type } },
});
const entitiesOf = (fields: Rec): unknown[] => (fields.Line as any[]).map((line) => line.JournalEntryLineDetail.Entity);

describe("the caller's names (C2.7)", () => {
  it("leave every reference, at any depth, and nothing else changes", () => {
    const line = { Amount: 5, Description: 'name', AccountBasedExpenseLineDetail: { AccountRef: { value: '77', name: 'Wrong' }, ClassRef: { value: '12', name: 'Wrong' } } };
    expect(dropNames({ AccountRef: { value: '36', name: 'Wrong' }, CurrencyRef: { value: 'USD', name: 'Wrong' }, PrivateNote: 'n', Line: [line, line] })).toStrictEqual({
      AccountRef: { value: '36' },
      CurrencyRef: { value: 'USD' },
      PrivateNote: 'n',
      Line: Array(2).fill({ Amount: 5, Description: 'name', AccountBasedExpenseLineDetail: { AccountRef: { value: '77' }, ClassRef: { value: '12' } } }),
    });
  });
  it('leave each reference of a list', () => {
    expect(dropNames({ TaxRef: [{ value: '1', name: 'Wrong' }, { value: '2' }] })).toStrictEqual({ TaxRef: [{ value: '1' }, { value: '2' }] });
  });
  it('stay where the object is no reference, or has no value', () => {
    const kept = { WebAddr: { value: 'x', name: 'n' }, AccountRef: { name: 'n' } };
    expect(dropNames(kept)).toStrictEqual(kept);
  });
  it.each(['Purchase', 'Bill', 'BillPayment', 'JournalEntry', 'Transfer', 'Deposit', 'VendorCredit'])('leave a %s the step builds, which is given its fields unchanged', async (entity) => {
    const fields = { SomeRef: { value: '1', name: 'Wrong' } };
    expect(fieldsOf((await step(entity, fields)).answer)).toStrictEqual({ SomeRef: { value: '1' } });
    expect(fields).toEqual({ SomeRef: { value: '1', name: 'Wrong' } });
  });
});

describe('the payee (C2.3, C2.4, C2.8, C2.9)', () => {
  it.each([
    ['Vendor', '5101', 'vendor/5101', 'Fixture Vendor'],
    ['Customer', '5201', 'customer/5201', 'Fixture Customer'],
  ])("a Purchase's %s is read by that type and sent with its stored name", async (type, value, read, name) => {
    const { answer, reads } = await step('Purchase', { EntityRef: { value, name: 'Wrong', type } });
    expect(fieldsOf(answer)).toStrictEqual({ EntityRef: { value, name, type } });
    expect(reads).toEqual([read]);
  });
  it("a journal line's is too, each type and id once (D2)", async () => {
    const Line = [payeeLine('5101', 'Vendor', { name: 'Wrong' }), payeeLine('7', 'Vendor'), payeeLine('5101', 'Vendor'), payeeLine('7', 'Customer'), { Amount: 5, JournalEntryLineDetail: { PostingType: 'Credit' } }];
    const { answer, reads } = await step('JournalEntry', { Line });
    expect(entitiesOf(fieldsOf(answer))).toStrictEqual([
      { EntityRef: { value: '5101', name: 'Fixture Vendor' }, Type: 'Vendor' },
      { EntityRef: { value: '7', name: 'Vendor Seven' }, Type: 'Vendor' },
      { EntityRef: { value: '5101', name: 'Fixture Vendor' }, Type: 'Vendor' },
      { EntityRef: { value: '7', name: 'Customer Seven' }, Type: 'Customer' },
      undefined,
    ]);
    expect(reads).toEqual(['vendor/5101', 'vendor/7', 'customer/7']);
  });
  it('that is missing is write:not-found', async () => {
    expect((await step('Purchase', { EntityRef: { value: '5999', type: 'Vendor' } })).answer).toEqual({ ok: false, reason: 'write:not-found', detail: {} });
    expect((await step('JournalEntry', { Line: [payeeLine('5101', 'Vendor'), payeeLine('5999', 'Customer')] })).answer).toMatchObject({ ok: false, reason: 'write:not-found' });
  });
  it("whose read fails answers the read's own reason", async () => {
    expect((await step('Purchase', { EntityRef: { value: '500', type: 'Vendor' } })).answer).toEqual({ ok: false, reason: 'http-500', intuitTid: 'tid-1', detail: {} });
  });
  it('whose stored name is no string is sent with none (D3)', async () => {
    expect(fieldsOf((await step('Purchase', { EntityRef: { value: '8', name: 'Wrong', type: 'Vendor' } })).answer)).toStrictEqual({ EntityRef: { value: '8', type: 'Vendor' } });
  });
  it.each<[string, string, Rec]>([
    ['an Employee on a Purchase', 'Purchase', { EntityRef: { value: '5101', type: 'Employee' } }],
    ['no type', 'Purchase', { EntityRef: { value: '5101' } }],
    ['no id', 'Purchase', { EntityRef: { type: 'Vendor' } }],
    ['an Employee on a later journal line', 'JournalEntry', { Line: [payeeLine('5101', 'Vendor'), payeeLine('9', 'Employee')] }],
    ['a journal payee with no reference', 'JournalEntry', { Line: [{ JournalEntryLineDetail: { Entity: { Type: 'Vendor' } } }] }],
    ['an id that is no number', 'Purchase', { EntityRef: { value: '51/../x?y', type: 'Vendor' } }],
    ['an empty id', 'Purchase', { EntityRef: { value: '', type: 'Customer' } }],
    ['an id that is a number', 'Purchase', { EntityRef: { value: 5101, type: 'Vendor' } }],
    ['a journal payee whose id is a number', 'JournalEntry', { Line: [payeeLine('5101', 'Vendor'), { JournalEntryLineDetail: { Entity: { EntityRef: { value: 7 }, Type: 'Vendor' } } }] }],
    ['a Purchase payee that is no object', 'Purchase', { EntityRef: '5101' }],
    ['a null Purchase payee', 'Purchase', { EntityRef: null }],
    ['a journal payee that is no object', 'JournalEntry', { Line: [{ JournalEntryLineDetail: { Entity: '5101' } }] }],
    ['a journal payee of another type in a list of details', 'JournalEntry', { Line: [{ JournalEntryLineDetail: [{ Entity: { EntityRef: { value: '9' }, Type: 'Employee' } }] }] }],
  ])('%s is fork-error, with nothing read', async (_name, entity, fields) => {
    expect(await step(entity, fields)).toEqual({ answer: FORK_ERROR, reads: [] });
  });
  it('is read only where the call gives one, and for no other entity', async () => {
    expect((await step('Purchase', { PrivateNote: 'n' }, { op: 'update' })).reads).toEqual([]);
    for (const entity of ['Bill', 'BillPayment', 'Transfer', 'Deposit', 'VendorCredit']) expect((await step(entity, { VendorRef: { value: '5101' }, EntityRef: { value: '5101', type: 'Vendor' }, Line: [payeeLine('5101', 'Vendor')] })).reads).toEqual([]);
  });
});

describe('the currency (C2.6, C2.8)', () => {
  it.each(['Purchase', 'Bill', 'BillPayment', 'JournalEntry', 'Deposit', 'VendorCredit'])('a %s create without one gets the home currency in a multi-currency company alone', async (entity) => {
    expect(fieldsOf((await step(entity, {}, { prefs: MULTI })).answer)).toStrictEqual({ CurrencyRef: { value: 'USD' } });
    expect(fieldsOf((await step(entity, {})).answer)).toStrictEqual({});
    expect(fieldsOf((await step(entity, {}, { op: 'update', prefs: MULTI })).answer)).toStrictEqual({});
  });
  it('a Transfer never gets one', async () => {
    expect(fieldsOf((await step('Transfer', {}, { prefs: MULTI })).answer)).toStrictEqual({});
    expect(fieldsOf((await step('Transfer', {}, { prefs: { ...MULTI, homeCurrency: null } })).answer)).toStrictEqual({});
  });
  it("the caller's stays", async () => {
    expect(fieldsOf((await step('Bill', { CurrencyRef: { value: 'EUR', name: 'Wrong' } }, { prefs: MULTI })).answer)).toStrictEqual({ CurrencyRef: { value: 'EUR' } });
  });
  it('an unknown home currency is fork-error where one is needed', async () => {
    const prefs = { ...MULTI, homeCurrency: null };
    expect((await step('Bill', {}, { prefs })).answer).toEqual(FORK_ERROR);
    expect(fieldsOf((await step('Bill', { CurrencyRef: { value: 'EUR' } }, { prefs })).answer)).toStrictEqual({ CurrencyRef: { value: 'EUR' } });
  });
});

describe('on a reversal and a restore (C3.2)', () => {
  it('a Deposit reversed by a Journal Entry: the home currency, and each carried payee read by its type', async () => {
    const { answer, reads } = await step('JournalEntry', { TxnDate: '2026-12-10', PrivateNote: 'Reverses', Line: [payeeLine('5101', 'Vendor', { name: 'Old' }), payeeLine('5201', 'Customer', { name: 'Old' })] }, { prefs: MULTI });
    const fields = fieldsOf(answer);
    expect(fields.CurrencyRef).toEqual({ value: 'USD' });
    expect(entitiesOf(fields)).toEqual([
      { EntityRef: { value: '5101', name: 'Fixture Vendor' }, Type: 'Vendor' },
      { EntityRef: { value: '5201', name: 'Fixture Customer' }, Type: 'Customer' },
    ]);
    expect(reads).toEqual(['vendor/5101', 'customer/5201']);
  });
  it('a Transfer reversed by its accounts swapped gets no currency', async () => {
    const swapped = { FromAccountRef: { value: '37' }, ToAccountRef: { value: '35' }, Amount: 300 };
    expect(await step('Transfer', swapped, { prefs: MULTI })).toEqual({ answer: { ok: true, fields: swapped, query: {} }, reads: [] });
  });
  it('a restored payee is read by its own type', async () => {
    const { answer, reads } = await step('Purchase', { EntityRef: { value: '5201', name: 'Old', type: 'Customer' } }, { op: 'update', prefs: MULTI });
    expect(fieldsOf(answer)).toStrictEqual({ EntityRef: { value: '5201', name: 'Fixture Customer', type: 'Customer' } });
    expect(reads).toEqual(['customer/5201']);
  });
  it('a payee absent before is cleared still, with nothing read', async () => {
    const { answer, reads } = await step('Purchase', { EntityRef: CLEAR, PrivateNote: 'before' }, { op: 'update' });
    expect(fieldsOf(answer)).toStrictEqual({ EntityRef: CLEAR, PrivateNote: 'before' });
    expect(reads).toEqual([]);
    expect(fieldsOf((await step('JournalEntry', { Line: CLEAR }, { op: 'update' })).answer)).toStrictEqual({ Line: CLEAR });
  });
  it.each<[string, Rec]>([
    ['in a list', { Line: [{ Amount: CLEAR }] }],
    ['in an object', { EntityRef: { value: '5101', type: 'Vendor', name: CLEAR } }],
  ])('a clear below the top level is fork-error: %s', async (_name, fields) => {
    expect(await step('Purchase', fields, { op: 'update' })).toEqual({ answer: FORK_ERROR, reads: [] });
  });
});

it('no undefined is answered at any depth, so a create stored as sent compares the same (C3.3)', async () => {
  const given = {
    PaymentType: 'Cash',
    PrivateNote: undefined,
    AccountRef: { value: '35' },
    Line: [{ DetailType: 'AccountBasedExpenseLineDetail', Amount: 5, AccountBasedExpenseLineDetail: { AccountRef: { value: '77' }, ClassRef: undefined } }],
  };
  const fields = fieldsOf((await step('Purchase', given)).answer);
  expect(fields).toStrictEqual({
    PaymentType: 'Cash',
    AccountRef: { value: '35' },
    Line: [{ DetailType: 'AccountBasedExpenseLineDetail', Amount: 5, AccountBasedExpenseLineDetail: { AccountRef: { value: '77' } } }],
  });
  expect(compareStored({ op: 'create', body: fields }, JSON.parse(JSON.stringify(given)), contractEntity('Purchase').compare)).toEqual({ same: true });
});
