// Sanctuary Computer (quickbooks-mcp-433): `qbo_write`'s steps 1 and 3 to 9 in contract 1.4 §24 General order (docs/contracts/quickbooks.md in
// Stacksbot), through the started server: each call passes every step but the one a case breaks, which answers, and nothing after it is asked.
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { runGeneral, type PathDeps } from '../../../src/write/general/path.js';
import { updateBody } from '../../../src/write/general/compare/form.js';
import type { Rec } from '../../../src/write/general/rules/index.js';
import type { QboWriteParams } from '../../../src/write/general/tool.js';
import { createKit } from '../../../src/write/kit.js';
import { fakePath } from '../../helpers/server.js';
import { generalCall, generalWorld, intentOk, STAMP_NOW, writeRig, type GeneralWorld } from '../write-rig.js';
import { generalVector, type GeneralScript } from './receipt-rig.js';

jest.setTimeout(30000);
const rig = writeRig();
// Each case ends at its intent, which the cap refuses where the call gets that far: the send is send.test.ts's.
afterEach(() => expect(rig.posts()).toEqual([]));

type Result = { content: { type: 'text'; text: string }[]; isError?: boolean };
const fixtureOf = (name: string): Result => JSON.parse(readFileSync(fakePath(`general/tool-results/qbo_write/${name}.json`), 'utf8'));
const block = ({ content }: Result): string => content[0].text.split('\n\n')[0];
const reasonOf = (result: Result): string => block(result).split('\n')[0];
const FAULT = { answer: { status: 500, body: '{}' } } as any;
const notOk = (reason: string, cause: string, more: Rec = {}): { answer: unknown } => ({ answer: { ok: false, reason, cause, ...more } });
const params = (name: string, record: Rec = {}): QboWriteParams => {
  const call = generalCall(name).params;
  return { ...call, record: { ...call.record, ...record } };
};

/** The server's parts, as the tool hands them to the path, for a case that gives the path a `form` of its own. */
async function directly(g: GeneralWorld, given: QboWriteParams, over: Partial<PathDeps>): Promise<Result> {
  const { mode, runtime } = await g.start();
  const { registry, sw, kit } = mode;
  return (await runGeneral('garden3d', given, { runtime, tools: { registry, sw, kit }, inGeneral: mode.inGeneral, entities: g.entities, ...over })) as Result;
}

describe('every contract call passes to its intent', () => {
  const CALLS = [
    ...['vendor', 'customer', 'account', 'class', 'item', 'purchase', 'bill', 'billpayment', 'journalentry', 'transfer', 'deposit', 'vendorcredit'].flatMap((entity) => [`${entity}-create`, `${entity}-update`]),
  ];
  it.each(CALLS)('%s', async (name) => {
    const { params: given } = generalCall(name);
    const g = generalWorld(rig, { intent: ['intent-cap.json'] });
    await g.call(given);
    const { fields, receipt } = JSON.parse(fixtureOf(`${name}-sent`).content[0].text);
    const update = given.op === 'update';
    expect(g.cmds()).toEqual(['pending', ...(update ? ['undone'] : []), 'intent']);
    expect(g.intents()).toMatchObject([{ entity: given.record.entity, op: given.op, id: given.id ?? null, sync_token: given.sync_token ?? null, fields, reason: given.reason, undo_of: null }]);
    expect((intentOk(given).answer as Rec).key).toBe(receipt);
  });
});

describe('step 1: the switches (A2.1)', () => {
  it.each<[string, (g: GeneralWorld) => void]>([
    ['unset', (g) => void delete g.env.QBO_GENERAL_WRITE_SWITCH],
    ['empty', (g) => void (g.env.QBO_GENERAL_WRITE_SWITCH = '')],
    ['a path with no file', (g) => rmSync(g.generalPath)],
  ])('the general switch %s: disabled, and categorize goes on', async (_name, set) => {
    const g = generalWorld(rig);
    set(g);
    expect(await g.call(params('vendor-create'))).toEqual(fixtureOf('vendor-create-disabled'));
    expect([g.cmds(), rig.qbo()]).toEqual([[], []]);
    await g.call({ id: '1001', reason: 'r', lines: [{ line_id: '1', account_id: '77' }] } as any, 'qbo_categorize_purchase');
    expect(g.gets()).toContain('purchase/1001');
  });
});

