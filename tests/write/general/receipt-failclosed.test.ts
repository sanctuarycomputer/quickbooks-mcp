// Sanctuary Computer (quickbooks-mcp-445): the general receipt client fails closed (GH1, GI1). Every answer that isn't exactly its §28 row's,
// about this request, is `write:receipt-failed` with cause `command`; so is a run that fails. Each case starts from an answer the client
// reads ok (the `baseline` cases) and changes one thing. That nothing is sent on it is the general path's own test (433, GI2).
import { EventEmitter } from 'events';
import { PassThrough } from 'stream';
import { jest } from '@jest/globals';
import { askCreated, askIntent, askLookup, askOutcome, askPending, askUndone, type GeneralIntent, type ReceiptDoor } from '../../../src/write/general-receipt.js';
import { RECEIPT_TIMEOUT_MS } from '../../../src/write/receipt-cmd.js';
import { doorTo, generalFake, generalVector, type GeneralScript } from './receipt-rig.js';

type Json = Record<string, any>;
const FAILED = { ok: false, reason: 'write:receipt-failed', cause: 'command' };
const CO = 'garden3d';
const KEY = 'quickbooks-write:garden3d:g:purchase:6101:5:1';

const { cmd: _cmd, company: _company, family: _family, ...UPDATE } = generalVector('intent-update-ok.json').request;
const { cmd: _cmd2, company: _company2, family: _family2, key: _key, ...SENT } = generalVector('outcome-sent.json').request;

/** Each row: its request through the client, and an answer it reads ok. */
const ROWS: Record<string, { ask: (door: ReceiptDoor) => Promise<unknown>; ok: () => Json }> = {
  pending: { ask: (door) => askPending(door, CO), ok: () => generalVector('pending-ok.json').answer },
  lookup: { ask: (door) => askLookup(door, CO, KEY), ok: () => generalVector('lookup-ok.json').answer },
  created: { ask: (door) => askCreated(door, CO, 'Vendor', '5102'), ok: () => generalVector('created-true.json').answer },
  intent: { ask: (door) => askIntent(door, CO, UPDATE as GeneralIntent), ok: () => generalVector('intent-update-ok.json').answer },
  undone: { ask: (door) => askUndone(door, CO, { key: KEY }), ok: () => generalVector('undone-key-true.json').answer },
  outcome: { ask: (door) => askOutcome(door, CO, KEY, SENT as never), ok: () => generalVector('outcome-sent.json').answer },
};
/** A child as the runner holds one; it answers nothing by itself. */
const child = (stdin: object = new PassThrough()) =>
  Object.assign(new EventEmitter(), { stdin, stdout: new PassThrough(), stderr: new PassThrough(), kill: jest.fn() });
const doorOf = (made: object): ReceiptDoor => ({ ...doorTo({ cmd: 'x' }), kit: { spawn: (() => made) as never } });
/** The row's request, run by the real runner on a child that prints `raw` and exits with `code`: no process, so many cases stay quick. */
function run(row: string | ((door: ReceiptDoor) => Promise<unknown>), raw: string, code = 0): Promise<unknown> {
  const made = child();
  made.stdout.on('end', () => made.emit('close', code));
  const got = (typeof row === 'string' ? ROWS[row].ask : row)(doorOf(made));
  made.stdout.end(raw);
  return got;
}
const answering = (row: string, answer: unknown): Promise<unknown> => run(row, JSON.stringify(answer));
const without = (value: Json, key: string): Json => Object.fromEntries(Object.entries(value).filter(([name]) => name !== key));

