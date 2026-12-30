// Sanctuary Computer (quickbooks-mcp-444): the undo entry sends, contract 1.4 §24 and §27 (docs/contracts/quickbooks.md in Stacksbot):
// each kind's one POST and its intent, the build step and the rules it still passes, a clear, and a reversal's second read of its original.
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { EventEmitter } from 'events';
import { existsSync, rmSync, writeFileSync } from 'fs';
import { basename } from 'path';
import { fileURLToPath } from 'url';
import { Worker } from 'worker_threads';
import { CLEAR } from '../../../../src/write/general/compare/record.js';
import type { BuildInput, GeneralEntityDef } from '../../../../src/write/general/family.js';
import { ENTITIES as MONEY } from '../../../../src/write/general/money/index.js';
import type { UndoPlan } from '../../../../src/write/general/path.js';
import type { Rec } from '../../../../src/write/general/rules/index.js';
import { journalEntry } from '../../../../src/write/general/money/tools/entities.js';
import { planRestore } from '../../../../src/write/general/undo/restore.js';
import { createKit, type WriteKit } from '../../../../src/write/kit.js';
import { contractEntity, generalCall, qboPath, STAMP_NOW, writeRig } from '../../write-rig.js';
import { OK } from './settle-rig.js';
import { attemptOf, digestsOf, found, KINDS, lineOf, PURCHASE_6102, reasonOf, taken, textOf, undoFixture, undoing as spawning, VENDOR_5102, type Kind } from './undo-rig.js';

jest.setTimeout(30000);
const rig = writeRig();

// Changed by Sanctuary Computer (quickbooks-mcp-537): the fake receipt command runs in a worker thread, not a node process. Each undo asks it
// six times or more, and a node process for each took a loaded machine past the 30 s. The worker runs the same file, whole, for each request,
// in a fresh vm context of its own, as its own process would (task-4 review T4-2 names where it differs, and no case here depends on it: a fake
// that throws emits `error`, not `close 1`; an empty answer is one empty `data` chunk). A vm context isn't freed while its thread lives (about
// 190 KB each, measured over 400 runs), and fork CI's Windows job, which runs every file in one process, ran out of heap with them in this one
// (PR #26's first run); a worker for each request was slow under load (a case past 5 s, red/undo-worker-1.txt). So one worker serves the file
// and is terminated after each test, which frees its contexts (ruling d-20261220-090808090).
const FAKE = fileURLToPath(new URL('../../../fakes/receipt-cmd-general.mjs', import.meta.url));
const CANONICAL = new URL('../../../../src/write/canonical.ts', import.meta.url).href;
/** The worker: for each `{ id, argv, request }` it runs the fake once and posts what it printed and its exit code, or the error it threw. */
const WORKER = `
const { parentPort, workerData: { FAKE, CANONICAL } } = require('worker_threads');
const vm = require('vm');
const SOURCE = require('fs').readFileSync(FAKE, 'utf8');
const META = require('url').pathToFileURL(FAKE).href;
const IMPORTS = { 'node:crypto': () => import('node:crypto'), 'node:fs': () => import('node:fs'), '../../src/write/canonical.ts': () => import(CANONICAL) };
parentPort.on('message', async ({ id, argv, request }) => {
  let out = '';
  const own = { argv, stdin: [Buffer.from(request)], stdout: { write: (text) => void (out += text) }, exitCode: 0 };
  try {
    const context = vm.createContext({ process: own, Buffer, URL, setTimeout });
    const fake = new vm.SourceTextModule(SOURCE, { context, identifier: FAKE, initializeImportMeta: (meta) => void (meta.url = META) });
    await fake.link(async (name) => {
      const held = await IMPORTS[name]();
      const names = Object.keys(held);
      return new vm.SyntheticModule(names, function () { names.forEach((each) => this.setExport(each, held[each])); }, { context });
    });
    await fake.evaluate();
    parentPort.postMessage({ id, out, code: own.exitCode });
  } catch (e) {
    parentPort.postMessage({ id, error: String(e) });
  }
});`;
type Ran = { out: string; code: number } | { error: string };
let receipts: { worker: Worker; waiting: Map<number, (ran: Ran) => void> } | undefined;
let asked = 0;
/** Runs the fake once for `request`, its argv as given, in the file's worker (started on first use): what it printed and its exit code. */
async function runFake(argv: readonly string[], request: string): Promise<{ out: string; code: number }> {
  if (receipts === undefined) {
    const worker = new Worker(WORKER, { eval: true, workerData: { FAKE, CANONICAL } });
    const waiting = new Map<number, (ran: Ran) => void>();
    const fail = (error: string): void => { for (const done of waiting.values()) done({ error }); waiting.clear(); };
    worker.on('message', ({ id, ...ran }: { id: number } & Ran) => { waiting.get(id)?.(ran); waiting.delete(id); });
    worker.on('error', (e) => fail(String(e)));
    worker.on('exit', () => fail('the receipt worker exited'));
    receipts = { worker, waiting };
  }
  const { worker, waiting } = receipts;
  const id = ++asked;
  const ran = await new Promise<Ran>((done) => { waiting.set(id, done); worker.postMessage({ id, argv, request }); });
  if ('error' in ran) throw new Error(ran.error);
  return ran;
}
afterEach(async () => {
  const held = receipts;
  receipts = undefined;
  await held?.worker.terminate();
});
/** The kit's spawn, its command the fake's: a child whose streams say what the run printed. */
const inWorker = ((node: string, argv: readonly string[]) => {
  // Only the fake, run by this node: a command line the kit built wrong fails here as it would for real (task-4 review T4-1).
  if (node !== process.execPath || argv[0] !== FAKE) throw new Error(`the receipt worker was asked to run ${node} ${argv.join(' ')}`);
  const child = Object.assign(new EventEmitter(), { stdin: Object.assign(new EventEmitter(), { end: (request: string) => void answer(request) }), stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => true });
  const answer = async (request: string): Promise<void> => {
    try {
      const { out, code } = await runFake([node, ...argv], request);
      child.stdout.emit('data', Buffer.from(out));
      child.emit('close', code);
    } catch (e) {
      child.emit('error', e);
    }
  };
  return child;
}) as unknown as WriteKit['spawn'];
/** `undoing`, its server's receipt command run in a worker unless the kit gives its own spawn. */
const undoing: typeof spawning = (...given) => {
  const u = spawning(...given);
  const { start } = u.g;
  u.g.start = (kit = {}) => start({ spawn: inWorker, ...kit });
  return u;
};
const ALL: Kind[] = ['restore', 'inactivate', 'reverse'];
const FAULT = { answer: { status: 500, body: JSON.stringify({ Fault: { Error: [{ code: '10000', Message: 'm' }], type: 'SystemFault' } }) } };
const STUCK = "The switch file couldn't be deleted; delete it by hand.";
const OFF = 'Writes are switched off.';
const bodies = (): Rec[] => rig.posts().map((post) => JSON.parse(post.body));
/** `plan` answering these fields. */
const giving = (fields: Rec, entity?: string): UndoPlan => async () => ({ ok: true, fields, ...(entity === undefined ? {} : { entity }) });
/** The entity, its step's inputs kept; `then` changes what it answers. */
function watched(name: string, then: (fields: Rec) => Rec = (fields) => fields, stepFields: string[] = []): { def: GeneralEntityDef; inputs: BuildInput[] } {
  const inputs: BuildInput[] = [];
  const def = contractEntity(name, async (input) => {
    inputs.push(input);
    return { ok: true, fields: then(input.fields), query: {} };
  });
  return { def: { ...def, stepFields: [...def.stepFields, ...stepFields] }, inputs };
}

