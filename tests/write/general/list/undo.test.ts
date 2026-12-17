// Sanctuary Computer (quickbooks-mcp-434): `qbo_undo_write` on list records with the families as they ship, contract 1.4 §27 General undo
// kinds (docs/contracts/quickbooks.md in Stacksbot): a create made inactive, the refusals before it, and an update's restore through the
// list build step, each through the started server.
import { describe, expect, it, jest } from '@jest/globals';
import type { Rec } from '../../../../src/write/general/family.js';
import { writeRig } from '../../write-rig.js';
import type { GeneralScript } from '../receipt-rig.js';
import { attemptOf, KINDS, undoFixture, VENDOR_5102 } from '../settle/undo-rig.js';
import { blockOf, ITEM_5502, listUndo, refused, textOf } from './rig.js';

jest.setTimeout(30000);
const rig = writeRig();

const keyOf = (entity: string, id: string, token: string): string => `quickbooks-write:garden3d:g:${entity.toLowerCase()}:${id}:${token}:1`;
/** A list record's create, sent, its record at SyncToken 0. */
const create = (entity: string, id_after: string, told: Parameters<typeof attemptOf>[0] = {}) =>
  attemptOf({ entity, op: 'create', after: { Name: 'n' }, id_after, sync_token_after: '0', ...told });
const answered = (created: boolean, settled_by: 'read' | null = null): GeneralScript => ({ created: [{ answer: { ok: true, created, settled_by } }] });
/** QuickBooks' rows, by the read a statement makes. */
const rows =
  ({ billed = [], recent = [], invoices = [] }: { billed?: Rec[]; recent?: Rec[]; invoices?: Rec[] }) =>
  (statement: string) => {
    if (/from Bill where VendorRef/.test(statement)) return { QueryResponse: { Bill: billed } };
    if (/from Bill where TxnDate/.test(statement)) return { QueryResponse: { Bill: recent } };
    if (/from Invoice /.test(statement)) return { QueryResponse: { Invoice: invoices } };
    return { QueryResponse: {} };
  };

const ACCOUNT = { Id: '5302', SyncToken: '0', Name: 'Fixture Clearing Two', AccountType: 'Other Current Asset', AccountSubType: 'OtherCurrentAssets', Active: true, CurrentBalance: 0 };
const CUSTOMER = { Id: '5202', SyncToken: '0', DisplayName: 'Fixture Customer Two', Active: true, Balance: 0 };
const account = (told = {}) => create('Account', '5302', told);
const customer = (told = {}) => create('Customer', '5202', { after: { DisplayName: 'Fixture Customer Two' }, ...told });
const readSettled = customer({ settled_by: 'read' });

describe('a create made inactive (C3.1, C3.2)', () => {
  it('a vendor Stacksbot made: its stored record with Active false, renamed (deleted), settles sent', async () => {
    const u = listUndo(rig, KINDS.inactivate.attempt, KINDS.inactivate.key, VENDOR_5102, {}, { DisplayName: 'Fixture Vendor Two (deleted)' });
    expect(await u.undo()).toEqual(undoFixture('inactivate-sent'));
    expect(rig.posts().map(({ body }) => JSON.parse(body))).toStrictEqual([{ ...VENDOR_5102, Active: false, sparse: false }]);
    expect(u.g.outcomes().map(({ result }) => result)).toEqual(['sent']);
    expect(u.files()).toEqual([true, true]);
  });
  it('an account renamed (deleted) settles sent', async () => {
    const u = listUndo(rig, account(), keyOf('Account', '5302', '0'), ACCOUNT, {}, { Name: 'Fixture Clearing Two (deleted)' });
    expect(JSON.parse(textOf(await u.undo())).result).toBe('sent');
    expect(rig.posts().map(({ body }) => JSON.parse(body))).toStrictEqual([{ ...ACCOUNT, Active: false, sparse: false }]);
    expect(u.g.outcomes().map(({ result }) => result)).toEqual(['sent']);
    expect(u.files()).toEqual([true, true]);
  });
});

describe('only a record Stacksbot made, or confirmed (C3.3)', () => {
  const READ = answered(true, 'read');
  it('a customer a read settled, its Id said back: read-settled-sent', async () => {
    const u = listUndo(rig, readSettled, keyOf('Customer', '5202', '0'), CUSTOMER, READ);
    expect(await u.undo({ confirm_id: '5202' })).toEqual(undoFixture('read-settled-sent'));
    // A customer is sent sparse: the change alone.
    expect(rig.posts().map(({ body }) => JSON.parse(body))).toStrictEqual([{ Id: '5202', SyncToken: '0', sparse: true, Active: false }]);
  });
  it('the same without its Id: write:confirm-id', async () => {
    const u = listUndo(rig, readSettled, keyOf('Customer', '5202', '0'), CUSTOMER, READ);
    expect(await u.undo()).toEqual(undoFixture('confirm-id'));
    expect([rig.posts(), u.g.intents()]).toEqual([[], []]);
  });
  it.each<[string, GeneralScript]>([
    ['created says a read settled it, and no confirm is given', READ],
    ['created says Stacksbot did not make it', answered(false)],
  ])('a vendor whose %s: write:inactive', async (_name, script) => {
    const u = listUndo(rig, KINDS.inactivate.attempt, KINDS.inactivate.key, VENDOR_5102, script);
    expect(textOf(await refused(rig, u)).split('\n')[0]).toBe('reason: write:inactive');
  });
});

