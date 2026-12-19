// Sanctuary Computer (quickbooks-mcp-433): settling a general update that had no answer (contract 1.4 §26 General update settling, docs/
// contracts/quickbooks.md in Stacksbot): each row by itself, then through the door, the guard and the switch files. A settle sends nothing.
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { existsSync, writeFileSync } from 'fs';
import { basename, join } from 'path';
import { currentCall } from '../../../src/clients/call-context.js';
import { canonicalJson, sha256Hex } from '../../../src/write/canonical.js';
import type { GeneralAttempt, GeneralIntentLine } from '../../../src/write/general-receipt.js';
import { cutDiff, settlePending, settleRow, turnOffBoth } from '../../../src/write/general/settle.js';
import type { Rec } from '../../../src/write/general/rules/index.js';
import { createKit, type WriteKit } from '../../../src/write/kit.js';
import { createSwitch } from '../../../src/write/switch.js';
import { contractEntity, STAMP_NOW, world, writeRig } from '../write-rig.js';
import { generalVector, type GeneralScript } from './receipt-rig.js';

// Each call runs the receipt command as a child process, slow on a loaded machine.
jest.setTimeout(30000);

const rig = writeRig();
afterEach(() => expect(rig.posts()).toEqual([]));

const MINUTE = 60_000;
type Given = Partial<Pick<GeneralIntentLine, 'entity' | 'op' | 'id' | 'sync_token' | 'before' | 'after' | 'n'>> & { minutes?: number; result?: 'unknown' | null };
/** A pending attempt: by default the vectors' own, a payee fill of purchase 6101 at SyncToken 5, 20 minutes old. */
function attempt({ minutes = 20, result = 'unknown', ...given }: Given = {}): GeneralAttempt {
  const line = { entity: 'Purchase', op: 'update', id: '6101', sync_token: '5', before: {}, after: { EntityRef: { value: '5101', type: 'Vendor' } }, n: 1, ...given } as GeneralIntentLine;
  const fields = [...new Set([...Object.keys(line.before), ...Object.keys(line.after)])].sort();
  const intent: GeneralIntentLine = {
    ...line,
    v: '1.4',
    kind: 'intent',
    family: 'general',
    key: `quickbooks-write:garden3d:g:${line.entity.toLowerCase()}:${line.id ?? 'new'}:${line.sync_token ?? '0'}:${line.n}`,
    at: new Date(STAMP_NOW - minutes * MINUTE).toISOString(),
    company: 'garden3d',
    fields,
    digests: Object.fromEntries(fields.map((field) => [field, sha256Hex(canonicalJson(Object.prototype.hasOwnProperty.call(line.after, field) ? line.after[field] : null))])),
    reason: 'r',
    undo_of: null,
  };
  return { intent, result, id_after: null, sync_token_after: null, settled_by: null };
}
const found = (record: Rec) => ({ kind: 'found' as const, record });
const stored = (over: Rec = {}): Rec => ({ Id: '6101', SyncToken: '6', EntityRef: { value: '5101', type: 'Vendor' }, ...over });
const NOTHING = { id_after: null, sync_token_after: null, settled_by: null, diff: null, error: null, note: null };
const rowOf = (entity: string) => contractEntity(entity).compare;