describe('each kind is sent once, under its own op (A2.1)', () => {
  const REQUEST = { cmd: 'intent', company: 'garden3d', family: 'general' };
  const INTENTS: Record<Kind, Rec> = {
    restore: { entity: 'Purchase', op: 'restore', id: '6101', sync_token: '6', fields: ['EntityRef'], before: { EntityRef: { value: '5101', type: 'Vendor' } }, after: {} },
    inactivate: { entity: 'Vendor', op: 'inactivate', id: '5102', sync_token: '0', fields: ['Active'], before: { Active: true }, after: { Active: false } },
    reverse: { entity: 'JournalEntry', op: 'reverse', id: null, sync_token: null, fields: ['Line', 'PrivateNote', 'TxnDate'], before: {}, after: KINDS.reverse.plan.fields },
  };
  const PATHS: Record<Kind, string> = { restore: 'purchase', inactivate: 'vendor', reverse: 'journalentry' };

  it.each(ALL)('a %s', async (kind) => {
    const { g, run, given, key, files } = undoing(rig, kind);
    const { attempt, fixture } = KINDS[kind];
    expect(await run()).toEqual(undoFixture(fixture));
    expect(rig.posts().map(qboPath)).toEqual([PATHS[kind]]);
    const { fields, after } = INTENTS[kind] as { fields: string[]; after: Rec };
    expect(g.intents()).toEqual([{ ...REQUEST, ...INTENTS[kind], digests: digestsOf(after, fields), reason: 'Fixture write for contract 1.4', undo_of: attempt.intent.key }]);
    expect(g.outcomes()).toMatchObject([{ key, result: 'sent', settled_by: null }]);
    expect(g.cmds().filter((cmd) => cmd !== 'created')).toEqual(['lookup', 'pending', 'undone', 'undone', 'intent', 'outcome']);
    expect(given).toMatchObject([{ op: kind, attempt, stored: { Id: kind === 'restore' ? '6101' : attempt.id_after }, prefs: { bookCloseDate: '2026-10-31' } }]);
    expect(files()).toEqual([true, true]);
  });

  it('what the plan is given is its own: writing on it changes neither the check nor the body', async () => {
    const { run } = undoing(rig, 'restore', {}, {
      plan: async ({ stored, attempt }) => {
        stored.PaymentType = 'x';
        stored.SyncToken = '99';
        attempt.intent.fields.length = 0;
        attempt.intent.key = 'x';
        return { ok: true, fields: { EntityRef: CLEAR } };
      },
    });
    expect(await run()).toEqual(undoFixture('restore-sent'));
    expect(bodies()).toMatchObject([{ PaymentType: 'CreditCard', SyncToken: '6' }]);
  });

  it('the plan’s by-id read is the call’s own', async () => {
    const read: unknown[] = [];
    const { run } = undoing(rig, 'restore', {}, { plan: async ({ readById }) => (read.push(await readById('class', '5401')), { ok: true, fields: { EntityRef: CLEAR } }) });
    await run();
    expect(read).toMatchObject([{ kind: 'found', record: { Id: '5401' } }]);
  });

  it('ids the plan gives are sent as QuickBooks stores them', async () => {
    const { run } = undoing(rig, 'restore', {}, { plan: giving({ EntityRef: { value: '05102', type: 'Vendor' } }) });
    await run();
    expect(bodies()).toMatchObject([{ EntityRef: { value: '5102', type: 'Vendor' } }]);
  });
});