type Case = {
  call: string;
  /** Fields over the call's record. */
  record?: Rec;
  script?: GeneralScript;
  set?: (g: GeneralWorld) => void;
  /** The whole result's fixture, its header block's alone, or the reason line. */
  whole?: string;
  header?: string;
  reason?: string;
  cmds: string[];
  gets: string[];
};
const clean = ['pending', 'undone'];
const CASES: [string, Case][] = [
  ['1: an unclean stamp', { call: 'class-create', set: (g) => writeFileSync(g.stampPath, '{}'), whole: 'class-create-sweep', cmds: [], gets: [] }],
  ['1: both, the sweep first', { call: 'class-create', set: (g) => (writeFileSync(g.stampPath, '{}'), rmSync(g.generalPath)), whole: 'class-create-sweep', cmds: [], gets: [] }],
  ["1: categorize's switch gone", { call: 'deposit-create', set: (g) => rmSync(g.switchPath), whole: 'deposit-create-disabled', cmds: [], gets: [] }],
  ['3: pending not ok', { call: 'vendor-create', script: { pending: [notOk('failed', 'ledger')] }, reason: 'write:receipt-failed', cmds: ['pending'], gets: [] }],
  ['4: the preferences not read', { call: 'vendor-create', set: (g) => (g.books.preferences = FAULT), reason: 'http-500', cmds: ['pending'], gets: ['preferences'] }],
  ['4: no such record', { call: 'class-update', set: (g) => void delete g.books['class/5401'], header: 'class-update-not-found', cmds: ['pending'], gets: ['preferences', 'class/5401'] }],
  ['4: the record not read', { call: 'class-update', set: (g) => (g.books['class/5401'] = FAULT), reason: 'http-500', cmds: ['pending'], gets: ['preferences', 'class/5401'] }],
  ['4: a SyncToken that is no number', { call: 'class-update', set: (g) => g.edit('Class', { SyncToken: 'x' }), reason: 'fork-error', cmds: ['pending'], gets: ['preferences', 'class/5401'] }],
  ['4: a rule’s account not read', { call: 'bill-create', set: (g) => (g.books['account/84'] = FAULT), reason: 'http-500', cmds: ['pending'], gets: ['preferences', 'account/84'] }],
  ['4: the customers not read, which is not none', { call: 'customer-create', set: (g) => g.set({ onQuery: () => FAULT }), reason: 'http-500', cmds: ['pending'], gets: ['preferences', 'query'] }],
  [
    '4: a rule refuses, and an account its rules read has no type: the read answers (T4-5)',
    { call: 'bill-create', record: { DocNumber: 'Stacks_9' }, set: (g) => (g.books['account/84'] = { Account: { Id: '84', SyncToken: '0' } }), reason: 'fork-error', cmds: ['pending'], gets: ['preferences', 'account/84'] },
  ],
  [
    '4: a rule refuses, and an account its rules read fails: the read answers (T4-5)',
    { call: 'bill-create', record: { DocNumber: 'Stacks_9' }, set: (g) => (g.books['account/84'] = FAULT), reason: 'http-500', cmds: ['pending'], gets: ['preferences', 'account/84'] },
  ],
  ['5: that rule, its account read', { call: 'bill-create', record: { DocNumber: 'Stacks_9' }, reason: 'write:stacks-synced', cmds: ['pending'], gets: ['preferences', 'account/84'] }],
  ['5: closed', { call: 'bill-update', set: (g) => g.edit('Bill', { TxnDate: '2026-10-31' }), header: 'bill-update-closed', cmds: ['pending'], gets: ['preferences', 'bill/6201'] }],
  ['5: not made here', { call: 'vendor-update-inactive', header: 'vendor-update-inactive', cmds: ['pending', 'created'], gets: ['preferences', 'vendor/5101', 'query'] }],
  [
    '5: made by a create a read settled',
    {
      call: 'customer-update-read-settled-inactive',
      script: { created: ['created-read-settled.json'] },
      set: (g) => (g.books['customer/5202'] = { Customer: { Id: '5202', SyncToken: '0', DisplayName: 'A', Active: true, Balance: 0 } }),
      header: 'customer-update-read-settled-inactive',
      cmds: ['pending', 'created'],
      gets: ['preferences', 'customer/5202'],
    },
  ],
  ['5: created not ok (A1.2)', { call: 'vendor-update-inactive', script: { created: [notOk('failed', 'lock')] }, whole: 'item-create-receipt-failed', cmds: ['pending', 'created'], gets: ['preferences', 'vendor/5101'] }],
  ['5: 101 lines', { call: 'purchase-create-size', header: 'purchase-create-size', cmds: ['pending'], gets: ['preferences'] }],
  ['5: an account type changed', { call: 'account-update-account-type', header: 'account-update-account-type', cmds: ['pending'], gets: ['preferences', 'account/5301'] }],
  ['5: an undo of its create stands', { call: 'customer-update', script: { undone: ['undone-key-true.json'] }, header: 'customer-update-already-undone', cmds: clean, gets: ['preferences', 'customer/5201'] }],
  ['5: undone not ok (A1.2)', { call: 'customer-update', script: { undone: ['undone-lock-busy.json'] }, whole: 'item-create-receipt-failed', cmds: clean, gets: ['preferences', 'customer/5201'] }],
  ['5: undone, and the version old: undone', { call: 'customer-update', script: { undone: ['undone-key-true.json'] }, set: (g) => g.edit('Customer', { SyncToken: '5' }), reason: 'write:already-undone', cmds: clean, gets: ['preferences', 'customer/5201'] }],
  ['6: the version moved', { call: 'purchase-update', set: (g) => g.edit('Purchase', { SyncToken: '6' }), whole: 'purchase-update-stale', cmds: clean, gets: ['preferences', 'purchase/6101', 'account/36', 'account/77'] }],
  [
    '6: moved to what was asked: stale, not noop',
    { call: 'journalentry-update', set: (g) => g.edit('JournalEntry', { SyncToken: '3', PrivateNote: 'Fixture memo' }), reason: 'write:stale', cmds: clean, gets: ['preferences', 'journalentry/6401', 'account/77'] },
  ],
  ['7: nothing changes', { call: 'journalentry-update', set: (g) => g.edit('JournalEntry', { PrivateNote: 'Fixture memo' }), header: 'journalentry-update-noop', cmds: clean, gets: ['preferences', 'journalentry/6401', 'account/77'] }],
  [
    '7: nothing changes but the name a reference was read under (d-20261214-101837395)',
    { call: 'purchase-update', set: (g) => g.edit('Purchase', { EntityRef: { value: '5101', type: 'Vendor', name: 'Renamed' } }), reason: 'write:noop', cmds: clean, gets: ['preferences', 'purchase/6101', 'account/36', 'account/77'] },
  ],
  ['9: the cap', { call: 'account-create', script: { intent: ['intent-cap.json'] }, whole: 'account-create-cap', cmds: ['pending', 'intent'], gets: ['preferences'] }],
  ['9: undone under the lock', { call: 'customer-update', script: { intent: ['intent-already-undone.json'] }, header: 'customer-update-already-undone', cmds: [...clean, 'intent'], gets: ['preferences', 'customer/5201'] }],
  ['9: the intent not ok', { call: 'item-create', script: { intent: [notOk('write:receipt-failed', 'ledger')] }, whole: 'item-create-receipt-failed', cmds: ['pending', 'intent'], gets: ['preferences'] }],
  [
    '9: its line appended, its row refused',
    { call: 'item-create', script: { intent: [notOk('write:receipt-failed', 'notion', { key: 'quickbooks-write:garden3d:g:item:new:0:1' })] }, whole: 'receipt-failed-appended', cmds: ['pending', 'intent'], gets: ['preferences'] },
  ],
  ["9: an answer off its row (A1.2)", { call: 'item-create', script: { intent: [{ answer: { ok: true } }] }, whole: 'item-create-receipt-failed', cmds: ['pending', 'intent'], gets: ['preferences'] }],
  ["9: an undo's refusal, which no write is given", { call: 'item-create', script: { intent: ['intent-busy.json'] }, whole: 'item-create-receipt-failed', cmds: ['pending', 'intent'], gets: ['preferences'] }],
];

