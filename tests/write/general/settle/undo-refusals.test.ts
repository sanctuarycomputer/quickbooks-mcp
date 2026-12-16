// Sanctuary Computer (quickbooks-mcp-444): what an undo refuses before it sends, contract 1.4 §27's start and kinds (docs/contracts/
// quickbooks.md in Stacksbot): each refusal's reason, no intent asked but by the intent's own, and no POST.
import { describe, expect, it, jest } from '@jest/globals';
import { CLEAR } from '../../../../src/write/general/compare/record.js';
import type { UndoPlan } from '../../../../src/write/general/path.js';
import type { Rec } from '../../../../src/write/general/rules/index.js';
import { generalCall, writeRig } from '../../write-rig.js';
import { madeBooks, madeRecord, OK, unanswered } from './settle-rig.js';
import { attemptOf, found, KINDS, lineOf, reasonOf, taken, textOf, undoFixture, undoing, VENDOR_5102, type Kind } from './undo-rig.js';

jest.setTimeout(30000);
const rig = writeRig();
const TRUE = { answer: { ok: true, undone: true } };
const FALSE = { answer: { ok: true, undone: false } };
const NOT_OK = { answer: { ok: false, reason: 'failed', cause: 'lock' } };
const FAULT = { answer: { status: 500, body: JSON.stringify({ Fault: { Error: [{ code: '10000', Message: 'm' }], type: 'SystemFault' } }) } };
const giving = (fields: Rec, entity?: string): UndoPlan => async () => ({ ok: true, fields, ...(entity === undefined ? {} : { entity }) });
type Undoing = ReturnType<typeof undoing>;
/** Runs it: the answer's text, with no intent asked and nothing sent. */
async function refusedBy({ g, run }: Undoing): Promise<string> {
  const result = await run();
  expect(result.isError).toBe(true);
  expect(g.cmds()).not.toContain('intent');
  expect(rig.posts()).toEqual([]);
  return textOf(result);
}
const UNDONE = textOf(undoFixture('already-undone'));
const reason = (text: string): string => text.split('\n')[0];

describe('an undo that stands (A2.5)', () => {
  it.each<[string, Rec[], Rec[]]>([
    ['by key', [TRUE], [{ key: KINDS.restore.attempt.intent.key }]],
    ['by entity and id alone', [FALSE, TRUE], [{ key: KINDS.restore.attempt.intent.key }, { entity: 'Purchase', id: '6101' }]],
  ])('%s is write:already-undone, before any read of QuickBooks', async (_name, undone, asked) => {
    const u = undoing(rig, 'restore', { undone: undone as any });
    expect(await refusedBy(u)).toBe(UNDONE);
    const requests = u.g.general.requests() as Rec[];
    expect(requests.filter(({ cmd }) => cmd === 'undone')).toEqual(asked.map((of) => ({ cmd: 'undone', company: 'garden3d', family: 'general', ...of })));
    expect([u.g.gets(), u.given]).toEqual([[], []]);
  });

  it('a create’s is asked by the Id it made, in QuickBooks’ form', async () => {
    const attempt = { ...KINDS.inactivate.attempt, id_after: '05102' };
    const u = undoing(rig, 'inactivate', { undone: [FALSE, TRUE] }, { attempt });
    await refusedBy(u);
    expect((u.g.general.requests() as Rec[]).at(-1)).toMatchObject({ cmd: 'undone', entity: 'Vendor', id: '5102' });
  });

  it.each<[string, Rec[]]>([
    ['by key', [NOT_OK]],
    ['by entity and id', [FALSE, NOT_OK]],
  ])('not answered %s is write:receipt-failed', async (_name, undone) => {
    expect(reason(await refusedBy(undoing(rig, 'restore', { undone: undone as any })))).toBe('reason: write:receipt-failed');
  });

  it.each([
    ['already-undone', UNDONE],
    ['busy', textOf(undoFixture('busy'))],
  ])('the intent’s own %s is the answer, and nothing is sent', async (name, text) => {
    const { g, run } = undoing(rig, 'restore', { intent: [`intent-${name}.json`] });
    expect(textOf(await run())).toBe(text);
    expect(g.intents()).toHaveLength(1);
    expect(rig.posts()).toEqual([]);
  });

  it('an intent appended and then failed answers its receipt', async () => {
    const { key } = KINDS.restore;
    const { run } = undoing(rig, 'restore', { intent: [{ answer: { ok: false, reason: 'write:receipt-failed', cause: 'notion', key } }] });
    expect(textOf(await run())).toContain(`receipt: ${key}`);
    expect(rig.posts()).toEqual([]);
  });

  it.each<[string, Rec, number]>([
    ['early', { undone: [TRUE] }, 0],
    ['from the intent', { intent: ['intent-already-undone.json'] }, 1],
  ])('an update after its create’s undo is write:already-undone, %s', async (_name, script, intents) => {
    const { g } = undoing(rig, 'restore', script);
    expect(textOf(await g.call(generalCall('class-update').params))).toBe("reason: write:already-undone\n\nAn undo of this record's create stands; nothing was sent.");
    expect(g.intents()).toHaveLength(intents);
    expect(rig.posts()).toEqual([]);
  });
});