describe('settleRow (A4.1)', () => {
  const PURCHASE = rowOf('Purchase');
  it.each<[string, GeneralAttempt, Parameters<typeof settleRow>[1], Rec]>([
    ['1: no such record', attempt(), { kind: 'missing' }, { result: 'unsettled', note: 'deleted' }],
    ['2: a failed read', attempt(), { kind: 'failed' }, { result: 'unknown' }],
    ['2: another Id', attempt(), found(stored({ Id: '6102' })), { result: 'unknown' }],
    ['2: a SyncToken that is no number', attempt(), found(stored({ SyncToken: 'x' })), { result: 'unknown' }],
    ['3: moved, and as asked', attempt(), found(stored()), { result: 'sent', sync_token_after: '6' }],
    ['3: the Id padded', attempt({ id: '06101' }), found(stored()), { result: 'sent', sync_token_after: '6' }],
    ['4: not moved, and as before', attempt(), found({ Id: '6101', SyncToken: '5' }), { result: 'failed', sync_token_after: '5' }],
    ['5: moved, and another value', attempt(), found(stored({ EntityRef: { value: '5102', type: 'Vendor' } })), { result: 'sent-diff', sync_token_after: '6', diff: ['EntityRef.value'] }],
    ['5: moved, and as before', attempt(), found({ Id: '6101', SyncToken: '6' }), { result: 'sent-diff', sync_token_after: '6', diff: ['EntityRef'] }],
    ['5: not moved, and as asked (D6)', attempt(), found(stored({ SyncToken: '5' })), { result: 'sent-diff', sync_token_after: '5', diff: ['SyncToken'] }],
    ['5: not moved, and neither', attempt(), found(stored({ SyncToken: '5', EntityRef: { value: '9' } })), { result: 'sent-diff', sync_token_after: '5', diff: ['EntityRef.type', 'EntityRef.value', 'SyncToken'] }],
  ])('row %s', (_name, pending, read, outcome) => {
    expect(settleRow(pending, read, PURCHASE)).toEqual({ ...NOTHING, ...outcome });
  });

  it('only the fields of the intent are looked at', () => {
    expect(settleRow(attempt(), found(stored({ PrivateNote: 'another edit' })), PURCHASE).result).toBe('sent');
  });

  it('a field the intent cleared is sent when it is gone or null, sent-diff when it stands', () => {
    const clearing = attempt({ op: 'restore', before: { PrivateNote: 'x' }, after: {} });
    expect(settleRow(clearing, found(stored()), PURCHASE).result).toBe('sent');
    expect(settleRow(clearing, found(stored({ PrivateNote: null })), PURCHASE).result).toBe('sent');
    expect(settleRow(clearing, found(stored({ PrivateNote: 'x' })), PURCHASE)).toMatchObject({ result: 'sent-diff', diff: ['PrivateNote'] });
    // One the row lets QuickBooks derive is compared all the same: the write asked for it.
    const derived = attempt({ op: 'restore', before: { RemitToAddr: { Id: '1' } }, after: {} });
    expect(settleRow(derived, found(stored({ RemitToAddr: { Id: '1' } })), PURCHASE)).toMatchObject({ result: 'sent-diff', diff: ['RemitToAddr'] });
  });

  it('a field named as one every object inherits is read as absent', () => {
    const odd = attempt({ before: { constructor: 'x' } as Rec, after: {} });
    expect(settleRow(odd, found({ Id: '6101', SyncToken: '6' }), PURCHASE).result).toBe('sent');
  });

  const line = (over: Rec = {}): Rec => ({ Amount: 5, DetailType: 'AccountBasedExpenseLineDetail', AccountBasedExpenseLineDetail: { AccountRef: { value: '77' } }, ...over });
  it.each<[string, GeneralAttempt, Rec, Rec]>([
    ['a reference’s name', attempt({ after: { AccountRef: { value: '10' } } }), { AccountRef: { value: '10', name: 'Checking' } }, { AccountRef: { value: '11', name: 'Checking' } }],
    ['a line’s Id and LineNum', attempt({ entity: 'Bill', after: { Line: [line()] } }), { Line: [line({ Id: '1', LineNum: 1 })] }, { Line: [line({ Id: '1', LineNum: 1, Amount: 6 })] }],
    [
      'the suffix of a record made inactive',
      attempt({ entity: 'Vendor', after: { Active: false, DisplayName: 'A' } }),
      { Active: false, DisplayName: 'A (deleted)' },
      { Active: false, DisplayName: 'B (deleted)' },
    ],
  ])('%s, which QuickBooks adds, is sent; the same field really different is sent-diff (A4.3)', (_name, pending, same, other) => {
    const row = rowOf(pending.intent.entity);
    expect(settleRow(pending, found({ Id: '6101', SyncToken: '6', ...same }), row).result).toBe('sent');
    expect(settleRow(pending, found({ Id: '6101', SyncToken: '6', ...other }), row).result).toBe('sent-diff');
  });

  it('without a compare row, digests alone decide: a relaxed-equal field is sent-diff', () => {
    expect(settleRow(attempt(), found(stored()), undefined).result).toBe('sent');
    expect(settleRow(attempt(), found(stored({ EntityRef: { value: '5101', type: 'Vendor', name: 'A' } })), undefined)).toMatchObject({ result: 'sent-diff', diff: ['EntityRef'] });
    expect(settleRow(attempt(), found(stored({ EntityRef: { value: '5101', type: 'Vendor', name: 'A' } })), PURCHASE).result).toBe('sent');
  });

  it('a write that changed nothing never turns writes off, though what it names was renamed since (d-20261214-101837395)', () => {
    const named = (name: string): Rec => ({ AccountRef: { value: '77', name } });
    const held = (name: string) => [line({ Id: '1', LineNum: 1, AccountBasedExpenseLineDetail: named(name) })];
    const resent = attempt({ before: { Line: held('Rent') }, after: { Line: [line()] } });
    expect(settleRow(resent, found({ Id: '6101', SyncToken: '5', Line: held('Rent') }), PURCHASE).result).toBe('failed');
    expect(settleRow(resent, found({ Id: '6101', SyncToken: '5', Line: held('Office rent') }), PURCHASE)).toMatchObject({ result: 'failed', sync_token_after: '5' });
    const payee = attempt({ before: { EntityRef: { value: '5100', type: 'Vendor', name: 'A' } } });
    expect(settleRow(payee, found(stored({ SyncToken: '5', EntityRef: { value: '5100', type: 'Vendor', name: 'B' } })), PURCHASE).result).toBe('failed');
    // Another reference, or another amount, is a change QuickBooks' version doesn't show.
    expect(settleRow(payee, found(stored({ SyncToken: '5', EntityRef: { value: '5102', type: 'Vendor', name: 'A' } })), PURCHASE).result).toBe('sent-diff');
    expect(settleRow(resent, found({ Id: '6101', SyncToken: '5', Line: [{ ...held('Rent')[0], Amount: 6 }] }), PURCHASE).result).toBe('sent-diff');
  });

  it('a Line-only update that never landed is failed, not sent (A4.4)', () => {
    const lines = [line({ Id: '1', LineNum: 1 })];
    expect(settleRow(attempt({ before: { Line: lines }, after: { Line: [line()] } }), found({ Id: '6101', SyncToken: '5', Line: lines }), PURCHASE)).toMatchObject({ result: 'failed', sync_token_after: '5' });
  });
});

