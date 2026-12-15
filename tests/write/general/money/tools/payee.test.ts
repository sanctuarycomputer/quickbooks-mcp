// Sanctuary Computer (quickbooks-mcp-435): a payee's read and the name sent with it, contract 1.4 §24 (docs/contracts/quickbooks.md in
// Stacksbot), through the started server.
import { describe, expect, it, jest } from '@jest/globals';
import { writeRig } from '../../../write-rig.js';
import { FAILED, moneyWorld, reasonOf, RECEIVABLE, resultOf, textOf } from './rig.js';

jest.setTimeout(30000);
const rig = writeRig();

const WRONG = 'Wrong Name';
const line = (PostingType: string, value: string, Type: string, id: string, name?: string) => ({
  DetailType: 'JournalEntryLineDetail',
  Amount: 50,
  JournalEntryLineDetail: { PostingType, AccountRef: { value }, Entity: { EntityRef: { value: id, ...(name === undefined ? {} : { name }) }, Type } },
});

describe('a payee (C2.3)', () => {
  it.each([
    ['Vendor', '5101', 'vendor/5101', 'Fixture Vendor'],
    ['Customer', '5201', 'customer/5201', 'Fixture Customer'],
  ])("that is a %s is read as one, and a Purchase is sent and receipted with its stored name", async (type, value, path, name) => {
    const { g, call, bodies } = moneyWorld(rig, 'purchase-create', { EntityRef: { value, name: WRONG, type } });
    expect(resultOf(await call())).toBe('sent');
    expect(g.gets().filter((got) => /^(vendor|customer)\//.test(got))).toEqual([path]);
    expect(bodies().map(({ EntityRef }) => EntityRef)).toStrictEqual([{ value, name, type }]);
    expect((g.intents()[0] as any).after.EntityRef).toStrictEqual({ value, name, type });
    expect(JSON.stringify([rig.posts().map(({ body }) => body), g.intents()])).not.toContain(WRONG);
  });
  it('on each journal line is read by its own type', async () => {
    const { g, call, bodies } = moneyWorld(rig, 'journalentry-create', { Line: [line('Debit', '77', 'Vendor', '5101', WRONG), line('Credit', '35', 'Customer', '5201', WRONG)] });
    expect(resultOf(await call())).toBe('sent');
    expect(g.gets().filter((got) => /^(vendor|customer)\//.test(got))).toEqual(['vendor/5101', 'customer/5201']);
    expect(bodies()[0].Line).toStrictEqual([line('Debit', '77', 'Vendor', '5101', 'Fixture Vendor'), line('Credit', '35', 'Customer', '5201', 'Fixture Customer')]);
    expect((g.intents()[0] as any).after.Line).toStrictEqual(bodies()[0].Line);
    expect(JSON.stringify([rig.posts().map(({ body }) => body), g.intents()])).not.toContain(WRONG);
  });
});

describe('a payee QuickBooks has not (C2.4)', () => {
  const MISSING = { EntityRef: { value: '5999', type: 'Vendor' } };
  it.each(['purchase-create', 'purchase-update'])('%s is write:not-found, with nothing sent', async (name) => {
    const { g, call, bodies } = moneyWorld(rig, name, MISSING);
    // What the receipt command had been asked when the payee was read: every rule's ask, undone's on an update, came first.
    let askedBefore: string[] = [];
    g.set({ onGet: (path) => void (path === 'vendor/5999' && (askedBefore = g.cmds())) });
    expect(reasonOf(await call())).toBe('reason: write:not-found');
    expect(g.gets().at(-1)).toBe('vendor/5999');
    const asked = name === 'purchase-update' ? ['pending', 'undone'] : ['pending'];
    expect([askedBefore, g.cmds()]).toEqual([asked, asked]);
    expect(bodies()).toEqual([]);
  });
  it('is not looked for when the record has moved on: stale', async () => {
    const { g, call } = moneyWorld(rig, 'purchase-update', MISSING);
    g.edit('Purchase', { SyncToken: '6' });
    expect(reasonOf(await call())).toBe('reason: write:stale');
    expect(g.gets()).not.toContain('vendor/5999');
  });
  it("nor when a rule refuses first: that rule's reason", async () => {
    const { g, call } = moneyWorld(rig, 'purchase-create', { ...MISSING, AccountRef: { value: '32' } });
    g.books['account/32'] = RECEIVABLE;
    expect(reasonOf(await call())).toBe('reason: write:stacks-synced');
    expect(g.gets()).not.toContain('vendor/5999');
  });
});

describe('a payee of another type (C2.5)', () => {
  it.each<[string, Record<string, unknown>]>([
    ['purchase-create', { EntityRef: { value: '5101', type: 'Employee' } }],
    ['journalentry-create', { Line: [line('Debit', '77', 'Employee', '5101'), line('Credit', '35', 'Vendor', '5101')] }],
  ])('is refused with the call: %s', async (name, record) => {
    const { g, call } = moneyWorld(rig, name, record);
    const result = await call();
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('MCP error -32602: Input validation error: Invalid arguments for tool qbo_write: Invalid input at params.record');
    expect([g.gets(), g.cmds(), rig.posts()]).toEqual([[], [], []]);
  });
});

describe('a payee whose read fails (C2.8)', () => {
  it("answers the read's own reason, with no intent and nothing sent", async () => {
    const { g, call } = moneyWorld(rig, 'purchase-create');
    g.books['vendor/5101'] = FAILED;
    expect(reasonOf(await call())).toBe('reason: http-500');
    expect([g.cmds(), rig.posts()]).toEqual([['pending'], []]);
  });
});