describe('what may not be undone (A2.6)', () => {
  it('an undo', async () => {
    const attempt = attemptOf({ op: 'restore', undo_of: 'quickbooks-write:garden3d:g:purchase:6101:4:1' });
    expect(await refusedBy(undoing(rig, 'restore', {}, { attempt }))).toBe(textOf(undoFixture('undo-of-undo')));
  });

  it.each(['failed', 'stale', 'unsettled', 'refused'])('an attempt that ended %s', async (result) => {
    const u = undoing(rig, 'restore', {}, { attempt: attemptOf({ result }) });
    expect(await refusedBy(u)).toBe(textOf(undoFixture('not-sent')));
    expect(u.g.cmds()).toEqual(['lookup']);
  });

  it('a sent-diff may be', async () => {
    const { run } = undoing(rig, 'restore', {}, { attempt: attemptOf({ result: 'sent-diff' }) });
    expect(lineOf(await run())).toMatchObject({ result: 'sent' });
  });

  it('a receipt the company has no attempt for', async () => {
    expect(await refusedBy(undoing(rig, 'restore', { lookup: ['lookup-not-found.json'] }))).toBe(textOf(undoFixture('not-sent')));
  });

  const two = attemptOf({ after: { EntityRef: { value: '5101', type: 'Vendor' }, PrivateNote: 'n' } });
  const { fields: reversal } = KINDS.reverse.plan;
  const ANSWERS: [string, Kind, UndoPlan, Rec?][] = [
    ['another entity for a restore', 'restore', giving({ EntityRef: CLEAR }, 'Vendor')],
    ['another entity for an inactivate', 'inactivate', giving({ Active: false }, 'Customer')],
    ['a field too many', 'restore', giving({ EntityRef: CLEAR, PrivateNote: 'n' })],
    ['another field', 'restore', giving({ PrivateNote: 'n' })],
    ['a field too few', 'restore', giving({ PrivateNote: 'n' }), two],
    ['a field that is undefined', 'restore', giving({ EntityRef: undefined, PrivateNote: 'n' }), two],
    ['Active true for an inactivate', 'inactivate', giving({ Active: true })],
    ['more than Active for an inactivate', 'inactivate', giving({ Active: false, DisplayName: 'x' })],
    ['a clear on an inactivate', 'inactivate', giving({ Active: CLEAR })],
    ['a clear on a reversal', 'reverse', giving({ ...reversal, PrivateNote: CLEAR }, 'JournalEntry')],
    ['a Deposit to reverse a Purchase', 'reverse', giving(reversal, 'Deposit')],
    ['an entity no one has', 'reverse', giving(reversal, 'constructor')],
  ];
  it.each(ANSWERS.map(([name, kind, plan, attempt = KINDS[kind].attempt]) => ({ name, kind, plan, attempt })))('a plan that answers $name is fork-error', async ({ kind, plan, attempt }) => {
    expect(reason(await refusedBy(undoing(rig, kind, {}, { plan, attempt: attempt as any })))).toBe('reason: fork-error');
  });

  // Contract §27 Reversals: each original, and what may reverse it. A closed date, so one that passes the check is refused by a rule, never sent.
  const IDS: Record<string, string> = { Purchase: '6101', JournalEntry: '6401', Transfer: '6501', Deposit: '6601', Bill: '6201', BillPayment: '6301', VendorCredit: '6701' };
  it.each([
    ['Purchase', 'Purchase', true],
    ['Purchase', 'JournalEntry', true],
    ['JournalEntry', 'JournalEntry', true],
    ['JournalEntry', 'Purchase', false],
    ['Transfer', 'Transfer', true],
    ['Transfer', 'JournalEntry', false],
    ['Deposit', 'JournalEntry', true],
    ['Deposit', 'Deposit', false],
    ['Bill', 'Bill', false],
    ['Bill', 'VendorCredit', false],
    ['BillPayment', 'JournalEntry', false],
    ['VendorCredit', 'Bill', false],
  ])('a %s reversed by a %s: %s', async (entity, by, allowed) => {
    const attempt = attemptOf({ entity, op: 'create', after: { TxnDate: '2026-12-01' }, id_after: IDS[entity] });
    const text = await refusedBy(undoing(rig, 'reverse', {}, { attempt, plan: giving({ TxnDate: '2026-10-31' }, by) }));
    expect(reason(text)).toBe(allowed ? 'reason: write:closed' : 'reason: fork-error');
  });

  it('a plan’s own refusal is the answer', async () => {
    const plan: UndoPlan = async () => ({ ok: false, reason: 'write:no-reversal', detail: { case: 'bill' } });
    expect(await refusedBy(undoing(rig, 'reverse', {}, { plan }))).toBe(textOf(undoFixture('no-reversal-bill')));
  });

  it('a plan that throws is fork-error', async () => {
    const plan: UndoPlan = async () => {
      throw new Error('a bug');
    };
    expect(reason(await refusedBy(undoing(rig, 'restore', {}, { plan })))).toBe('reason: fork-error');
  });

  it.each<[string, (g: Undoing['g']) => void]>([
    ['the attempt’s', ({ entities }) => void entities.delete('Purchase')],
    ['the reversing', ({ entities }) => void entities.delete('JournalEntry')],
  ])('%s entity held by no family is fork-error', async (_name, drop) => {
    const u = undoing(rig, 'reverse');
    drop(u.g);
    expect(reason(await refusedBy(u))).toBe('reason: fork-error');
  });
});