describe('cutDiff (D8)', () => {
  it.each<[string[], string[]]>([
    [['Line.Amount', 'DocNumber'], ['DocNumber', 'Line.Amount']],
    [['B', 'A', 'B'], ['A', 'B']],
    [[`Line.${'x'.repeat(60)}`], ['Line', 'diff:cut']],
    [['Line.a[b', 'Line.c d'], ['Line', 'diff:cut']],
    [['a[b.c'], ['diff:cut', 'field']],
    [['y'.repeat(65)], ['diff:cut', 'field']],
    [['y'.repeat(64)], ['y'.repeat(64)]],
    [[''], ['diff:cut', 'field']],
  ])('%j is %j', (names, cut) => expect(cutDiff(names)).toEqual(cut));
});

/** A started world with both switch files there, and what a settle needs of it. `beforeOff` runs each time the settle turns the switches off, just before (528). */
async function settling(intents: GeneralAttempt[], script: GeneralScript = {}, kit: Partial<WriteKit> = {}, beforeOff: () => void = () => {}) {
  const w = world(rig, {}, { general: { pending: [{ answer: { ok: true, intents } }], ...script } });
  const generalPath = join(w.dir, 'general-write-enabled');
  writeFileSync(generalPath, '');
  w.env.QBO_GENERAL_WRITE_SWITCH = generalPath;
  const { mode, runtime } = await w.start(kit);
  const entities = new Map([contractEntity('Purchase'), contractEntity('Vendor')].map((def) => [def.entity, def]));
  let failure: unknown = 'not run';
  const run = () =>
    rig.inCall(() =>
      mode.inGeneral(async () => {
        const out = await settlePending({ company: 'garden3d', door: { cfg: runtime.cfg, kit: mode.kit }, wall: mode.kit.wall, entities, turnOffBoth: () => (beforeOff(), turnOffBoth(mode.sw, mode.kit, runtime.cfg)) });
        failure = currentCall()!.failure;
        return out;
      }),
    );
  const files = () => [w.switchPath, generalPath].map(existsSync);
  const outcomes = () => w.general.requests().slice(1);
  return { w, run, files, outcomes, failure: () => failure, gets: () => rig.qbo().filter((got) => got.startsWith('GET purchase/') || got.startsWith('GET vendor/')) };
}
const SETTLED = { ok: true, off: false, tail: undefined };
const OK = { answer: { ok: true, notion: true } };