describe.each(Object.keys(ROWS))('A4: %s fails closed', (row) => {
  it('baseline: its vector’s answer is ok', async () => {
    expect(await answering(row, ROWS[row].ok())).toEqual(ROWS[row].ok());
  });

  it.each(['[1]', 'null', '"ok"', '7', 'not json', ''])('an answer that isn’t a JSON object: %j', async (raw) => {
    expect(await run(row, raw)).toEqual(FAILED);
  });

  it('an answer without ok', async () => {
    expect(await answering(row, without(ROWS[row].ok(), 'ok'))).toEqual(FAILED);
  });

  it.each(['true', 1, null, {}])('an ok that is neither true nor false: %j', async (ok) => {
    expect(await answering(row, { ...ROWS[row].ok(), ok })).toEqual(FAILED);
  });

  it.each(['false', 0, null])('a refusal whose ok isn’t false: %j', async (ok) => {
    const reason = row === 'intent' ? 'write:receipt-failed' : 'failed';
    expect(await answering(row, { ok: false, reason, cause: 'lock' })).toEqual({ ...FAILED, cause: 'lock' });
    expect(await answering(row, { ok, reason, cause: 'lock' })).toEqual(FAILED);
  });

  it('a field outside its row', async () => {
    expect(await answering(row, { ...ROWS[row].ok(), extra: 1 })).toEqual(FAILED);
  });

  it('a field its row has, missing', async () => {
    for (const key of Object.keys(ROWS[row].ok()).filter((name) => name !== 'ok'))
      expect([key, await answering(row, without(ROWS[row].ok(), key))]).toEqual([key, FAILED]);
  });

  it('a refusal with a field outside it, one missing, or a cause that isn’t its reason’s', async () => {
    const reason = row === 'intent' ? 'write:receipt-failed' : 'failed';
    const refusal = { ok: false, reason, cause: 'ledger' };
    expect(await answering(row, refusal)).toEqual({ ...FAILED, cause: 'ledger' });
    expect(await answering(row, { ...refusal, extra: 1 })).toEqual(FAILED);
    expect(await answering(row, without(refusal, 'cause'))).toEqual(FAILED);
    expect(await answering(row, without(refusal, 'reason'))).toEqual(FAILED);
    expect(await answering(row, { ...refusal, cause: 'cap' })).toEqual(FAILED);
    expect(await answering(row, { ...refusal, reason: 'toString' })).toEqual(FAILED);
    expect(await answering(row, { ok: false, reason: 'bad-request', cause: 'bad-request' })).toEqual({ ...FAILED, cause: 'bad-request' });
  });

  it.each(['ledger-dir', 'lock', 'ledger', 'notion'])('reads a command failure with cause %s as write:receipt-failed, the cause kept', async (cause) => {
    const reason = row === 'intent' ? 'write:receipt-failed' : 'failed';
    expect(await answering(row, { ok: false, reason, cause })).toEqual({ ok: false, reason: 'write:receipt-failed', cause });
  });

  it('another request’s refusal', async () => {
    for (const [reason, cause, rows] of [
      ['not-found', 'not-found', ['lookup']],
      ['write:cap', 'cap', ['intent']],
      ['write:busy', 'busy', ['intent']],
      ['write:already-undone', 'already-undone', ['intent']],
    ] as const) {
      const got = (await answering(row, { ok: false, reason, cause })) as Json;
      expect([reason, got.cause]).toEqual([reason, (rows as readonly string[]).includes(row) ? cause : 'command']);
    }
  });

  // FA5: a command failure in the other request's words isn't this row's, so it is the command failing (D3), not the cause it names.
  it('a command failure of the other kind: failed to an intent, write:receipt-failed to the rest', async () => {
    const reason = row === 'intent' ? 'failed' : 'write:receipt-failed';
    expect(await answering(row, { ok: false, reason, cause: 'lock' })).toEqual(FAILED);
  });

  it('a run that exits non-zero, though it answered ok', async () => {
    expect(await run(row, JSON.stringify(ROWS[row].ok()), 1)).toEqual(FAILED);
  });

  it('a command that can’t be started', async () => {
    expect(await ROWS[row].ask(doorTo({ cmd: '/nowhere-445/receipt' }))).toEqual(FAILED);
  });

  describe('with a child that never answers', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('a run past its time is killed', async () => {
      const made = child();
      const got = ROWS[row].ask(doorOf(made));
      jest.advanceTimersByTime(RECEIPT_TIMEOUT_MS);
      expect(await got).toEqual(FAILED);
      expect(made.kill).toHaveBeenCalledWith('SIGKILL');
    });

    it('a run that rejects', async () => {
      const broken = {
        on: () => undefined,
        end: () => {
          throw new Error('stdin');
        },
      };
      expect(await ROWS[row].ask(doorOf(child(broken)))).toEqual(FAILED);
    });
  });
});