describe('a create a read settled needs its Id said back (A2.7)', () => {
  const attempt = attemptOf({ entity: 'Customer', op: 'create', after: { DisplayName: 'Fixture Customer' }, id_after: '5202', sync_token_after: '0', settled_by: 'read' });
  const CUSTOMER = { Id: '5202', SyncToken: '0', DisplayName: 'Fixture Customer', Active: true, Balance: 0 };
  const CREATED = { answer: { ok: true, created: true, settled_by: 'read' } };
  const customer = (params: Rec, query: Rec = {}) => {
    const u = undoing(rig, 'inactivate', { created: [CREATED], intent: [taken('quickbooks-write:garden3d:g:customer:5202:0:1')] }, { attempt, params });
    u.g.books['customer/5202'] = { Customer: CUSTOMER };
    u.g.set({
      onQuery: () => ({ QueryResponse: query }),
      post: () => ({ status: 200, body: JSON.stringify({ Customer: { ...CUSTOMER, Active: false, DisplayName: 'Fixture Customer (deleted)', SyncToken: '1' } }) }),
    });
    return u;
  };

  it.each<[string, Rec]>([
    ['none', {}],
    ['another', { confirm_id: '5201' }],
    ['an empty one', { confirm_id: '' }],
  ])('%s given is write:confirm-id, before anything else is asked', async (_name, params) => {
    const u = customer(params);
    expect(await refusedBy(u)).toBe(textOf(undoFixture('confirm-id')));
    expect(u.g.cmds()).toEqual(['lookup']);
  });

  it.each(['5202', '05202'])('its own, as %s: the inactivate is sent', async (confirm_id) => {
    expect(await customer({ confirm_id }).run()).toEqual(undoFixture('read-settled-sent'));
    expect(rig.posts()).toHaveLength(1);
  });

  it('its own, but an Invoice names it: write:stacks-synced', async () => {
    const u = customer({ confirm_id: '5202' }, { Invoice: [{ Id: '1', SyncToken: '0', CustomerRef: { value: '5202' } }] });
    expect(reason(await refusedBy(u))).toBe('reason: write:stacks-synced');
  });

  it('qbo_write may still not make it inactive', async () => {
    const { g } = customer({});
    const result = await g.call({ op: 'update', id: '5202', sync_token: '0', reason: 'r', record: { entity: 'Customer', Active: false } } as any);
    expect(reasonOf(result)).toBe('reason: write:inactive');
    expect(rig.posts()).toEqual([]);
  });

  it('a confirm_id opens nothing for a create its own send settled, where created says a read did', async () => {
    const u = undoing(rig, 'inactivate', { created: [CREATED] }, { params: { confirm_id: '5102' } });
    expect(reason(await refusedBy(u))).toBe('reason: write:inactive');
  });
});