it('a plan’s undefined field is none: the rules judge the record as it is sent', async () => {
  const { def, inputs } = watched('Purchase');
  const { run } = undoing(rig, 'restore', {}, { defs: [def], plan: giving({ EntityRef: CLEAR, TxnDate: undefined }) });
  expect(await run()).toEqual(undoFixture('restore-sent'));
  expect(Object.keys(inputs[0].fields)).toEqual(['EntityRef']);
});

describe('the build step (A2.2)', () => {
  it('a reversal runs the reversing entity’s, as a create, and never the original’s', async () => {
    const [original, reversing] = [watched('Purchase'), watched('JournalEntry')];
    const { run } = undoing(rig, 'reverse', {}, { defs: [original.def, reversing.def] });
    expect(await run()).toEqual(undoFixture('reverse-purchase-cash-sent'));
    expect(original.inputs).toEqual([]);
    expect(reversing.inputs).toMatchObject([{ op: 'create', fetched: null, fields: KINDS.reverse.plan.fields }]);
  });

  it.each<[Kind, string]>([
    ['restore', 'Purchase'],
    ['inactivate', 'Vendor'],
  ])('a %s runs the record’s, as an update', async (kind, name) => {
    const { def, inputs } = watched(name);
    await undoing(rig, kind, {}, { defs: [def] }).run();
    expect(inputs).toMatchObject([{ op: 'update', fields: KINDS[kind].plan.fields, fetched: { Id: kind === 'restore' ? '6101' : '5102' } }]);
  });

  it('a field the step adds is sent and receipted', async () => {
    const { def } = watched('JournalEntry', (fields) => ({ ...fields, Adjustment: false }), ['Adjustment']);
    const { g, run } = undoing(rig, 'reverse', {}, { defs: [def] });
    await run();
    expect(bodies()).toMatchObject([{ Adjustment: false }]);
    expect(g.intents()[0].fields).toEqual(['Adjustment', 'Line', 'PrivateNote', 'TxnDate']);
  });
});

describe('the switches, the sweep and the rules (A2.3)', () => {
  it.each<[string, Kind, ('switchPath' | 'generalPath')[]]>([
    ['categorize’s', 'restore', ['switchPath']],
    ['the general', 'inactivate', ['generalPath']],
    ['either', 'reverse', ['switchPath', 'generalPath']],
  ])('without %s switch file it still sends', async (_name, kind, gone) => {
    const { g, run } = undoing(rig, kind);
    gone.forEach((path) => rmSync(g[path]));
    expect(await run()).toEqual(undoFixture(KINDS[kind].fixture));
    expect(rig.posts()).toHaveLength(1);
  });

  it('an unclean sweep stamp is write:sweep, and nothing is asked of anything', async () => {
    const { g, run } = undoing(rig, 'restore');
    writeFileSync(g.stampPath, '{}');
    expect(reasonOf(await run())).toBe('reason: write:sweep');
    expect([g.cmds(), g.gets()]).toEqual([[], []]);
  });

  it('a company whose call can’t open answers its reason', async () => {
    const { g, run } = undoing(rig, 'restore');
    rig.stacks.handler = () => ({ status: 500, body: '' });
    const result = await run();
    expect(result.isError).toBe(true);
    expect([g.cmds(), rig.posts()]).toEqual([[], []]);
  });

  it.each<[string, Kind, Rec]>([
    ['closed', 'restore', { TxnDate: '2026-10-31' }],
    ['masked', 'inactivate', { TaxIdentifier: 'XXXX1234' }],
    ['stacks-synced', 'inactivate', {}],
  ])('%s still refuses it', async (rule, kind, over) => {
    const { g, run } = undoing(rig, kind);
    if (kind === 'restore') g.edit('Purchase', { SyncToken: '6', EntityRef: { value: '5101' }, ...over });
    else g.books['vendor/5102'] = { Vendor: { ...VENDOR_5102, ...over } };
    // Stacks' own open bill for the vendor.
    if (rule === 'stacks-synced') g.set({ onQuery: () => ({ QueryResponse: { Bill: [{ Id: '1', SyncToken: '0', DocNumber: 'Stacks_1', VendorRef: { value: '5102' }, Balance: 1 }] } }) });
    expect(reasonOf(await run())).toBe(`reason: write:${rule}`);
    expect(g.cmds()).not.toContain('intent');
    expect(rig.posts()).toEqual([]);
  });

  it('a reversal is judged as one, not as a create: with no date it is write:closed, where a create would take today’s', async () => {
    const { TxnDate: _date, ...undated } = KINDS.reverse.plan.fields;
    const { g, run } = undoing(rig, 'reverse', {}, { plan: giving(undated, 'JournalEntry') });
    expect(reasonOf(await run())).toBe('reason: write:closed');
    expect(g.intents()).toEqual([]);
    expect(rig.posts()).toEqual([]);
  });
});