/** Cases on a whole intent line, each a change to lookup-ok.json's; both requests that answer a line run each. */
const line = (change: Json) => (intent: Json) => ({ ...intent, ...change });
const HASH = 'a'.repeat(64);
const LINES: [string, (intent: Json) => Json][] = [
  ['another v', line({ v: '1.1' })],
  ['another kind', line({ kind: 'outcome' })],
  ['another family', line({ family: 'categorize' })],
  ['a field outside the line', line({ extra: 1 })],
  ['another company than its key’s', line({ company: 'usb-club' })],
  ['another company, its key’s too', line({ company: 'usb-club', key: KEY.replace(CO, 'usb-club') })],
  // FB1: a company that isn't text makes the same key in a template string, so only the type check decides it.
  ['a company that is a list', line({ company: [CO] })],
  ['another entity than its key’s', line({ entity: 'Bill' })],
  ['an entity in its path’s case', line({ entity: 'purchase' })],
  ['an entity that isn’t general', line({ entity: 'Invoice', key: KEY.replace('purchase', 'invoice') })],
  ['another id than its key’s', line({ id: '6102' })],
  ['an id that is a number', line({ id: 6101 })],
  ['another SyncToken than its key’s', line({ sync_token: '6' })],
  ['a SyncToken that is a number', line({ sync_token: 5 })],
  ['another n than its key’s', line({ n: 2 })],
  ['an n that is text', line({ n: '1' })],
  ['an n of 0, its key’s too', line({ n: 0, key: KEY.replace(/1$/, '0') })],
  ['an at that isn’t ISO 8601', line({ at: '2026-12-11 14:40' })],
  ['an op that isn’t one', line({ op: 'delete', undo_of: KEY.replace(':5:', ':4:') })],
  ['an update with no id', line({ id: null, key: KEY.replace('6101', 'new') })],
  ['an update with no SyncToken', line({ sync_token: null, key: KEY.replace(':5:', ':0:') })],
  ['a create with an id', line({ op: 'create', sync_token: null, key: KEY.replace(':5:', ':0:') })],
  // A SyncToken of '0' makes the key a create's own (new:0), so only the make check refuses these two.
  ['a create with a SyncToken', line({ op: 'create', id: null, sync_token: '0', key: KEY.replace('6101:5', 'new:0'), before: {} })],
  ['a reversal with a SyncToken', line({ op: 'reverse', id: null, sync_token: '0', key: KEY.replace('6101:5', 'new:0'), undo_of: KEY, before: {} })],
  ['a create with a before', line({ op: 'create', id: null, sync_token: null, key: KEY.replace('6101:5', 'new:0'), before: { EntityRef: {} } })],
  ['a reason that isn’t text', line({ reason: null })],
  ['fields that aren’t a list', line({ fields: 'EntityRef' })],
  [
    'fields out of order',
    line({ fields: ['TxnDate', 'EntityRef'], digests: { TxnDate: HASH, EntityRef: HASH }, after: { EntityRef: { value: '5101', type: 'Vendor' }, TxnDate: '2026-12-01' } }),
  ],
  // FB3: home's fieldsHold: at least one field, each a name (FIELD_NAME), each on before or after.
  ['no fields, its digests an empty object', line({ fields: [], digests: {}, before: {}, after: {} })],
  ['a field on neither side', line({ after: {} })],
  ['a field name that isn’t a name', line({ fields: ['a b'], digests: { 'a b': HASH }, after: { 'a b': 1 } })],
  ['a field with no digest', line({ fields: ['EntityRef', 'TxnDate'] })],
  ['a digest with no field', line({ digests: { EntityRef: HASH, TxnDate: HASH } })],
  ['a digest that isn’t a SHA-256', line({ digests: { EntityRef: HASH.toUpperCase() } })],
  ['a digest that is a list', line({ digests: { EntityRef: [HASH] } })],
  ['digests that are null', line({ digests: null })],
  ['a before that is null', line({ before: null })],
  ['a before that is a list', line({ before: [] })],
  ['a before that is a number', line({ before: 7 })],
  ['digests that are an empty list, with no fields', line({ fields: [], digests: [], before: {}, after: {} })],
  ['digests that are a number, with no fields', line({ fields: [], digests: 7, before: {}, after: {} })],
  [
    'a reversal with a before',
    line({ op: 'reverse', id: null, sync_token: null, key: KEY.replace('6101:5', 'new:0'), undo_of: KEY, before: { EntityRef: {} } }),
  ],
  ['an after that is a list', line({ before: { EntityRef: { value: '5100', type: 'Vendor' } }, after: [] })],
  ['a before outside its fields', line({ before: { TxnDate: '2026-12-01' } })],
  ['an after outside its fields', line({ after: { EntityRef: { value: '5101', type: 'Vendor' }, TxnDate: '2026-12-01' } })],
  ['an undo_of on an update', line({ undo_of: KEY })],
  ['a restore with no undo_of', line({ op: 'restore' })],
  ['an undo_of that is a categorize key', line({ op: 'restore', undo_of: 'quickbooks-write:garden3d:purchase:6101:5:1' })],
  ['another company’s undo_of', line({ op: 'restore', undo_of: KEY.replace(CO, 'usb-club') })],
  ['an undo_of of new with a SyncToken', line({ op: 'restore', undo_of: KEY.replace('6101', 'new') })],
];
const names = (count: number): string[] => Array.from({ length: count }, (_, i) => `F${String(i).padStart(3, '0')}`);
const wide = (count: number) =>
  line({ fields: names(count), digests: Object.fromEntries(names(count).map((name) => [name, HASH])), after: Object.fromEntries(names(count).map((name) => [name, 1])) });