describe('settlePending', () => {
  it.each<[string, Rec | undefined]>([
    ['outcome-unsettled-deleted.json', undefined],
    ['outcome-settle-unknown.json', { answer: { status: 500, body: '{}' } }],
    ['outcome-settle-sent.json', { Purchase: stored() }],
    ['outcome-settle-failed.json', { Purchase: { Id: '6101', SyncToken: '5' } }],
    ['outcome-settle-sent-diff.json', { Purchase: { Id: '6101', SyncToken: '6' } }],
  ])('%s is the outcome it asks for (A4.1)', async (name, book) => {
    const { w, run, files, outcomes, gets } = await settling([attempt()], { outcome: [name] });
    if (book !== undefined) w.books['purchase/6101'] = book as any;
    const diff = name === 'outcome-settle-sent-diff.json';
    expect(await run()).toEqual({ ...SETTLED, off: diff });
    expect(outcomes()).toEqual([generalVector(name).request]);
    expect([files(), gets()]).toEqual([[!diff, !diff], ['GET purchase/6101']]);
  });

  it("an entity's own compare row is the one used: what QuickBooks adds is sent, and the switches stay on", async () => {
    const { w, run, files, outcomes } = await settling([attempt()], { outcome: [OK] });
    w.books['purchase/6101'] = { Purchase: stored({ EntityRef: { value: '5101', type: 'Vendor', name: 'A' } }) } as any;
    expect(await run()).toEqual(SETTLED);
    expect(outcomes()).toMatchObject([{ result: 'sent' }]);
    expect(files()).toEqual([true, true]);
  });

  it('a SyncToken that is no number is unknown through the read too', async () => {
    const { w, run, outcomes } = await settling([attempt()], { outcome: [OK] });
    w.books['purchase/6101'] = { Purchase: stored({ SyncToken: 'x' }) } as any;
    expect(await run()).toEqual(SETTLED);
    expect(outcomes()).toMatchObject([{ result: 'unknown' }]);
  });

  it('settles the old ones oldest first, by their own ids, a create in its turn; a young one waits (A4.2; 444)', async () => {
    const intents = [
      attempt({ entity: 'Vendor', op: 'create', id: null, sync_token: null, after: { DisplayName: 'A' }, minutes: 40, result: null }),
      attempt({ minutes: 30, id: '06101' }),
      attempt({ minutes: 20, sync_token: '6' }),
      attempt({ entity: 'Vendor', op: 'inactivate', id: '5101', after: { Active: false }, before: { Active: true }, minutes: 10 }),
      attempt({ entity: 'Vendor', op: 'restore', id: '5102', after: { Active: true }, before: { Active: false }, minutes: 9.99 }),
    ];
    // An inactivate's and a restore's line names what it undoes.
    for (const { intent } of intents.slice(3)) intent.undo_of = 'quickbooks-write:garden3d:g:vendor:new:0:1';
    const { w, run, outcomes, gets } = await settling(intents, { lookup: [{ answer: { ok: true, ...intents[0] } }], outcome: [OK, OK, OK, OK] });
    w.books['purchase/6101'] = { Purchase: stored({ SyncToken: '7' }) } as any;
    w.books['vendor/5101'] = { Vendor: { Id: '5101', SyncToken: '6', Active: false } } as any;
    expect(await run()).toEqual(SETTLED);
    expect(gets()).toEqual(['GET purchase/6101', 'GET purchase/6101', 'GET vendor/5101']);
    // The create's query finds nothing, its window long closed.
    const settled = outcomes().filter((asked: any) => asked.cmd === 'outcome');
    expect(settled.map((asked: any) => [asked.key, asked.result])).toEqual([[intents[0].intent.key, 'failed'], ...intents.slice(1, 4).map(({ intent }) => [intent.key, 'sent'])]);
    expect(rig.qbo().filter((got) => got.startsWith('GET query'))).toHaveLength(1);
  });

  it('five young pending creates: each is queried, nothing is recorded, and the call goes on (Review Focus 2; 444)', async () => {
    // Old enough to settle, their windows still open: none found is no answer yet.
    const creates = [1, 2, 3, 4, 5].map((n) => attempt({ entity: 'Vendor', op: 'create', id: null, sync_token: null, after: { DisplayName: 'A' }, n, minutes: 15 - n, result: null }));
    const { run, outcomes, gets } = await settling(creates);
    expect(await run()).toEqual(SETTLED);
    expect([outcomes(), gets()]).toEqual([[], []]);
    expect(rig.qbo().filter((got) => got.startsWith('GET query'))).toHaveLength(5);
  });

  it('an entity no family holds settles by its digests alone', async () => {
    const pending = attempt({ entity: 'Bill', id: '901', after: { VendorRef: { value: '55' } } });
    const { w, run, files, outcomes } = await settling([pending], { outcome: [OK] });
    w.books['bill/901'] = { Bill: { Id: '901', SyncToken: '6', VendorRef: { value: '55', name: 'A' } } } as any;
    expect(await run()).toEqual({ ...SETTLED, off: true });
    expect(outcomes()).toMatchObject([{ result: 'sent-diff', diff: ['VendorRef'] }]);
    expect(files()).toEqual([false, false]);
  });

  it('an outcome that could not be recorded is left for a later settle: the rest settle, and the call goes on', async () => {
    const { w, run, outcomes } = await settling([attempt({ minutes: 30 }), attempt({ sync_token: '6' })], { outcome: [{ answer: { ok: false, reason: 'failed', cause: 'lock' } }, OK] });
    w.books['purchase/6101'] = { Purchase: stored({ SyncToken: '7' }) } as any;
    expect(await run()).toEqual(SETTLED);
    expect(outcomes()).toHaveLength(2);
  });

  it('pending not ok is write:receipt-failed, and nothing is read', async () => {
    const { run, outcomes, gets } = await settling([], { pending: [{ answer: { ok: false, reason: 'failed', cause: 'ledger' } }] });
    expect(await run()).toEqual({ ok: false, reason: 'write:receipt-failed', detail: { case: 'pending' } });
    expect([outcomes(), gets()]).toEqual([[], []]);
  });

  it('a switch file that will not go leaves its sentence, and writes off until restart', async () => {
    const { fs } = createKit();
    const unlink = (async (path: string) => {
      if (basename(path) === 'write-enabled') throw Object.assign(new Error('no'), { code: 'EPERM' });
      return fs.unlink(path);
    }) as typeof fs.unlink;
    const { w, run, files } = await settling([attempt()], { outcome: [OK] }, { fs: { stat: fs.stat, unlink } });
    w.books['purchase/6101'] = { Purchase: { Id: '6101', SyncToken: '6' } } as any;
    expect(await run()).toEqual({ ok: true, off: false, tail: "The switch file couldn't be deleted; delete it by hand." });
    expect(files()).toEqual([true, false]);
  });

  // Changed by Sanctuary Computer (quickbooks-mcp-528), 444 final FB3: a settle stopped between the two leaves writes off, the safe side.
  it('turns the switches off before it asks for the outcome (528)', async () => {
    const asked: number[] = [];
    const s = await settling([attempt()], { outcome: [OK] }, {}, () => asked.push(s.outcomes().length));
    s.w.books['purchase/6101'] = { Purchase: { Id: '6101', SyncToken: '6' } } as any;
    expect(await s.run()).toEqual({ ...SETTLED, off: true });
    expect(asked).toEqual([0]);
    expect(s.outcomes()).toMatchObject([{ cmd: 'outcome', result: 'sent-diff' }]);
  });

  // Changed by Sanctuary Computer (quickbooks-mcp-528), final FA2: the switch-off has finished, not only begun, before the outcome is asked.
  it('both switch files are gone before the outcome is asked, though deleting them is slow (528)', async () => {
    const { fs } = createKit();
    // Changed by Sanctuary Computer (quickbooks-mcp-537), 528 final-2 PA1 and PB1: the files are read as the outcome is asked, in this process,
    // and the command is held until both deletions are done, so how fast its own process runs decides nothing.
    let deleted = 0;
    let bothGone = (): void => undefined;
    const gone = new Promise<void>((done) => (bothGone = done));
    const unlink = (async (path: string) => {
      await new Promise((done) => setTimeout(done, 300));
      await fs.unlink(path);
      if (++deleted === 2) bothGone();
    }) as typeof fs.unlink;
    const asked: boolean[][] = [];
    const real = createKit().spawn;
    const spawn = ((...args: Parameters<typeof real>) => {
      const child = real(...args);
      const { stdin } = child as any;
      const end = stdin.end.bind(stdin);
      stdin.end = (request: string) => {
        if (JSON.parse(request).cmd !== 'outcome') return end(request);
        asked.push(s.files());
        void gone.then(() => end(request));
      };
      return child;
    }) as typeof real;
    const s = await settling([attempt()], { outcome: [OK] }, { spawn, fs: { stat: fs.stat, unlink } });
    s.w.books['purchase/6101'] = { Purchase: { Id: '6101', SyncToken: '6' } } as any;
    expect(await s.run()).toEqual({ ...SETTLED, off: true });
    expect(asked).toEqual([[false, false]]);
    expect(s.outcomes()).toMatchObject([{ cmd: 'outcome', result: 'sent-diff' }]);
  });

  it('a failed settle leaves no failure on the call', async () => {
    const { w, run, failure } = await settling([attempt()], { outcome: [OK] });
    w.books['purchase/6101'] = { answer: { status: 500, body: '{}' } } as any;
    expect(await run()).toEqual(SETTLED);
    expect(failure()).toBeNull();
  });
});