describe('the first step that refuses answers, and no later one runs (A1.1)', () => {
  it.each(CASES)('%s', async (_name, { call, record, script = {}, set, whole, header, reason, cmds, gets }) => {
    const given = params(call, record);
    // Past the step a case breaks, an intent would be asked, and answered.
    const g = generalWorld(rig, { intent: [intentOk(given)], ...script });
    set?.(g);
    const result: Result = await g.call(given);
    expect(result.isError).toBe(true);
    if (whole !== undefined) expect(result).toEqual(fixtureOf(whole));
    if (header !== undefined) expect(block(result)).toBe(block(fixtureOf(header)));
    if (reason !== undefined) expect(reasonOf(result)).toBe(`reason: ${reason}`);
    expect([g.cmds(), g.gets()]).toEqual([cmds, gets]);
  });

  it('3: the call can’t open: its own 1.0 reason, and nothing is asked', async () => {
    const g = generalWorld(rig);
    rig.stacks = (await import('../../fakes/stacks-token.js')).stacksFake({ byKey: { garden3d: '403.json' } });
    expect(reasonOf(await g.call(params('vendor-create')))).toBe('reason: stacks-auth');
    expect([g.cmds(), g.gets()]).toEqual([[], []]);
  });

  it('5: a linked transaction QuickBooks hasn’t is refused after every rule', async () => {
    const linked = { Amount: 120, LinkedTxn: [{ TxnId: '6201', TxnType: 'Bill' }] };
    const Line = [linked, { Amount: 1, LinkedTxn: [{ TxnId: '07', TxnType: 'VendorCredit' }] }];
    const given = params('billpayment-create', { Line });
    const g = generalWorld(rig, { pending: ['pending-empty.json', 'pending-empty.json'], intent: [intentOk(given)] });
    expect(reasonOf(await g.call(given))).toBe('reason: write:not-found');
    expect(g.gets().at(-1)).toBe('vendorcredit/7');
    expect(reasonOf(await g.call({ ...given, record: { ...given.record, TxnDate: '2026-10-31' } }))).toBe('reason: write:closed');
    expect(g.gets().filter((path) => path === 'vendorcredit/7')).toHaveLength(1);
    expect(g.cmds()).toEqual(['pending', 'pending']);
  });

  it('5: on an update the linked transaction is read before undone is asked (T5-2)', async () => {
    const given = params('billpayment-update', { Line: [{ Amount: 120, LinkedTxn: [{ TxnId: '6201', TxnType: 'Bill' }] }, { Amount: 1, LinkedTxn: [{ TxnId: '7', TxnType: 'VendorCredit' }] }] });
    const g = generalWorld(rig, { undone: ['undone-key-true.json'], intent: [intentOk(given)] });
    expect(reasonOf(await g.call(given))).toBe('reason: write:not-found');
    expect(g.cmds()).toEqual(['pending']);
  });

  it('8: a body that isn’t the fetched record outside the changes', async () => {
    const given = params('transfer-update');
    const g = generalWorld(rig, { intent: [intentOk(given)] });
    const form: typeof updateBody = (request) => {
      const built = updateBody(request);
      return built.ok ? { ...built, body: { ...built.body, Amount: 301 } } : built;
    };
    expect(await directly(g, given, { form })).toEqual(fixtureOf('transfer-update-diff'));
    expect(g.cmds()).toEqual(clean);
  });

  it('a throw in a step is fork-error, with nothing asked after it', async () => {
    const given = params('transfer-update');
    const g = generalWorld(rig, { intent: [intentOk(given)] });
    const form = () => {
      throw new Error('a bug');
    };
    expect(reasonOf(await directly(g, given, { form }))).toBe('reason: fork-error');
    expect(g.cmds()).toEqual(clean);
  });

  it('an entity no family holds is write:entity, the registration list’s backstop', async () => {
    const g = generalWorld(rig);
    expect(block(await directly(g, params('vendor-create'), { entities: new Map() }))).toBe(block(fixtureOf('entity')));
    expect([g.cmds(), rig.qbo()]).toEqual([[], []]);
  });

  it('a record with a key its entity doesn’t list never reaches the handler (AN5)', async () => {
    const g = generalWorld(rig);
    const result = await g.call(params('vendor-create', { OpeningBalance: 1 }));
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Input validation error');
    expect([g.cmds(), rig.net.calls]).toEqual([[], []]);
  });
});