/** An answer carrying `item`'s attempt, as each of the two requests gives it. */
const carrying: Record<string, (item: Json) => Json> = {
  pending: (item) => ({ ok: true, intents: [item] }),
  lookup: (item) => ({ ok: true, ...item }),
};
const { ok: _ok, ...FOUND } = generalVector('lookup-ok.json').answer;
const NONE = { result: null, id_after: null, sync_token_after: null, settled_by: null };

describe.each(['pending', 'lookup'])('A4: %s refuses an attempt whose line', (row) => {
  const open = { ...FOUND, ...NONE };
  const undoOf = KEY.replace(':5:', ':4:');
  const create = line({ op: 'create', id: null, sync_token: null, key: KEY.replace('6101:5', 'new:0'), before: {} })(open.intent);
  it('baseline: is valid, a restore’s, one undoing a create’s key and one of 100 fields too', async () => {
    const restores = [KEY.replace(':5:', ':4:'), KEY.replace('6101:5', 'new:0')].map((undo) => line({ op: 'restore', undo_of: undo }));
    for (const change of [line({}), ...restores, wide(100)]) {
      const answer = carrying[row]({ ...open, intent: change(open.intent) });
      expect(await answering(row, answer)).toEqual(answer);
    }
  });

  /** The row asked about `create`'s attempt: a lookup asks its key. */
  const ofCreate = (answer: Json) => run(row === 'lookup' ? (door) => askLookup(door, CO, create.key) : row, JSON.stringify(answer));
  it('baseline: a create read-settled with the Id it made is valid', async () => {
    const made = carrying[row]({ ...open, intent: create, result: 'unknown', id_after: '1', settled_by: 'read' });
    expect(await ofCreate(made)).toEqual(made);
  });

  it.each<[string, Json]>([
    ['another settled_by', { settled_by: 'hand' }],
    ['an id_after that is a number', { id_after: 1 }],
  ])('has, on a create, %s', async (_what, change) => {
    expect(await ofCreate(carrying[row]({ ...open, intent: create, result: 'unknown', ...change }))).toEqual(FAILED);
  });

  const reversal = { ...create, op: 'reverse', undo_of: undoOf };
  it('baseline: a create or a reversal whose latest result didn’t land has no Id, and is valid', async () => {
    for (const intent of [create, reversal])
      for (const result of row === 'pending' ? ['unknown'] : ['stale', 'failed', 'unknown', 'unsettled', 'refused']) {
        const answer = carrying[row]({ ...open, intent, result });
        expect([intent.op, result, await ofCreate(answer)]).toEqual([intent.op, result, answer]);
      }
  });

  // FB2: home's generalOutcomeHolds: a :new: key's outcome that landed has an id_after. Pending lists no landed attempt (its own rule).
  it.each(['sent', 'sent-diff'])('has, on a create or a reversal, a latest %s with no id_after', async (result) => {
    for (const intent of [create, reversal])
      expect([intent.op, await ofCreate(carrying[row]({ ...open, intent, result, sync_token_after: '0' }))]).toEqual([intent.op, FAILED]);
  });

  const lower = (entity: string) => entity.toLowerCase();
  it.each(['Vendor', 'Customer', 'Account', 'Class', 'Item', 'Purchase', 'Bill', 'BillPayment', 'JournalEntry', 'Transfer', 'Deposit', 'VendorCredit'])(
    'baseline: reads an attempt of a %s',
    async (entity) => {
      const key = KEY.replace('purchase', lower(entity));
      const answer = { ...open, intent: { ...open.intent, entity, key } };
      expect(await run(row === 'lookup' ? (door) => askLookup(door, CO, key) : row, JSON.stringify(carrying[row](answer)))).toEqual(carrying[row](answer));
    },
  );

  it.each<[string, Json]>([
    ['an update with an old value', { before: { EntityRef: { value: '5100', type: 'Vendor' } } }],
    ['a restore with a before', { op: 'restore', undo_of: undoOf, before: { EntityRef: { value: '5100', type: 'Vendor' } } }],
    [
      'an inactivate with Active true before',
      {
        entity: 'Vendor',
        op: 'inactivate',
        key: KEY.replace('purchase', 'vendor'),
        undo_of: undoOf.replace('purchase', 'vendor'),
        fields: ['Active'],
        digests: { Active: HASH },
        before: { Active: true },
        after: { Active: false },
      },
    ],
    ['an n of six digits', { n: 999999, key: KEY.replace(/:1$/, ':999999') }],
    ['an id and a SyncToken of twenty digits', { id: '9'.repeat(20), sync_token: '8'.repeat(20), key: KEY.replace('6101:5', `${'9'.repeat(20)}:${'8'.repeat(20)}`) }],
  ])('baseline: reads an attempt with %s', async (_what, change) => {
    const intent = { ...open.intent, ...change };
    const answer = carrying[row]({ ...open, intent });
    expect(await run(row === 'lookup' ? (door) => askLookup(door, CO, intent.key) : row, JSON.stringify(answer))).toEqual(answer);
  });

  it.each(['sanctuary-computer', 'garden3d', 'index-space', 'usb-club'])('baseline: reads an attempt of company %s, asked by it', async (company) => {
    const key = KEY.replace(CO, company);
    const answer = carrying[row]({ ...open, intent: { ...open.intent, company, key } });
    const ask = row === 'lookup' ? (door: ReceiptDoor) => askLookup(door, company, key) : (door: ReceiptDoor) => askPending(door, company);
    expect(await run(ask, JSON.stringify(answer))).toEqual(answer);
  });

  it.each<[string, Json]>([
    ['update', {}],
    ['create', { op: 'create', id: null, sync_token: null, key: KEY.replace('6101:5', 'new:0'), before: {} }],
    ['inactivate', { op: 'inactivate', undo_of: undoOf }],
    ['reverse', { op: 'reverse', id: null, sync_token: null, key: KEY.replace('6101:5', 'new:0'), before: {}, undo_of: undoOf }],
    ['restore', { op: 'restore', undo_of: undoOf }],
  ])('baseline: reads an attempt of op %s', async (_op, change) => {
    const intent = { ...open.intent, ...change };
    const answer = carrying[row]({ ...open, intent });
    expect(await run(row === 'lookup' ? (door) => askLookup(door, CO, intent.key) : row, JSON.stringify(answer))).toEqual(answer);
  });

  // FA3: undo_of by op, each asked by the line's own key so the undo_of rule alone decides it.
  it.each<[string, Json]>([
    ['a create with an undo_of', { op: 'create', id: null, sync_token: null, key: KEY.replace('6101:5', 'new:0'), before: {}, undo_of: undoOf }],
    ['an inactivate with no undo_of', { op: 'inactivate', undo_of: null }],
    ['a reversal with no undo_of', { op: 'reverse', id: null, sync_token: null, key: KEY.replace('6101:5', 'new:0'), before: {}, undo_of: null }],
  ])('has %s, asked by its own key', async (_what, change) => {
    const intent = { ...open.intent, ...change };
    expect(await run(row === 'lookup' ? (door) => askLookup(door, CO, intent.key) : row, JSON.stringify(carrying[row]({ ...open, intent })))).toEqual(FAILED);
  });

  it.each(LINES)('has %s', async (_what, change) => {
    expect(await answering(row, carrying[row]({ ...open, intent: change(open.intent) }))).toEqual(FAILED);
  });

  it('has more than 100 fields', async () => {
    expect(await answering(row, carrying[row]({ ...open, intent: wide(101)(open.intent) }))).toEqual(FAILED);
  });

  it('is missing a field, or isn’t an object', async () => {
    for (const key of Object.keys(open.intent)) expect([key, await answering(row, carrying[row]({ ...open, intent: without(open.intent, key) }))]).toEqual([key, FAILED]);
    expect(await answering(row, carrying[row]({ ...open, intent: null }))).toEqual(FAILED);
  });

  it.each<[string, Json]>([
    ['an outcome result that isn’t one', { result: 'done' }],
    ['an Id with no outcome', { id_after: '1' }],
    ['a SyncToken with no outcome', { sync_token_after: '6' }],
    ['a settled_by with no outcome', { settled_by: 'read' }],
    ['a sync_token_after that is a number', { result: 'unknown', sync_token_after: 6 }],
    ['an id_after on an update', { result: 'unknown', id_after: '6101' }],
    ['a read-settled update', { result: 'unknown', settled_by: 'read' }],
  ])('has %s', async (_what, change) => {
    expect(await answering(row, carrying[row]({ ...open, ...change }))).toEqual(FAILED);
  });
});