describe('the plan, before any rule (C3.4, C3.5)', () => {
  it.each<[string, Parameters<typeof listUndo>[1], Rec]>([
    // The path answers an inactive record write:noop itself too; the numbered account is the case only the plan's step decides.
    ['a vendor already inactive', KINDS.inactivate.attempt, { ...VENDOR_5102, Active: false }],
    ['a numbered account already inactive, not write:stacks-synced', account(), { ...ACCOUNT, Active: false, AcctNum: '1000' }],
  ])('%s: write:noop', async (_name, attempt, stored) => {
    const u = listUndo(rig, attempt, 'k', stored);
    expect(textOf(await refused(rig, u)).split('\n')[0]).toBe('reason: write:noop');
  });
  it('a vendor edited since its create: write:changed-since', async () => {
    const u = listUndo(rig, KINDS.inactivate.attempt, KINDS.inactivate.key, { ...VENDOR_5102, SyncToken: '3' });
    expect(await refused(rig, u)).toEqual(undoFixture('changed-since'));
  });
});

type Hold = { name: string; attempt: Parameters<typeof listUndo>[1]; stored: Rec; script?: GeneralScript; query?: ReturnType<typeof rows>; confirm?: string; reason?: string; fixture?: string };
const BILL = { Id: '9001', DocNumber: 'Stacks_1', VendorRef: { value: '5102' } };
const HOLDS: Hold[] = [
  { name: 'a vendor a Stacks bill names', attempt: KINDS.inactivate.attempt, stored: VENDOR_5102, query: rows({ billed: [BILL] }), reason: 'write:stacks-synced' },
  { name: 'a numbered account', attempt: account(), stored: { ...ACCOUNT, AcctNum: '1000' }, reason: 'write:stacks-synced' },
  {
    name: "an account a recent Stacks bill's line uses",
    attempt: account(),
    stored: ACCOUNT,
    query: rows({ recent: [{ ...BILL, Line: [{ DetailType: 'AccountBasedExpenseLineDetail', Amount: 5, AccountBasedExpenseLineDetail: { AccountRef: { value: '5302' } } }] }] }),
    reason: 'write:stacks-synced',
  },
  { name: 'a customer an Invoice names', attempt: customer(), stored: CUSTOMER, query: rows({ invoices: [{ Id: '9101', CustomerRef: { value: '5202' } }] }), reason: 'write:stacks-synced' },
  {
    name: "an item an Invoice's line names",
    attempt: create('Item', '5502'),
    stored: ITEM_5502,
    query: rows({ invoices: [{ Id: '9101', Line: [{ DetailType: 'SalesItemLineDetail', SalesItemLineDetail: { ItemRef: { value: '5502' } } }] }] }),
    reason: 'write:stacks-synced',
  },
  {
    name: 'a confirmed read-settled customer an Invoice names',
    attempt: readSettled,
    stored: CUSTOMER,
    script: answered(true, 'read'),
    confirm: '5202',
    query: rows({ invoices: [{ Id: '9101', CustomerRef: { value: '5202' } }] }),
    fixture: 'read-settled-stacks-synced',
  },
  { name: 'an account with a balance', attempt: account(), stored: { ...ACCOUNT, CurrentBalance: 10 }, fixture: 'inactivate-account-balance' },
  { name: 'a vendor with a balance', attempt: KINDS.inactivate.attempt, stored: { ...VENDOR_5102, Balance: 10 }, reason: 'write:account-balance' },
  { name: 'a customer with a balance', attempt: customer(), stored: { ...CUSTOMER, Balance: 10 }, reason: 'write:account-balance' },
  { name: 'a vendor now carrying TaxIdentifier', attempt: KINDS.inactivate.attempt, stored: { ...VENDOR_5102, TaxIdentifier: 'XXX-XX-1234' }, reason: 'write:masked' },
];
describe('the rules hold it (C3.6): no intent, nothing sent', () => {
  it.each(HOLDS)('$name', async ({ attempt, stored, script, query, confirm, reason, fixture }) => {
    const u = listUndo(rig, attempt, 'k', stored, script);
    if (query !== undefined) u.g.set({ onQuery: query });
    const result = (await u.undo(confirm === undefined ? {} : { confirm_id: confirm })) as Parameters<typeof blockOf>[0];
    expect(result.isError).toBe(true);
    expect(rig.posts()).toEqual([]);
    expect(u.g.intents()).toEqual([]);
    if (fixture !== undefined) expect(blockOf(result)).toBe(blockOf(undoFixture(fixture)));
    else expect(textOf(result).split('\n')[0]).toBe(`reason: ${reason}`);
  });
});

describe("an update's undo clears what it set (C2.7)", () => {
  it.each<[string, string, string, string, Rec, Rec]>([
    ['Vendor', '5101', '2', '3', { CompanyName: 'Fixture Vendor Co' }, { Id: '5101', SyncToken: '3', DisplayName: 'Fixture Vendor', Active: true, Balance: 0 }],
    ['Customer', '5201', '4', '5', { GivenName: 'Ada' }, { Id: '5201', SyncToken: '5', DisplayName: 'Fixture Customer', CompanyName: 'Fixture Customer Co', Active: true, Balance: 0 }],
  ])('a %s field absent before: the whole stored record without it', async (entity, id, token, after, set, record) => {
    const attempt = attemptOf({ entity, op: 'update', id, token, before: {}, after: set, sync_token_after: after });
    const u = listUndo(rig, attempt, keyOf(entity, id, after), { ...record, ...set });
    expect(JSON.parse(textOf(await u.undo())).result).toBe('sent');
    expect(rig.posts().map(({ body }) => JSON.parse(body))).toStrictEqual([{ ...record, sparse: false }]);
  });
});