describe('step 4: the query limit (A4.6)', () => {
  it('a 21st page of customers is never asked for', async () => {
    const given = params('customer-create');
    const g = generalWorld(rig, { intent: [intentOk(given)] });
    const page = Array.from({ length: 1000 }, (_, i) => ({ Id: String(i + 1), CompanyName: `C${i}` }));
    g.set({ onQuery: () => ({ QueryResponse: { Customer: page } }) });
    expect(await g.call(given)).toEqual(fixtureOf('query-limit'));
    expect(g.gets()).toEqual(['preferences', ...Array(20).fill('query')]);
    expect(g.cmds()).toEqual(['pending']);
  });
});

describe('step 9 asks the switches again (A2.4)', () => {
  const [old] = generalVector('pending-ok.json').answer.intents;
  const pending = { answer: { ok: true, intents: [{ ...old, intent: { ...old.intent, at: new Date(STAMP_NOW - 11 * 60_000).toISOString() } }] } };
  const given = params('vendor-create');
  const script: GeneralScript = { pending: [pending], outcome: [{ answer: { ok: true, notion: true } }], intent: [intentOk(given)] };
  /** The pending purchase, landed as something else. */
  const landed = (g: GeneralWorld): void => g.edit('Purchase', { SyncToken: '6', EntityRef: { value: '5102', type: 'Vendor' } });

  it('its own settle found a sent-diff: both files go, and nothing is asked for this call', async () => {
    const g = generalWorld(rig, script);
    landed(g);
    expect(await g.call(given)).toEqual(fixtureOf('vendor-create-disabled'));
    expect(g.cmds()).toEqual(['pending', 'outcome']);
    expect([g.switchPath, g.generalPath].map(existsSync)).toEqual([false, false]);
  });

  it('the same with a file that will not go: the call’s answer tells a person', async () => {
    const g = generalWorld(rig, script);
    landed(g);
    const { fs } = createKit();
    const unlink = (async () => {
      throw Object.assign(new Error('no'), { code: 'EPERM' });
    }) as typeof fs.unlink;
    await g.start({ fs: { stat: fs.stat, unlink } });
    const [{ text }] = fixtureOf('vendor-create-disabled').content;
    expect(await g.call(given)).toEqual({ isError: true, content: [{ type: 'text', text: `${text} The switch file couldn't be deleted; delete it by hand.` }] });
    expect(g.cmds()).toEqual(['pending', 'outcome']);
  });

  it.each(['switchPath', 'generalPath'] as const)('%s deleted while the call reads', async (which) => {
    const g = generalWorld(rig, { intent: [intentOk(given)] });
    g.set({ onGet: (path) => path === 'preferences' && rmSync(g[which]) });
    expect(await g.call(given)).toEqual(fixtureOf('vendor-create-disabled'));
    expect(g.cmds()).toEqual(['pending']);
  });
});