describe('A4: every result, and an intent of every entity, read ok', () => {
  const { ok: _found, ...attempt } = generalVector('lookup-ok.json').answer;
  it.each(['sent', 'sent-diff', 'stale', 'failed', 'unknown', 'unsettled', 'refused'])('a lookup whose latest result is %s', async (result) => {
    const answer = { ok: true, ...attempt, result, id_after: null, sync_token_after: null, settled_by: null };
    expect(await answering('lookup', answer)).toEqual(answer);
  });

  it.each(['Vendor', 'Customer', 'Account', 'Class', 'Item', 'Purchase', 'Bill', 'BillPayment', 'JournalEntry', 'Transfer', 'Deposit', 'VendorCredit'])(
    'an intent of a %s answered with its own key',
    async (entity) => {
      const answer = { ok: true, key: `quickbooks-write:${CO}:g:${entity.toLowerCase()}:${UPDATE.id}:${UPDATE.sync_token}:1`, n: 1 };
      expect(await run((door) => askIntent(door, CO, { ...UPDATE, entity } as GeneralIntent), JSON.stringify(answer))).toEqual(answer);
    },
  );

  it.each(['sanctuary-computer', 'garden3d', 'index-space', 'usb-club'])('an intent of company %s answered with its own key', async (company) => {
    const answer = { ok: true, key: `quickbooks-write:${company}:g:purchase:${UPDATE.id}:${UPDATE.sync_token}:1`, n: 1 };
    expect(await run((door) => askIntent(door, company, UPDATE as GeneralIntent), JSON.stringify(answer))).toEqual(answer);
  });
});

