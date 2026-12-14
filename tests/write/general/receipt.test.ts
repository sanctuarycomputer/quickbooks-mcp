// Sanctuary Computer (quickbooks-mcp-445): the general receipt client against the general fake receipt command: each request of contract 1.4
// §28 (design §5a), sent through src/write/general-receipt.ts and compared, request and answer, with 431's vectors
// (tests/fakes/general/receipt-cmd/); and the fake's own answers, which 433, 443 and 444's tests rest on.
import { spawn } from 'child_process';
import { jest } from '@jest/globals';
import { readFileSync } from 'fs';
import { askCreated, askIntent, askLookup, askOutcome, askPending, askUndone, type GeneralIntent, type ReceiptDoor } from '../../../src/write/general-receipt.js';
import { pendingOk, pingOk } from '../../../src/write/answers.js';
import { canonicalJson, sha256Hex } from '../../../src/write/canonical.js';
import { runReceipt } from '../../../src/write/receipt-cmd.js';
import { doorTo, generalFake, generalVector, generalVectors } from './receipt-rig.js';

// Each case starts a process or a few, and a busy machine is slow to.
jest.setTimeout(60_000);

type Request = Record<string, any>;
const OTHER_KEY = 'quickbooks-write:garden3d:g:purchase:6101:5:2';

/** Sends a vector's request through the client's function for it. */
function send(door: ReceiptDoor, request: Request): Promise<unknown> {
  const { cmd, company, family, ...rest } = request;
  expect(family).toBe('general');
  if (cmd === 'pending') return askPending(door, company);
  if (cmd === 'lookup') return askLookup(door, company, rest.key);
  if (cmd === 'created') return askCreated(door, company, rest.entity, rest.id);
  if (cmd === 'intent') return askIntent(door, company, rest as GeneralIntent);
  if (cmd === 'undone') return askUndone(door, company, rest as { key: string });
  const { key, ...outcome } = rest;
  expect(cmd).toBe('outcome');
  return askOutcome(door, company, key, outcome as never);
}

/** A vector's answer as the client gives it: a not-ok one's `reason` is a `write:` code (design §5a), its cause and key as answered. */
const asRead = (answer: Request): Request =>
  answer.ok || String(answer.reason).startsWith('write:') ? answer : { ...answer, reason: 'write:receipt-failed' };

/** undone-both-bad-request.json asks by key and by record at once, which the client can't (its own case, below). */
const SENT = generalVectors().filter((name) => name !== 'undone-both-bad-request.json');