describe('turnOffBoth (SP24)', () => {
  const both = async (present: [boolean, boolean], stuck: string[] = [], general = true) => {
    const w = world(rig, {}, { switchOn: present[0], general: {} });
    const generalWriteSwitch = join(w.dir, 'general-write-enabled');
    if (present[1]) writeFileSync(generalWriteSwitch, '');
    const { fs } = createKit();
    const unlink = (async (path: string) => {
      if (stuck.includes(basename(path))) throw Object.assign(new Error('no'), { code: 'EPERM' });
      return fs.unlink(path);
    }) as typeof fs.unlink;
    const kit = createKit({ fs: { stat: fs.stat, unlink } });
    const answer = await turnOffBoth(createSwitch(kit.fs), kit, { writeSwitch: w.switchPath, generalWriteSwitch: general ? generalWriteSwitch : null } as any);
    return { answer, left: [w.switchPath, generalWriteSwitch].map(existsSync) };
  };
  const STUCK = { off: false, tail: "The switch file couldn't be deleted; delete it by hand." };
  it('deletes both; one gone already, or no general switch, is off too', async () => {
    expect(await both([true, true])).toEqual({ answer: { off: true, tail: undefined }, left: [false, false] });
    expect(await both([false, true])).toEqual({ answer: { off: true, tail: undefined }, left: [false, false] });
    expect(await both([true, false])).toEqual({ answer: { off: true, tail: undefined }, left: [false, false] });
    expect(await both([true, true], [], false)).toEqual({ answer: { off: true, tail: undefined }, left: [false, true] });
  });
  it('either one stuck is not off, and the other goes all the same', async () => {
    expect(await both([true, true], ['write-enabled'])).toEqual({ answer: STUCK, left: [true, false] });
    expect(await both([true, true], ['general-write-enabled'])).toEqual({ answer: STUCK, left: [false, true] });
  });
});