describe('the cap is never an undo’s (A2.4)', () => {
  it('write:cap for an undo is an answer off its row: write:receipt-failed', async () => {
    const { run } = undoing(rig, 'restore', { intent: ['intent-cap.json'] });
    expect(textOf(await run())).toBe('reason: write:receipt-failed\n\nThe receipt command answered not ok; nothing was sent.');
    expect(rig.posts()).toEqual([]);
  });

  it('and is still qbo_write’s answer', async () => {
    const { g } = undoing(rig, 'restore', { intent: ['intent-cap.json'] });
    expect(reasonOf(await g.call(generalCall('class-create').params))).toBe('reason: write:cap');
  });
});

describe('a clear (A2.10)', () => {
  const CUSTOMER = { Id: '5201', SyncToken: '5', DisplayName: 'Fixture Customer', CompanyName: 'Fixture Customer Co', Notes: 'n', Active: true, Balance: 0 };
  const attempt = attemptOf({ entity: 'Customer', id: '5201', token: '4', after: { Notes: 'n' } });
  const customer = (fields: Rec, over: Rec = {}, more: Parameters<typeof undoing>[3] = {}) => {
    const u = undoing(rig, 'restore', { intent: [taken('quickbooks-write:garden3d:g:customer:5201:5:1')] }, { attempt, plan: giving(fields), ...more });
    u.g.books['customer/5201'] = { Customer: { ...CUSTOMER, ...over } };
    // QuickBooks stores the body whole, so a field it leaves out is gone.
    u.g.set({ post: (call) => ({ status: 200, body: JSON.stringify({ Customer: { ...JSON.parse(call.body), SyncToken: '6' } }) }) });
    return u;
  };

  it('on a full-record entity: the whole record without it', async () => {
    await undoing(rig, 'restore').run();
    const [body] = bodies();
    expect(body).toMatchObject({ Id: '6101', SyncToken: '6', sparse: false, PaymentType: 'CreditCard' });
    expect(body).not.toHaveProperty('EntityRef');
  });

  it('through the money entities’ own build step: the whole Purchase without it', async () => {
    const { run } = undoing(rig, 'restore', {}, { defs: [...MONEY] });
    expect(await run()).toEqual(undoFixture('restore-sent'));
    expect(bodies()).toMatchObject([{ Id: '6101', SyncToken: '6', sparse: false, PaymentType: 'CreditCard' }]);
    expect(Object.keys(bodies()[0])).not.toContain('EntityRef');
    expect(Object.keys(bodies()[0])).toEqual(expect.arrayContaining(['AccountRef', 'Line', 'TxnDate']));
  });

  it('on a sparse one: the whole record without it, and the step is given CLEAR', async () => {
    const { def, inputs } = watched('Customer');
    const { g, run } = customer({ Notes: CLEAR }, {}, { defs: [def] });
    expect(lineOf(await run())).toMatchObject({ result: 'sent', op: 'restore', fields: ['Notes'] });
    const { Notes: _cleared, ...kept } = CUSTOMER;
    expect(bodies()).toEqual([{ ...kept, sparse: false }]);
    expect(inputs[0].fields.Notes).toBe(CLEAR);
    expect(g.intents()).toMatchObject([{ fields: ['Notes'], before: { Notes: 'n' }, after: {} }]);
  });

  it('a restore of a sparse entity that clears nothing goes sparse', async () => {
    await customer({ Notes: 'old' }).run();
    expect(bodies()).toEqual([{ Id: '5201', SyncToken: '5', sparse: true, Notes: 'old' }]);
  });

  it('a Customer’s masked identifier refuses a clear, and only a clear', async () => {
    const masked = { PrimaryTaxIdentifier: 'XXXX1234' };
    const { g, run } = customer({ Notes: CLEAR }, masked);
    expect(reasonOf(await run())).toBe('reason: write:masked');
    expect(g.cmds()).not.toContain('intent');
  });
  it('a Customer’s masked identifier lets a value back', async () => {
    expect(lineOf(await customer({ Notes: 'old' }, { PrimaryTaxIdentifier: 'XXXX1234' }).run())).toMatchObject({ op: 'restore' });
    expect(rig.posts()).toHaveLength(1);
  });
  it('a clear of a field the record no longer has needs no whole record, so masks refuse nothing', async () => {
    const two = attemptOf({ entity: 'Customer', id: '5201', token: '4', after: { Notes: 'n', Title: 't' } });
    const { g, run } = customer({ Notes: 'old', Title: CLEAR }, { PrimaryTaxIdentifier: 'XXXX1234' }, { attempt: two });
    await run();
    expect(bodies()).toEqual([{ Id: '5201', SyncToken: '5', sparse: true, Notes: 'old' }]);
    expect(g.intents()[0].fields).toEqual(['Notes']);
  });
  it('a clear of a field the record no longer has, alone, is write:noop', async () => {
    const { g, run } = customer({ Notes: CLEAR }, { Notes: undefined });
    expect(reasonOf(await run())).toBe('reason: write:noop');
    expect(g.cmds()).not.toContain('intent');
  });

  it('the rules judge the record without the field: an account number cleared is a change of it', async () => {
    const account = attemptOf({ entity: 'Account', id: '5301', token: '1', after: { AcctNum: '100' } });
    const { g, run } = undoing(rig, 'restore', {}, { attempt: account, plan: giving({ AcctNum: CLEAR }) });
    g.edit('Account', { SyncToken: '2', AcctNum: '100' });
    expect(textOf(await run())).toBe('reason: write:stacks-synced\n\nStacks finds accounts by their number; nothing was sent.');
  });

  it.each<[string, (fields: Rec) => Rec]>([
    ['makes a clear the plan didn’t', (fields) => ({ ...fields, CompanyName: CLEAR })],
    ['drops one it did', () => ({ CompanyName: 'x' })],
  ])('a step that %s is fork-error, with no intent', async (_name, then) => {
    const { g, run } = customer({ Notes: CLEAR }, {}, { defs: [watched('Customer', then).def] });
    expect(reasonOf(await run())).toBe('reason: fork-error');
    expect(g.cmds()).not.toContain('intent');
  });
});