describe('an attempt still open is settled first (A2.8)', () => {
  const lost = (told: Rec = {}) => attemptOf({ minutes: 20, result: 'unknown', ...told });

  it.each([null, 'unknown'])('an update whose outcome is %s: settled sent by a read, then undone', async (result) => {
    const attempt = lost({ result });
    const { g, run } = undoing(rig, 'restore', { lookup: [found(attempt), found(attemptOf({ minutes: 20 }))], outcome: [OK, OK] }, { attempt });
    expect(await run()).toEqual(undoFixture('restore-sent'));
    expect(g.outcomes()).toMatchObject([{ key: attempt.intent.key, result: 'sent' }, { key: KINDS.restore.key, result: 'sent' }]);
    expect(g.cmds().slice(0, 4)).toEqual(['lookup', 'outcome', 'lookup', 'pending']);
  });

  const made = (minutes: number) => attemptOf({ entity: 'Vendor', op: 'create', after: { DisplayName: 'Fixture Vendor Two' }, minutes, result: 'unknown' });
  it('a create: settled by a read, so its undo needs the Id said back', async () => {
    const attempt = made(20);
    const settled = { ...attempt, result: 'sent', id_after: '5102', sync_token_after: '0', settled_by: 'read' };
    const books = madeBooks({ Vendor: [madeRecord({ DisplayName: 'Fixture Vendor Two' }, '5102', attempt.intent.at as string)] });
    const u = undoing(rig, 'inactivate', { lookup: [found(attempt), found(attempt), found(settled)], created: [{ answer: { ok: true, created: false, settled_by: null } }] }, { attempt });
    u.g.set({ onQuery: books.onQuery });
    expect(await refusedBy(u)).toBe(textOf(undoFixture('confirm-id')));
    expect(u.g.outcomes()).toMatchObject([{ key: attempt.intent.key, result: 'sent', id_after: '5102', settled_by: 'read' }]);
  });

  it('settled failed, it was never sent: write:not-sent', async () => {
    const attempt = lost();
    const u = undoing(rig, 'restore', { lookup: [found(attempt), found({ ...attempt, result: 'failed' })], outcome: [OK] }, { attempt });
    expect(await refusedBy(u)).toBe(textOf(undoFixture('not-sent')));
  });

  it.each([
    ['an update', () => attemptOf({ minutes: 9, result: 'unknown' })],
    ['a create', () => made(9)],
  ])('%s under 10 minutes old is write:unknown, with nothing read', async (_name, of) => {
    const u = undoing(rig, 'restore', {}, { attempt: of() });
    expect(await refusedBy(u)).toBe(textOf(undoFixture('unknown')));
    expect([u.g.cmds(), u.g.gets()]).toEqual([['lookup'], []]);
  });

  it('at exactly 10 minutes it is settled', async () => {
    const attempt = lost({ minutes: 10 });
    const u = undoing(rig, 'restore', { lookup: [found(attempt), found(attemptOf())], outcome: [OK, OK] }, { attempt });
    await u.run();
    expect(u.g.outcomes()).toHaveLength(2);
  });

  it('one its settle can’t decide is write:unknown', async () => {
    const attempt = lost();
    const u = undoing(rig, 'restore', { lookup: [found(attempt), found(attempt)], outcome: [OK] }, { attempt });
    u.g.books['purchase/6101'] = FAULT;
    expect(await refusedBy(u)).toBe(textOf(undoFixture('unknown')));
  });
});