describe('A4: an ok answer that isn’t about this request', () => {
  it.each([
    ['another entity', KEY.replace('purchase', 'bill')],
    ['another id', KEY.replace('6101', '6102')],
    ['another SyncToken', KEY.replace(':5:', ':6:')],
    ['another company', KEY.replace(CO, 'usb-club')],
    ['a create’s', KEY.replace('6101:5', 'new:0')],
    ['categorize’s form', 'quickbooks-write:garden3d:purchase:6101:5:1'],
    ['no key', null],
  ])('an intent’s key with %s, answered ok or beside a failed receipt', async (_what, key) => {
    expect(await answering('intent', { ok: true, key, n: 1 })).toEqual(FAILED);
    expect(await answering('intent', { ok: false, reason: 'write:receipt-failed', cause: 'notion', key })).toEqual(FAILED);
  });

  it('an intent’s n that isn’t its key’s, or is text, or is 0', async () => {
    expect(await answering('intent', { ok: true, key: KEY, n: 2 })).toEqual(FAILED);
    expect(await answering('intent', { ok: true, key: KEY, n: '1' })).toEqual(FAILED);
    expect(await answering('intent', { ok: true, key: KEY.replace(/1$/, '0'), n: 0 })).toEqual(FAILED);
  });

  it('a key beside any other refusal of an intent, or beside a receipt-failed whose cause isn’t one', async () => {
    expect(await answering('intent', { ok: false, reason: 'write:cap', cause: 'cap', key: KEY })).toEqual(FAILED);
    expect(await answering('intent', { ok: false, reason: 'write:receipt-failed', cause: 'cap', key: KEY })).toEqual(FAILED);
    expect(await answering('intent', { ok: 0, reason: 'write:receipt-failed', cause: 'lock', key: KEY })).toEqual(FAILED);
  });

  it('a lookup’s line whose key isn’t the one asked', async () => {
    const other = { ...FOUND.intent, key: KEY.replace(/1$/, '2'), n: 2 };
    expect(await answering('lookup', { ok: true, ...FOUND, intent: other })).toEqual(FAILED);
  });

  it('a created or undone or notion that isn’t true or false, and a record nothing made yet settled by a read', async () => {
    expect(await answering('created', { ok: true, created: 'true', settled_by: null })).toEqual(FAILED);
    expect(await answering('created', { ok: true, created: true, settled_by: 'hand' })).toEqual(FAILED);
    expect(await answering('created', { ok: true, created: false, settled_by: 'read' })).toEqual(FAILED);
    expect(await answering('undone', { ok: true, undone: 1 })).toEqual(FAILED);
    expect(await answering('outcome', { ok: true, notion: null })).toEqual(FAILED);
  });
});