describe('a reversal reads its original again before it sends (A2.11)', () => {
  const REFUSED = { key: KINDS.reverse.key, result: 'refused', id_after: null, sync_token_after: null, settled_by: null, diff: null, error: null, note: null };
  /** The second GET of the original finds this. */
  const second = (book: any, script = {}) => {
    const u = undoing(rig, 'reverse', script);
    let gets = 0;
    u.g.set({
      onGet: (path) => {
        if (path !== 'purchase/6102' || ++gets !== 2) return;
        if (book === undefined) delete u.g.books[path];
        else u.g.books[path] = book;
      },
    });
    return u;
  };
  const MOVED = `reason: write:changed-since\nreceipt: ${KINDS.reverse.key}\n\nThe record changed in QuickBooks while its reversal was being prepared; nothing was sent.`;

  it.each<[string, any]>([
    ['moved', { Purchase: { ...PURCHASE_6102, SyncToken: '1' } }],
    ['gone', undefined],
  ])('one %s since: nothing is sent, and the outcome is refused', async (_name, book) => {
    const { g, run } = second(book);
    expect(textOf(await run())).toBe(MOVED);
    expect(g.outcomes()).toEqual([{ cmd: 'outcome', company: 'garden3d', family: 'general', ...REFUSED }]);
    expect(g.cmds().slice(-2)).toEqual(['intent', 'outcome']);
    expect(rig.posts()).toEqual([]);
  });

  it('one that can’t be read: the read’s own reason, nothing sent, and the outcome is refused', async () => {
    const { g, run } = second(FAULT);
    expect(reasonOf(await run())).toBe('reason: http-500');
    expect(g.outcomes()).toMatchObject([REFUSED]);
    expect(rig.posts()).toEqual([]);
  });

  it('the refused outcome not recorded: the same answer, and nothing sent (Review Focus 5)', async () => {
    const { g, run } = second({ Purchase: { ...PURCHASE_6102, SyncToken: '1' } }, { outcome: [{ answer: { ok: false, reason: 'failed', cause: 'lock' } }] });
    expect(textOf(await run())).toBe(MOVED);
    expect(g.outcomes()).toHaveLength(1);
    expect(rig.posts()).toEqual([]);
  });

  it('only a reversal does: a restore reads its record once', async () => {
    const { g, run } = undoing(rig, 'restore');
    await run();
    expect(g.gets().filter((path) => path === 'purchase/6101')).toHaveLength(1);
  });
});