describe('the other attempts, and the reads (A2.13)', () => {
  it('an older unanswered undo of the same attempt, which never landed, is settled first, and blocks nothing', async () => {
    const stuck = attemptOf({ op: 'restore', token: '6', minutes: 20, result: 'unknown', before: { EntityRef: { value: '5101', type: 'Vendor' } }, after: {}, undo_of: KINDS.restore.attempt.intent.key });
    const key = 'quickbooks-write:garden3d:g:purchase:6101:6:2';
    const { g, run } = undoing(rig, 'restore', { pending: [{ answer: { ok: true, intents: [stuck] } }], outcome: [OK, OK], intent: [taken(key)] });
    expect(lineOf(await run())).toMatchObject({ result: 'sent', receipt: key });
    expect(g.cmds()).toEqual(['lookup', 'pending', 'outcome', 'undone', 'undone', 'intent', 'outcome']);
    expect(g.outcomes()).toMatchObject([{ key: stuck.intent.key, result: 'failed' }, { key, result: 'sent' }]);
  });

  it('a pending list not given is write:receipt-failed', async () => {
    expect(await refusedBy(undoing(rig, 'restore', { pending: [NOT_OK] }))).toBe("reason: write:receipt-failed\n\nThe receipt command couldn't list pending writes; nothing was sent.");
  });

  it('a lookup not ok for another cause is write:receipt-failed', async () => {
    expect(reason(await refusedBy(undoing(rig, 'restore', { lookup: [NOT_OK] })))).toBe('reason: write:receipt-failed');
  });

  it('a record gone is write:not-found, and the plan isn’t asked', async () => {
    const u = undoing(rig, 'restore');
    delete u.g.books['purchase/6101'];
    expect([reason(await refusedBy(u)), u.given]).toEqual(['reason: write:not-found', []]);
  });

  it.each(['purchase/6101', 'preferences'])('a GET of %s that fails answers its own reason', async (path) => {
    const u = undoing(rig, 'restore');
    u.g.books[path] = FAULT;
    expect([reason(await refusedBy(u)), u.given]).toEqual(['reason: http-500', []]);
  });
});

describe('a line nested past 100 levels (A3.4)', () => {
  const nested = (levels: number): Rec => {
    let value: Rec = {};
    for (let i = 1; i < levels; i++) value = { a: value };
    return value;
  };
  /** `after` is the first level. */
  const deep = (levels: number, told: Rec = {}) => attemptOf({ after: { EntityRef: nested(levels - 1) }, ...told });

  it('looked up 101 deep is write:receipt-failed, with nothing read', async () => {
    const u = undoing(rig, 'restore', {}, { attempt: deep(101) });
    expect(reason(await refusedBy(u))).toBe('reason: write:receipt-failed');
    expect([u.g.cmds(), u.g.gets()]).toEqual([['lookup'], []]);
  });

  it('100 deep it goes on', async () => {
    expect(lineOf(await undoing(rig, 'restore', {}, { attempt: deep(100) }).run())).toMatchObject({ result: 'sent' });
  });

  it('101 deep when looked up again after its settle, the same', async () => {
    const attempt = attemptOf({ minutes: 20, result: 'unknown' });
    const u = undoing(rig, 'restore', { lookup: [found(attempt), found(deep(101))], outcome: [OK] }, { attempt });
    expect(reason(await refusedBy(u))).toBe('reason: write:receipt-failed');
    expect(u.g.cmds()).toEqual(['lookup', 'outcome', 'lookup']);
  });
});

describe('the guard’s query limit', () => {
  const PAGE = { QueryResponse: { Class: Array.from({ length: 1000 }, (_, i) => ({ Id: String(i + 1), SyncToken: '0', Name: 'x' })) } };
  const lost = unanswered('class-create', { minutes: 20 });

  it('met settling another attempt’s create: that waits, and an undo that needs no query goes on', async () => {
    const { g, run } = undoing(rig, 'restore', { pending: [{ answer: { ok: true, intents: [lost] } }] });
    g.set({ onQuery: () => PAGE });
    expect(await run()).toEqual(undoFixture('restore-sent'));
    expect(g.outcomes()).toHaveLength(1);
    expect(g.gets().filter((path) => path === 'query')).toHaveLength(20);
  });

  it('met settling its own attempt: write:query-limit', async () => {
    const u = undoing(rig, 'inactivate', {}, { attempt: lost as any });
    u.g.set({ onQuery: () => PAGE });
    expect(reason(await refusedBy(u))).toBe('reason: write:query-limit');
    expect(u.g.outcomes()).toEqual([]);
  });
});

it('an inactivate of a record already inactive is write:noop', async () => {
  const u = undoing(rig, 'inactivate');
  u.g.books['vendor/5102'] = { Vendor: { ...VENDOR_5102, Active: false } };
  expect(reason(await refusedBy(u))).toBe('reason: write:noop');
});