describe('A1: each §28 request through the client, against its vectors', () => {
  it.each(SENT)('%s: the request is the vector’s, key for key, and so is the answer', async (name) => {
    const { request, answer } = generalVector(name);
    const fake = generalFake({ [request.cmd]: [name] });
    expect(await send(doorTo(fake), request)).toEqual(asRead(answer));
    expect(fake.requests().map((sent) => JSON.stringify(sent))).toEqual([JSON.stringify(request)]);
    // The fake refuses by shape only what §28 does: digests out of order.
    expect(fake.log().map(({ refused }) => refused)).toEqual([name === 'intent-digests-order.json']);
  });

  it('the vectors hold the six requests, and the intent’s five operations', () => {
    const requests = SENT.map((name) => generalVector(name).request);
    expect([...new Set(requests.map(({ cmd }) => cmd))].sort()).toEqual(['created', 'intent', 'lookup', 'outcome', 'pending', 'undone']);
    expect([...new Set(requests.filter(({ cmd }) => cmd === 'intent').map(({ op }) => op))].sort()).toEqual(['create', 'inactivate', 'restore', 'reverse', 'update']);
  });

  it('every request names its cmd, its company and the general family first', async () => {
    const fake = generalFake();
    for (const cmd of ['pending', 'lookup', 'created', 'intent', 'undone', 'outcome'])
      await send(doorTo(fake), generalVector(SENT.find((name) => name.startsWith(cmd))!).request);
    expect(fake.requests()).toHaveLength(6);
    for (const request of fake.requests()) {
      expect(Object.keys(request as object).slice(0, 3)).toEqual(['cmd', 'company', 'family']);
      expect(request).toMatchObject({ company: 'garden3d', family: 'general' });
    }
  });

  // FA4: every vector names garden3d, so a client that named it whatever it was asked would pass the rest.
  it('names the company it is asked for: each request of usb-club’s names usb-club', async () => {
    const fake = generalFake();
    const asked = ['pending', 'lookup', 'created', 'intent', 'undone', 'outcome'].map((cmd) => {
      const text = JSON.stringify(generalVector(SENT.find((name) => name.startsWith(cmd))!).request);
      return JSON.parse(text.split('garden3d').join('usb-club')) as Request;
    });
    for (const request of asked) await send(doorTo(fake), request);
    expect(fake.requests().map((sent) => JSON.stringify(sent))).toEqual(asked.map((request) => JSON.stringify(request)));
    expect(fake.log().map(({ refused }) => refused)).toEqual([false, false, false, false, false, false]);
  });

  it('the client takes runReceipt, and nothing else, from the receipt runner', () => {
    const text = readFileSync(new URL('../../../src/write/general-receipt.ts', import.meta.url), 'utf8');
    expect(text.split(/\r?\n/).filter((line) => line.includes('receipt-cmd'))).toEqual(['import { runReceipt } from "./receipt-cmd.js";']);
  });

  it.each([
    ['failed', 'lookup-lock-busy.json'],
    ['failed', 'pending-ledger-malformed.json'],
    ['not-found', 'lookup-not-found.json'],
    ['bad-request', 'outcome-bad-request.json'],
  ])('the command’s own reason %s comes back as write:receipt-failed with its cause unchanged (%s)', async (raw, name) => {
    const { request, answer } = generalVector(name);
    expect(answer.reason).toBe(raw);
    expect(await send(doorTo(generalFake({ [request.cmd]: [name] })), request)).toEqual({ ok: false, reason: 'write:receipt-failed', cause: answer.cause });
  });

  it('a lookup of an unknown key is not ok with cause not-found', async () => {
    const { request } = generalVector('lookup-not-found.json');
    const fake = generalFake({ lookup: ['lookup-not-found.json'] });
    expect(await askLookup(doorTo(fake), request.company, request.key)).toEqual({ ok: false, reason: 'write:receipt-failed', cause: 'not-found' });
  });

  it('a restore’s intent answered ok gives its own key and n', async () => {
    const { request } = generalVector('intent-busy.json');
    expect(request.op).toBe('restore');
    const key = 'quickbooks-write:garden3d:g:purchase:6101:6:2';
    const fake = generalFake({ intent: [{ answer: { ok: true, key, n: 2 } }] });
    expect(await send(doorTo(fake), request)).toEqual({ ok: true, key, n: 2 });
  });

  it('undone by key and by record at once asks by key alone', async () => {
    const { request } = generalVector('undone-both-bad-request.json');
    const fake = generalFake({ undone: ['undone-key-true.json'] });
    expect(await send(doorTo(fake), request)).toEqual({ ok: true, undone: true });
    expect(fake.requests()).toEqual([{ cmd: 'undone', company: 'garden3d', family: 'general', key: request.key }]);
  });

  it('pending answers up to five, oldest first by at then n, an unknown one with what its outcome knows', async () => {
    const line = generalVector('pending-ok.json').answer.intents[0].intent;
    const none = { result: null, id_after: null, sync_token_after: null, settled_by: null };
    const entry = (token: string, n: number, at: string) => ({
      intent: { ...line, key: `quickbooks-write:garden3d:g:purchase:6101:${token}:${n}`, sync_token: token, n, at },
      ...none,
    });
    const intents = [
      entry('7', 1, '2026-12-11T14:00:00.000Z'),
      { ...entry('6', 2, '2026-12-11T14:10:00.000Z'), result: 'unknown', sync_token_after: '8' },
      entry('5', 2, '2026-12-11T14:10:00.000Z'),
      entry('5', 3, '2026-12-11T14:10:00.000Z'),
      entry('4', 1, '2026-12-11T14:20:00.000Z'),
    ];
    const fake = generalFake({ pending: [{ answer: { ok: true, intents } }] });
    expect(await askPending(doorTo(fake), 'garden3d')).toEqual({ ok: true, intents });
  });

  it.each(['ledger-dir', 'lock', 'ledger', 'notion'])('an intent’s receipt-failed keeps its cause %s, and its key when its line was appended', async (cause) => {
    const { request, answer } = generalVector('intent-receipt-failed.json');
    const bare = { ok: false, reason: 'write:receipt-failed', cause };
    const fake = generalFake({ intent: [{ answer: bare }, { answer: { ...bare, key: answer.key } }] });
    expect(await send(doorTo(fake), request)).toEqual(bare);
    expect(await send(doorTo(fake), request)).toEqual({ ...bare, key: answer.key });
  });
});