// FA1: the one request whose key the caller names. Asked by its own company the same answer is read ok, so the asked company alone decides.
describe('A4: a lookup by one company', () => {
  it('of another company’s key, answered with that company’s whole attempt', async () => {
    const key = KEY.replace(CO, 'usb-club');
    const answer = { ok: true, ...FOUND, intent: { ...FOUND.intent, company: 'usb-club', key } };
    expect(await run((door) => askLookup(door, 'usb-club', key), JSON.stringify(answer))).toEqual(answer);
    expect(await run((door) => askLookup(door, CO, key), JSON.stringify(answer))).toEqual(FAILED);
  });
});

describe('A4: a pending list', () => {
  const first = generalVector('pending-ok.json').answer.intents[0];
  const entry = (n: number, at: string = first.intent.at): Json => ({ ...first, intent: { ...first.intent, key: KEY.replace(/1$/, String(n)), n, at } });
  const listing = (...intents: unknown[]): Promise<unknown> => answering('pending', { ok: true, intents });

  it('baseline: five, oldest first by at then n, are read', async () => {
    const five = [entry(5, '2026-12-11T14:00:00.000Z'), entry(1), entry(2), entry(3), entry(4)];
    expect(await listing(...five)).toEqual({ ok: true, intents: five });
  });

  it.each<[string, () => unknown[]]>([
    ['two entries with one key', () => [entry(1), entry(1)]],
    ['more than five', () => [1, 2, 3, 4, 5, 6].map((n) => entry(n))],
    ['a later one first', () => [entry(1, '2026-12-11T14:30:00.000Z'), entry(2, '2026-12-11T14:20:00.000Z')]],
    ['a larger n first at one time', () => [entry(2), entry(1)]],
    ['a settled attempt', () => [{ ...entry(1), result: 'sent', sync_token_after: '6' }]],
    ['an entry with a field outside it', () => [{ ...entry(1), key: KEY }]],
    ['an entry missing a field', () => [without(entry(1), 'settled_by')]],
    ['an entry that isn’t an object', () => [null]],
  ])('with %s', async (_what, intents) => {
    expect(await listing(...intents())).toEqual(FAILED);
  });

  it('that isn’t a list', async () => {
    expect(await answering('pending', { ok: true, intents: {} })).toEqual(FAILED);
  });
});

describe('A4: the fake command itself', () => {
  it('printing an ok answer and exiting 1, or printing no JSON, is a failed run', async () => {
    const raw = JSON.stringify(ROWS.undone.ok());
    const door = doorTo(generalFake({ undone: [{ raw }, { raw, exit: 1 }, { raw: 'not json' }] } as GeneralScript));
    expect(await ROWS.undone.ask(door)).toEqual(ROWS.undone.ok());
    expect(await ROWS.undone.ask(door)).toEqual(FAILED);
    expect(await ROWS.undone.ask(door)).toEqual(FAILED);
  }, 60_000);
});

describe('A4: a reversal', () => {
  it('reads ok with the Id it made', async () => {
    const { appended } = generalVector('intent-reverse-ok.json');
    const intent = appended[0];
    const answer = { ok: true, intent, result: 'sent', id_after: '6403', sync_token_after: '0', settled_by: null };
    const made = child();
    made.stdout.on('end', () => made.emit('close', 0));
    const got = askLookup(doorOf(made), CO, intent.key);
    made.stdout.end(JSON.stringify(answer));
    expect(intent.op).toBe('reverse');
    expect(await got).toEqual(answer);
  });
});