describe('what its settles find goes with the answer (Review Focus 3)', () => {
  const { fs } = createKit();
  const unlink = (async (path: string) => {
    if (basename(path) === 'write-enabled') throw Object.assign(new Error('no'), { code: 'EPERM' });
    return fs.unlink(path);
  }) as typeof fs.unlink;
  const kit = { fs: { stat: fs.stat, unlink } };
  /** Purchase 6101's payee fill, unanswered; what QuickBooks holds has the payee and something else asked of it. */
  const lost = attemptOf({ result: 'unknown', minutes: 20, after: { EntityRef: { value: '5101', type: 'Vendor' }, PrivateNote: 'asked' } });
  const landed = { ...attemptOf({ after: lost.intent.after as Rec }), result: 'sent-diff' };
  const plan = giving({ EntityRef: CLEAR, PrivateNote: CLEAR });
  const own = (script = {}) => {
    const u = undoing(rig, 'restore', { lookup: [found(lost), found(landed)], outcome: [OK, OK], ...script }, { attempt: lost, plan });
    u.g.edit('Purchase', { SyncToken: '6', EntityRef: { value: '5101', type: 'Vendor' }, PrivateNote: 'other' });
    return u;
  };

  it('its own attempt settled sent-diff turns both switches off, and the undo goes on and says so', async () => {
    const { g, run, files } = own();
    const result = await run();
    // `writes_off` is the send's own deletion: the settle's is told after the data item.
    expect(lineOf(result)).toMatchObject({ result: 'sent', op: 'restore', writes_off: false });
    expect(result.content.slice(1)).toEqual([{ type: 'text', text: `WARNING: ${OFF}` }]);
    expect(g.outcomes()).toMatchObject([{ key: lost.intent.key, result: 'sent-diff' }, { result: 'sent' }]);
    expect(files()).toEqual([false, false]);
    expect(rig.posts()).toHaveLength(1);
  });

  it('a switch file that can’t be deleted is told after a sent undo', async () => {
    const { g, run } = own();
    await g.start(kit);
    const { content } = await run();
    expect(content[1]).toEqual({ type: 'text', text: `WARNING: ${STUCK}` });
  });

  /** Its own attempt settled sent-diff, with a file stuck unless `over` says otherwise, then a plan that ends the undo. */
  const ended = async (plan: UndoPlan, over: Parameters<ReturnType<typeof own>['g']['start']>[0] = kit): Promise<string> => {
    const u = undoing(rig, 'restore', { lookup: [found(lost), found(landed)] }, { attempt: lost, plan });
    u.g.edit('Purchase', { SyncToken: '6', EntityRef: { value: '5101', type: 'Vendor' }, PrivateNote: 'other' });
    await u.g.start(over);
    return textOf(await u.run());
  };
  it('and after one the plan refuses', async () => {
    expect(await ended(async () => ({ ok: false, reason: 'write:no-reversal', detail: { case: 'linked' } }))).toBe(`${textOf(undoFixture('no-reversal-linked'))} ${STUCK}`);
  });

  it('both files deleted, and the plan refuses: the refusal says so', async () => {
    expect(await ended(async () => ({ ok: false, reason: 'write:no-reversal', detail: { case: 'linked' } }), {})).toBe(`${textOf(undoFixture('no-reversal-linked'))} ${OFF}`);
  });

  it('and after one that throws', async () => {
    const text = await ended(async () => {
      throw new Error('a bug');
    });
    expect(text).toMatch(/^reason: fork-error\n/);
    expect(text.endsWith(` ${STUCK}`)).toBe(true);
    expect(rig.posts()).toEqual([]);
  });

  it('a file the first settle left and the second deleted is told as deleted', async () => {
    let refusals = 1;
    const once = (async (path: string) => {
      if (basename(path) === 'write-enabled' && refusals-- > 0) throw Object.assign(new Error('no'), { code: 'EPERM' });
      return fs.unlink(path);
    }) as typeof fs.unlink;
    const other = attemptOf({ n: 2, result: 'unknown', minutes: 20, after: lost.intent.after as Rec });
    const { g, run, files } = own({ pending: [{ answer: { ok: true, intents: [other] } }], outcome: [OK, OK, OK] });
    await g.start({ fs: { stat: fs.stat, unlink: once } });
    const { content } = await run();
    expect(g.outcomes()).toMatchObject([{ key: lost.intent.key, result: 'sent-diff' }, { key: other.intent.key, result: 'sent-diff' }, { result: 'sent' }]);
    expect(files()).toEqual([false, false]);
    expect(content.slice(1)).toEqual([{ type: 'text', text: `WARNING: ${OFF}` }]);
  });

  it.each([
    ['stuck', kit.fs, STUCK],
    ['deleted', fs, OFF],
  ])('a settle that throws after it turned writes off tells it too: %s', async (_name, files, said) => {
    const one = { ...lost, intent: { ...lost.intent } };
    const two = attemptOf({ n: 2, result: 'unknown', minutes: 20, after: lost.intent.after as Rec });
    const u = undoing(rig, 'inactivate', { pending: [{ answer: { ok: true, intents: [one, two] } }], outcome: [OK, OK] });
    u.g.edit('Purchase', { SyncToken: '6', EntityRef: { value: '5101', type: 'Vendor' }, PrivateNote: 'other' });
    // The clock throws once the first settle has turned writes off: the second settle never returns.
    const wall = () => {
      if (!existsSync(u.g.generalPath)) throw new Error('a bug after the deletion');
      return STAMP_NOW;
    };
    await u.g.start({ fs: files, wall });
    const text = textOf(await u.run());
    expect(text).toMatch(/^reason: fork-error\n/);
    expect(text.endsWith(` ${said}`)).toBe(true);
    expect(u.g.outcomes()).toMatchObject([{ key: one.intent.key, result: 'sent-diff' }]);
    expect(rig.posts()).toEqual([]);
  });

  // Changed by Sanctuary Computer (quickbooks-mcp-528), 444 finals FA5 and FB2: the undo's own send that turns the switches off again adds the by-hand sentence itself; the undo adds none.
  /** QuickBooks stores the restore's body with PrivateNote kept, so the send is sent-diff; `over` goes on top. */
  const storedDiff = (g: ReturnType<typeof own>['g'], over: Rec = {}) =>
    g.set({ post: (call) => ({ status: 200, body: JSON.stringify({ Purchase: { ...JSON.parse(call.body), PrivateNote: 'kept', SyncToken: '7', ...over } }) }) });
  const times = (text: string, sentence: string): number => text.split(sentence).length - 1;

  it('a file stuck at the settle and the undo’s own send sent-diff: the by-hand sentence once (528)', async () => {
    const { g, run } = own();
    storedDiff(g);
    await g.start(kit);
    const result = await run();
    expect(lineOf(result)).toMatchObject({ result: 'sent-diff', op: 'restore', writes_off: false });
    expect(result.content.slice(1)).toEqual([{ type: 'text', text: `WARNING: ${STUCK}` }]);
  });

  it('a file stuck at the settle and the undo’s own send answered with another Id: the error holds the by-hand sentence once (528)', async () => {
    const { g, run } = own();
    storedDiff(g, { Id: '6199' });
    await g.start(kit);
    const result = await run();
    expect(result.isError).toBe(true);
    expect(result.content).toHaveLength(1);
    expect(textOf(result)).toContain('note: id-mismatch');
    expect(times(textOf(result), STUCK)).toBe(1);
    // The words before it are the stuck case's too (quickbooks-mcp-391).
    expect(textOf(result).endsWith(`\n\nQuickBooks answered with another record's Id; this server has stopped the writes whose switch file it couldn't delete until it restarts; it will be settled by a later call. ${STUCK}`)).toBe(true);
  });

  // Changed by Sanctuary Computer (quickbooks-mcp-528), 444 final FB1: "Writes are switched off." only when a turnOff in this call deleted a file, as src/write/undo.ts says it.
  it('both files gone before the call, its own attempt settled sent-diff, the restore sent: no sentence (528)', async () => {
    const { g, run, files } = own();
    rmSync(g.switchPath);
    rmSync(g.generalPath);
    const result = await run();
    expect(g.outcomes()).toMatchObject([{ key: lost.intent.key, result: 'sent-diff' }, { result: 'sent' }]);
    expect(lineOf(result)).toMatchObject({ result: 'sent', op: 'restore', writes_off: false });
    expect(result.content).toHaveLength(1);
    expect(files()).toEqual([false, false]);
  });

  it('both files gone before the call, and the plan refuses: the refusal alone (528)', async () => {
    const u = undoing(rig, 'restore', { lookup: [found(lost), found(landed)] }, { attempt: lost, plan: async () => ({ ok: false, reason: 'write:no-reversal', detail: { case: 'linked' } }) });
    u.g.edit('Purchase', { SyncToken: '6', EntityRef: { value: '5101', type: 'Vendor' }, PrivateNote: 'other' });
    rmSync(u.g.switchPath);
    rmSync(u.g.generalPath);
    expect(await u.run()).toEqual(undoFixture('no-reversal-linked'));
  });

  it('a settle that deleted both, then another that found both gone: still the deleted sentence (528)', async () => {
    const other = attemptOf({ n: 2, result: 'unknown', minutes: 20, after: lost.intent.after as Rec });
    const { g, run } = own({ pending: [{ answer: { ok: true, intents: [other] } }], outcome: [OK, OK, OK] });
    const result = await run();
    expect(g.outcomes()).toMatchObject([{ key: lost.intent.key, result: 'sent-diff' }, { key: other.intent.key, result: 'sent-diff' }, { result: 'sent' }]);
    expect(result.content.slice(1)).toEqual([{ type: 'text', text: `WARNING: ${OFF}` }]);
  });

  // Changed by Sanctuary Computer (quickbooks-mcp-528), finals FB1 and FA1: one file's deletion is enough, whichever file it is.
  it.each([
    ['the general file gone before the call, the settle deleted write-enabled', 'generalPath'],
    ['write-enabled gone before the call, the settle deleted the general file', 'switchPath'],
  ] as const)('%s: the deleted sentence once (528)', async (_name, gone) => {
    const { g, run, files } = own();
    rmSync(g[gone]);
    const result = await run();
    expect(lineOf(result)).toMatchObject({ result: 'sent', op: 'restore', writes_off: false });
    expect(result.content.slice(1)).toEqual([{ type: 'text', text: `WARNING: ${OFF}` }]);
    expect(files()).toEqual([false, false]);
  });

  // Changed by Sanctuary Computer (quickbooks-mcp-528), final FB2: a deletion beside a stuck file is kept, so a later settle that finds both gone still says it.
  it('a settle deleted one file and left the other stuck, a person removed it, a later settle found both gone: the deleted sentence (528)', async () => {
    const other = attemptOf({ n: 2, result: 'unknown', minutes: 20, after: lost.intent.after as Rec });
    const { g, run, files } = own({ pending: [{ answer: { ok: true, intents: [other] } }], outcome: [OK, OK, OK] });
    // write-enabled the fork can't delete; once the first settle has turned the general file off, a person removes it by hand.
    const wall = () => {
      if (!existsSync(g.generalPath) && existsSync(g.switchPath)) rmSync(g.switchPath);
      return STAMP_NOW;
    };
    await g.start({ ...kit, wall });
    const result = await run();
    expect(g.outcomes()).toMatchObject([{ key: lost.intent.key, result: 'sent-diff' }, { key: other.intent.key, result: 'sent-diff' }, { result: 'sent' }]);
    expect(files()).toEqual([false, false]);
    expect(result.content.slice(1)).toEqual([{ type: 'text', text: `WARNING: ${OFF}` }]);
  });

  // Changed by Sanctuary Computer (quickbooks-mcp-537), 528 final-2 PB2: which settle deleted a file is told, whatever a person does between two.
  it('a settle found a file stuck and deleted none, a person removed it, a later settle found both gone: no sentence (537)', async () => {
    const other = attemptOf({ n: 2, result: 'unknown', minutes: 20, after: lost.intent.after as Rec });
    const { g, run, files } = own({ pending: [{ answer: { ok: true, intents: [other] } }], outcome: [OK, OK, OK] });
    rmSync(g.generalPath);
    let refused = 0;
    const stuck = (async (path: string) => {
      if (basename(path) !== 'write-enabled') return fs.unlink(path);
      refused++;
      throw Object.assign(new Error('no'), { code: 'EPERM' });
    }) as typeof fs.unlink;
    const wall = () => {
      if (refused > 0) rmSync(g.switchPath, { force: true });
      return STAMP_NOW;
    };
    await g.start({ fs: { stat: fs.stat, unlink: stuck }, wall });
    const result = await run();
    expect(g.outcomes()).toMatchObject([{ key: lost.intent.key, result: 'sent-diff' }, { key: other.intent.key, result: 'sent-diff' }, { result: 'sent' }]);
    expect(refused).toBeGreaterThan(0);
    expect(files()).toEqual([false, false]);
    expect(result.content).toHaveLength(1);
  });

  it('both files gone at the first settle, one made again by a person, a later settle deleted it: the deleted sentence (537)', async () => {
    const other = attemptOf({ n: 2, result: 'unknown', minutes: 20, after: lost.intent.after as Rec });
    const { g, run, files } = own({ pending: [{ answer: { ok: true, intents: [other] } }], outcome: [OK, OK, OK] });
    rmSync(g.switchPath);
    rmSync(g.generalPath);
    let made = 0;
    const wall = () => {
      // Once the first settle's outcome is recorded, its switch-off is past.
      if (made === 0 && g.outcomes().length === 1) {
        made++;
        writeFileSync(g.generalPath, '');
      }
      return STAMP_NOW;
    };
    await g.start({ wall });
    const result = await run();
    expect(g.outcomes()).toMatchObject([{ key: lost.intent.key, result: 'sent-diff' }, { key: other.intent.key, result: 'sent-diff' }, { result: 'sent' }]);
    expect([made, files()]).toEqual([1, [false, false]]);
    expect(result.content.slice(1)).toEqual([{ type: 'text', text: `WARNING: ${OFF}` }]);
  });

  // Changed by Sanctuary Computer (quickbooks-mcp-528), final FB4: the undo's own send is not watched; its deletion is `writes_off`, with no sentence.
  it('no settle touched a switch, and the undo’s own send sent-diff turned both off: writes_off, no sentence (528)', async () => {
    const u = undoing(rig, 'restore');
    storedDiff(u.g);
    const result = await u.run();
    expect(lineOf(result)).toMatchObject({ result: 'sent-diff', op: 'restore', writes_off: true });
    expect(result.content).toHaveLength(1);
    expect(u.files()).toEqual([false, false]);
  });

  it.each([
    ['stuck', kit, STUCK],
    ['deleted', {}, OFF],
  ])('another attempt’s settle tells it too: %s', async (_name, over, said) => {
    const other = { ...lost, intent: { ...lost.intent } };
    const u = undoing(rig, 'inactivate', { pending: [{ answer: { ok: true, intents: [other] } }], outcome: [OK, OK] });
    u.g.edit('Purchase', { SyncToken: '6', EntityRef: { value: '5101', type: 'Vendor' }, PrivateNote: 'other' });
    await u.g.start(over);
    const { content } = await u.run();
    expect(content[1]).toEqual({ type: 'text', text: `WARNING: ${said}` });
  });
});