describe('A3: the general fake receipt command', () => {
  const ask = (fake: { cmd: string }, request: object) => runReceipt(doorTo(fake).cfg, request, { spawn });

  it.each(['pending-ok.json', 'lookup-not-found.json', 'created-true.json', 'intent-busy.json', 'undone-key-true.json', 'outcome-ledger-malformed.json'])(
    '%s: answers with the vector’s own answer, unread',
    async (name) => {
      const { request, answer } = generalVector(name);
      expect(await ask(generalFake({ [request.cmd]: [name] }), request)).toEqual(answer);
    },
  );

  it('refuses undone by key and by record at once, as its vector answers', async () => {
    const { request, answer } = generalVector('undone-both-bad-request.json');
    const fake = generalFake({ undone: ['undone-key-true.json'] });
    expect(await ask(fake, request)).toEqual(answer);
    expect(fake.log().map(({ refused }) => refused)).toEqual([true]);
  });

  it('answers the write check’s ping ok and categorize’s pending empty, read by the write check’s own readers', async () => {
    const fake = generalFake();
    expect(pingOk(await ask(fake, { cmd: 'ping' }))).toBe(true);
    expect(pendingOk(await ask(fake, { cmd: 'pending', company: 'garden3d' }), 'garden3d')).toEqual([]);
  });

  it('unscripted, created and undone are false and the other four are not ok', async () => {
    const door = doorTo(generalFake());
    expect(await askCreated(door, 'garden3d', 'Vendor', '5101')).toEqual({ ok: true, created: false, settled_by: null });
    expect(await askUndone(door, 'garden3d', { key: OTHER_KEY })).toEqual({ ok: true, undone: false });
    expect(await askUndone(door, 'garden3d', { entity: 'Vendor', id: '5101' })).toEqual({ ok: true, undone: false });
    for (const name of ['pending-ok.json', 'lookup-ok.json', 'intent-create-ok.json', 'outcome-sent.json'])
      expect([name, await send(door, generalVector(name).request)]).toEqual([name, { ok: false, reason: 'write:receipt-failed', cause: 'ledger' }]);
  });

  it('gives each request its own steps in order, general and categorize pending apart, a refused run using none', async () => {
    const fake = generalFake({ pending: ['pending-ok.json', 'pending-empty.json'], 'categorize pending': [{ answer: { ok: true, intents: ['x'] } }] });
    const { request, answer } = generalVector('pending-ok.json');
    expect(await ask(fake, { ...request, extra: 1 })).toEqual({ ok: false, reason: 'bad-request', cause: 'bad-request' });
    expect(await ask(fake, request)).toEqual(answer);
    expect(await ask(fake, { cmd: 'pending', company: 'garden3d' })).toEqual({ ok: true, intents: ['x'] });
    expect(await ask(fake, request)).toEqual({ ok: true, intents: [] });
  });

  it('two runs at once take two steps', async () => {
    const granted = { answer: { ok: true, undone: true } };
    const other = { answer: { ok: true, undone: false } };
    const door = doorTo(generalFake({ undone: [granted, other] }, { meet: 2 }));
    const both = await Promise.all([askUndone(door, 'garden3d', { key: OTHER_KEY }), askUndone(door, 'garden3d', { key: OTHER_KEY })]);
    expect(both).toEqual(expect.arrayContaining([granted.answer, other.answer]));
  });

  it('four runs at once, each logged before any answers, take four steps', async () => {
    const steps = [0, 1, 2, 3].map((step) => ({ answer: { ok: true, step } }));
    const fake = generalFake({ undone: steps }, { meet: 4 });
    const { request } = generalVector('undone-key-true.json');
    const got = await Promise.all(steps.map(() => ask(fake, request)));
    expect(got.map((answer) => (answer as { step: number }).step).sort()).toEqual([0, 1, 2, 3]);
  });

  const CATEGORIZE_KEY = 'quickbooks-write:garden3d:purchase:6101:5:1';
  it.each([CATEGORIZE_KEY, OTHER_KEY.replace('garden3d', 'usb-club'), 'x'])('a key of no general attempt of the company’s is unknown, whatever is scripted: %s', async (key) => {
    const fake = generalFake({ lookup: ['lookup-ok.json'], undone: ['undone-key-true.json'] });
    const about = { company: 'garden3d', family: 'general', key };
    expect(await ask(fake, { cmd: 'lookup', ...about })).toEqual({ ok: false, reason: 'not-found', cause: 'not-found' });
    expect(await ask(fake, { cmd: 'undone', ...about })).toEqual({ ok: true, undone: false });
    const { request, answer } = generalVector('lookup-ok.json');
    expect(await ask(fake, request)).toEqual(answer);
  });

  it('takes an intent whose field is cleared, its digest of null, and a failed outcome with its error', async () => {
    const fake = generalFake({ intent: ['intent-update-ok.json'], outcome: ['outcome-sent.json'] });
    await ask(fake, { ...good(), before: good().after, after: {}, digests: { EntityRef: sha256Hex('null') } });
    await ask(fake, { ...sent(), result: 'failed', sync_token_after: null, error: { code: '6000', intuit_tid: null } });
    expect(fake.log().map(({ refused }) => refused)).toEqual([false, false]);
  });

  it('takes the text home’s command takes: a code and intuit_tid by its patterns, a diff in order with a name repeated, a key of new:0', async () => {
    const fake = generalFake();
    await ask(fake, failed({ code: 'Stale_Object-6000', intuit_tid: 'a1-b2' }));
    await ask(fake, diffed(['EntityRef', 'Line:1.2', 'Line:1.2', 'TxnDate']));
    await ask(fake, { ...sent(), key: OTHER_KEY.replace('6101:5', 'new:0'), id_after: '7' });
    await ask(fake, { ...good(), op: 'restore', undo_of: OTHER_KEY.replace('6101:5', 'new:0') });
    expect(fake.log().map(({ refused }) => refused)).toEqual([false, false, false, false]);
  });

  const good = () => generalVector('intent-update-ok.json').request;
  const sent = () => generalVector('outcome-sent.json').request;
  const failed = (error: object) => ({ ...sent(), result: 'failed', sync_token_after: null, error });
  const diffed = (diff: unknown[]) => ({ ...sent(), result: 'sent-diff', diff });
  const NEW_5 = 'quickbooks-write:garden3d:g:purchase:new:5:1';
  // FA2, FB4: home's DEPTH_MAX (general-receipts.mjs shallow): a side nests at most 100 objects and arrays, the side itself the first.
  /** `levels` arrays, one in the next, around a string. */
  const nest = (levels: number): unknown => (levels === 0 ? 'x' : [nest(levels - 1)]);
  /** An update whose `side` holds EntityRef nested `levels` arrays deep below the side, its digest right. */
  const deep = (side: 'before' | 'after', levels: number) =>
    side === 'after'
      ? { ...good(), after: { EntityRef: nest(levels) }, digests: { EntityRef: sha256Hex(canonicalJson(nest(levels))) } }
      : { ...good(), before: { EntityRef: nest(levels) }, after: {}, digests: { EntityRef: sha256Hex('null') } };
  it('takes a before and an after nested as deep as home’s command takes: 100 levels, the side itself the first', async () => {
    const fake = generalFake();
    await ask(fake, deep('after', 99));
    await ask(fake, deep('before', 99));
    expect(fake.log().map(({ refused }) => refused)).toEqual([false, false]);
  });
  it.each<[string, () => unknown]>([
    ['no family', () => ({ ...good(), family: undefined })],
    ['another family', () => ({ ...good(), family: 'categorize' })],
    ['another company', () => ({ ...good(), company: 'acme' })],
    ['another cmd', () => ({ ...good(), cmd: 'ask' })],
    ['a missing field', () => ({ ...good(), reason: undefined })],
    ['keys out of order', () => ({ cmd: 'lookup', family: 'general', company: 'garden3d', key: OTHER_KEY })],
    ['another entity', () => ({ ...good(), entity: 'Invoice' })],
    ['another op', () => ({ ...good(), op: 'delete' })],
    ['an Id on a create', () => ({ ...good(), op: 'create', sync_token: null })],
    ['a SyncToken on a reversal', () => ({ ...good(), op: 'reverse', id: null, undo_of: OTHER_KEY })],
    ['no Id on an update', () => ({ ...good(), id: null })],
    ['an undo_of on an update', () => ({ ...good(), undo_of: OTHER_KEY })],
    ['no undo_of on a restore', () => ({ ...good(), op: 'restore', undo_of: null })],
    ['fields out of order', () => ({ ...good(), fields: ['PrivateNote', 'EntityRef'] })],
    ['a field with no digest', () => ({ ...good(), digests: {} })],
    ['a digest that is none', () => ({ ...good(), digests: { EntityRef: 'x' } })],
    ['a digest of another value', () => ({ ...good(), digests: { EntityRef: 'a'.repeat(64) } })],
    ['no fields', () => ({ ...good(), fields: [], digests: {}, before: {}, after: {} })],
    ['a before outside its fields', () => ({ ...good(), before: { TxnDate: '2026-12-01' } })],
    ['a field on neither side', () => ({ ...good(), before: {}, after: {}, digests: { EntityRef: sha256Hex('null') } })],
    ['a before on a create', () => ({ ...good(), op: 'create', id: null, sync_token: null, before: good().after })],
    ['another company’s undo_of', () => ({ ...good(), op: 'restore', undo_of: OTHER_KEY.replace('garden3d', 'usb-club') })],
    ['a key that isn’t text', () => ({ cmd: 'lookup', company: 'garden3d', family: 'general', key: 7 })],
    ['an outcome of a categorize key', () => ({ ...sent(), key: CATEGORIZE_KEY })],
    ['an outcome of another company’s key', () => ({ ...sent(), key: OTHER_KEY.replace('garden3d', 'usb-club') })],
    ['an id_after on an update’s outcome', () => ({ ...sent(), id_after: '1' })],
    ['a read-settled update', () => ({ ...sent(), settled_by: 'read' })],
    ['a sent create with no id_after', () => ({ ...sent(), key: OTHER_KEY.replace('6101:5', 'new:0') })],
    ['a diff on a sent outcome', () => ({ ...sent(), diff: ['TxnDate'] })],
    ['a sent-diff with no diff', () => ({ ...sent(), result: 'sent-diff' })],
    ['an error on a sent outcome', () => ({ ...sent(), error: { code: '1', intuit_tid: null } })],
    // spec-4 S13: an outcome's text reaches an Audit row only by home's command's patterns (write-receipt.mjs FAULT_CODE, INTUIT_TID, DIFF_NAME).
    ['an error code that is a number', () => failed({ code: 6000, intuit_tid: null })],
    ['an empty error code', () => failed({ code: '', intuit_tid: null })],
    ['an error code with a space', () => failed({ code: '60 00', intuit_tid: null })],
    ['an intuit_tid that is a number', () => failed({ code: '6000', intuit_tid: 5 })],
    ['an intuit_tid with a space', () => failed({ code: '6000', intuit_tid: 'tid 1' })],
    ['an empty diff name', () => diffed([''])],
    ['a diff name with a space', () => diffed(['Txn Date'])],
    ['an outcome key of new with a SyncToken', () => ({ ...sent(), key: NEW_5, id_after: '7' })],
    ['an undo_of of new with a SyncToken', () => ({ ...good(), op: 'restore', undo_of: NEW_5 })],
    // spec-4 S14: rules the draft already kept, each with its own case.
    ['an error with a third key', () => failed({ code: '6000', intuit_tid: null, detail: 'x' })],
    ['a sent-diff with an empty diff', () => diffed([])],
    ['a diff out of order', () => diffed(['TxnDate', 'EntityRef'])],
    ['a diff holding a number', () => diffed([5])],
    ['no object', () => [1]],
    ['an after nested 101 levels', () => deep('after', 100)],
    ['a before nested 101 levels', () => deep('before', 100)],
  ])('refuses a request with %s as bad-request', async (_what, request) => {
    const fake = generalFake({ intent: ['intent-update-ok.json'], lookup: ['lookup-ok.json'], outcome: ['outcome-sent.json'] });
    expect(await ask(fake, request() as object)).toEqual({ ok: false, reason: 'bad-request', cause: 'bad-request' });
    expect(fake.log().map(({ refused }) => refused)).toEqual([true]);
  });
});