// Changed by Sanctuary Computer (quickbooks-mcp-528), 444 finals FA2 and FB4: an undo makes step 5's linked reads too.
it('a restore of a Bill Payment’s lines that link a vendor credit QuickBooks no longer has is write:not-found, nothing sent (528)', async () => {
  const before = [{ Amount: 120, LinkedTxn: [{ TxnId: '6201', TxnType: 'Bill' }] }, { Amount: 1, LinkedTxn: [{ TxnId: '7', TxnType: 'VendorCredit' }] }];
  const attempt = attemptOf({ entity: 'BillPayment', id: '6301', token: '0', before: { Line: before }, after: { Line: [{ Amount: 120, LinkedTxn: [{ TxnId: '6201', TxnType: 'Bill' }] }] } });
  const { g, run } = undoing(rig, 'restore', {}, { attempt, plan: giving({ Line: before }) });
  expect(reasonOf(await run())).toBe('reason: write:not-found');
  expect(g.gets()).toContain('vendorcredit/7');
  expect(g.intents()).toEqual([]);
  expect(rig.posts()).toEqual([]);
});

it('a restore that names a vendor QuickBooks refuses now: its Fault is write:failed, with the receipt (Review Focus 4)', async () => {
  const { g, run, key } = undoing(rig, 'restore', {}, { plan: giving({ EntityRef: { value: '5199', type: 'Vendor' } }) });
  g.set({ post: () => ({ status: 400, body: JSON.stringify({ Fault: { Error: [{ code: '610', Message: 'made inactive' }], type: 'ValidationFault' } }) }) });
  const text = textOf(await run());
  expect(text).toContain('reason: write:failed');
  expect(text).toContain(`receipt: ${key}`);
  expect(g.outcomes()).toMatchObject([{ key, result: 'failed', error: { code: '610' } }]);
  expect(bodies()).toMatchObject([{ EntityRef: { value: '5199' } }]);
});

// Changed by Sanctuary Computer (quickbooks-mcp-537), 530 final-1b FB1: what `write:line-parts` says of an undo (contract 1.4 General reasons).
it('a Line update whose journal line names an Employee on a journal line since: its undo is write:changed-since, judged before any rule', () => {
  const line = (Amount: number, over: Rec = {}): Rec => ({ DetailType: 'JournalEntryLineDetail', Amount, JournalEntryLineDetail: { PostingType: 'Debit', AccountRef: { value: '77' }, ...over } });
  const attempt = attemptOf({ entity: 'JournalEntry', id: '6501', before: { Line: [line(42)] }, after: { Line: [line(50)] } }) as any;
  const plan = (stored: Rec) => planRestore({ attempt, stored: { Id: '6501', SyncToken: '6', Line: [{ ...stored, Id: '0' }] } }, journalEntry.compare!);
  expect(plan(line(50))).toMatchObject({ ok: true });
  expect(plan(line(50, { Entity: { Type: 'Employee', EntityRef: { value: '9' } } }))).toEqual({ ok: false, reason: 'write:changed-since' });
});
