// Sanctuary Computer (quickbooks-mcp-433): the general write's one send and the reading of its answer, contract 1.4 §24 General order step 10,
// General compare, §23 and §26 (docs/contracts/quickbooks.md in Stacksbot): through the started server, the guard and the stub network.
// Changed by Sanctuary Computer (quickbooks-mcp-435): a Fault in a 5xx answer, on a create and on an update.
import { describe, expect, it, jest } from '@jest/globals';
import { createHash } from 'crypto';
import { existsSync, readFileSync, rmSync } from 'fs';
import { basename } from 'path';
import { postGeneral } from '../../../src/write/client.js';
import { updateBody } from '../../../src/write/general/compare/form.js';
import { runGeneral } from '../../../src/write/general/path.js';
import { requestidOf } from '../../../src/write/general/send.js';
import type { GeneralEntityDef } from '../../../src/write/general/family.js';
import type { Rec } from '../../../src/write/general/rules/index.js';
import { createKit } from '../../../src/write/kit.js';
import { writeMode } from '../../../src/write/mode.js';
import { fakePath, QBO_HOST, REALMS } from '../../helpers/server.js';
import { stacksFake } from '../../fakes/stacks-token.js';
import type { StubAnswer, StubCall } from '../../fakes/stub-network.js';
import { contractEntity, generalCall, generalWorld, intentOk, qboPath, STAMP_NOW, testFamilies, writeRig, type GeneralWorld } from '../write-rig.js';
import { generalVector, type GeneralScript } from './receipt-rig.js';

jest.setTimeout(30000);
const rig = writeRig();
type Result = { content: { type: 'text'; text: string }[]; isError?: boolean };
const json = (name: string): any => JSON.parse(readFileSync(fakePath(`general/${name}.json`), 'utf8'));
const fixtureOf = (name: string): Result => json(`tool-results/qbo_write/${name}`);
const textOf = ({ content }: Result): string => content[0].text;
const lineOf = (result: Result): Rec => JSON.parse(textOf(result));
const reasonOf = (result: Result): string => textOf(result).split('\n')[0];
const keyOf = (name: string): string => (intentOk(generalCall(name).params).answer as { key: string }).key;
const sha40 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 40);
const queryOf = (call: StubCall): string => call.path!.split('?')[1];
const NOTHING = { id_after: null, sync_token_after: null, settled_by: null, diff: null, error: null, note: null };
const fault = (code: string, tid?: string, status = 400): StubAnswer => ({ status, body: JSON.stringify({ Fault: { Error: [{ code, Message: 'm' }], type: 'ValidationFault' } }), headers: tid === undefined ? {} : { intuit_tid: tid } });
const STUCK = "The switch file couldn't be deleted; delete it by hand.";
/** Switch files whose names here can't be deleted. */
const stuck = (...names: string[]) => {
  const { fs } = createKit();
  const unlink = (async (path: string) => {
    if (names.includes(basename(path))) throw Object.assign(new Error('no'), { code: 'EPERM' });
    return fs.unlink(path);
  }) as typeof fs.unlink;
  return { fs: { stat: fs.stat, unlink } };
};
const files = (g: GeneralWorld): boolean[] => [g.switchPath, g.generalPath].map(existsSync);

/** A world the call `name` is sent in. */
function sending(name: string, script: GeneralScript = {}, defs: GeneralEntityDef[] = []) {
  const { params } = generalCall(name);
  const g = generalWorld(rig, { intent: [intentOk(params)], ...script }, defs);
  g.stores();
  return { g, params, call: (): Promise<Result> => g.call(params) };
}

describe('every contract call is sent once, and answers its fixture (A1.3, A3.1, A3.2, A4.8)', () => {
  const ENTITIES = ['vendor', 'customer', 'account', 'class', 'item', 'purchase', 'bill', 'billpayment', 'journalentry', 'transfer', 'deposit', 'vendorcredit'];
  it.each(ENTITIES.flatMap((entity) => [`${entity}-create`, `${entity}-update`]))('%s', async (name) => {
    const { g, params, call } = sending(name);
    expect(await call()).toEqual(fixtureOf(`${name}-sent`));
    const [post, ...more] = rig.posts();
    expect(more).toEqual([]);
    const { entity, ...fields } = params.record;
    const update = params.op === 'update';
    const requestid = `requestid=${sha40(keyOf(name))}`;
    expect(queryOf(post)).toBe(update ? `operation=update&minorversion=75&${requestid}${entity === 'Item' ? '&include=donotupdateaccountontxns' : ''}` : `minorversion=75&${requestid}`);
    expect(post.path).toContain(`/${entity.toLowerCase()}?`);
    const fetched = Object.values(g.books[`${entity.toLowerCase()}/${params.id}`] ?? {})[0] as Rec;
    const form = contractEntity(entity).updateForm;
    const built = update ? updateBody({ fetched, changes: fields, form }) : { ok: true as const, body: fields };
    expect(built.ok && JSON.parse(post.body)).toEqual(built.ok && built.body);
    const line = lineOf(fixtureOf(`${name}-sent`));
    expect(g.cmds().slice(-2)).toEqual(['intent', 'outcome']);
    expect(g.outcomes()).toEqual([{ cmd: 'outcome', company: 'garden3d', family: 'general', key: keyOf(name), ...NOTHING, result: 'sent', id_after: update ? null : line.id, sync_token_after: line.sync_token }]);
    expect(files(g)).toEqual([true, true]);
  });

  it('an update’s body is sparse or whole by its entity’s form, at the version read (A3.1)', async () => {
    await sending('customer-update').call();
    expect(JSON.parse(rig.posts()[0].body)).toEqual({ Id: '5201', SyncToken: '4', sparse: true, GivenName: 'Ada' });
    await rig.stop();
    await sending('vendor-update').call();
    expect(JSON.parse(rig.posts()[1].body)).toEqual({ Id: '5101', SyncToken: '2', sparse: false, DisplayName: 'Fixture Vendor', Active: true, Balance: 0, CompanyName: 'Fixture Vendor Co' });
  });

  it('a field named at its stored value is no change: the result leaves it out, and it is not compared (T6-1)', async () => {
    const { g, params } = sending('vendor-update');
    const result = await g.call({ ...params, record: { ...params.record, DisplayName: 'Fixture Vendor' } });
    expect(lineOf(result)).toMatchObject({ result: 'sent', fields: ['CompanyName'] });
    expect(g.intents()).toMatchObject([{ fields: ['CompanyName'] }]);
  });

  it('a field its build step adds is sent (A5.3)', async () => {
    const { g, params } = sending('account-create', {}, [contractEntity('Account', async ({ fields }) => ({ ok: true, fields: { ...fields, SubAccount: true }, query: {} }))]);
    const result = await g.call({ ...params, record: { ...params.record, ParentRef: { value: '35' } } });
    expect(JSON.parse(rig.posts()[0].body)).toMatchObject({ SubAccount: true, ParentRef: { value: '35' } });
    expect(lineOf(result)).toMatchObject({ result: 'sent', fields: ['AccountType', 'Name', 'ParentRef', 'SubAccount'] });
  });
});

describe('requestidOf (A3.2)', () => {
  it('is the contract’s, 40 hex characters of the key’s digest', () => {
    const { key, requestid } = json('requestid');
    expect(requestidOf(key)).toBe(requestid);
  });
});

type Row = {
  name: string;
  post: StubAnswer | ((g: GeneralWorld, call: StubCall) => StubAnswer);
  whole?: string;
  outcome: Rec;
  off?: boolean;
};
const ROWS: [string, Row][] = [
  ['Fault 5010', { name: 'account-update', post: fault('5010'), whole: 'account-update-stale', outcome: { result: 'stale' } }],
  ['Fault 6200', { name: 'journalentry-create', post: fault('6200', 'fake-tid-g003'), whole: 'closed-after-send', outcome: { result: 'failed', error: { code: '6200', intuit_tid: 'fake-tid-g003' } } }],
  ['another Fault, on an update', { name: 'item-update', post: fault('6000', 'fake-tid-g001'), whole: 'item-update-failed', outcome: { result: 'failed', error: { code: '6000', intuit_tid: 'fake-tid-g001' } } }],
  ['another Fault, on a create', { name: 'transfer-create', post: fault('6000', 'fake-tid-g002'), whole: 'transfer-create-failed', outcome: { result: 'failed', error: { code: '6000', intuit_tid: 'fake-tid-g002' } } }],
  [
    'stored with a difference',
    { name: 'purchase-update', post: (g, call) => ({ status: 200, body: JSON.stringify(g.stored(call, { PrivateNote: 'x' })) }), whole: 'sent-diff', outcome: { result: 'sent-diff', sync_token_after: '6', diff: ['PrivateNote'] }, off: true },
  ],
  [
    'another Id, on an update',
    { name: 'class-update', post: (g, call) => ({ status: 200, body: JSON.stringify(g.stored(call, { Id: '5409' })) }), whole: 'unknown-id-mismatch', outcome: { result: 'unknown', note: 'id-mismatch' }, off: true },
  ],
];

describe('each other answer: its outcome, its result, one send (A1.4)', () => {
  it.each(ROWS)('%s', async (_name, { name, post, whole, outcome, off = false }) => {
    const { g, call } = sending(name);
    g.set({ post: (sent) => (typeof post === 'function' ? post(g, sent) : post) });
    expect(await call()).toEqual(fixtureOf(whole!));
    expect(g.outcomes()).toMatchObject([{ key: keyOf(name), ...NOTHING, ...outcome }]);
    expect(rig.posts()).toHaveLength(1);
    expect(files(g)).toEqual([!off, !off]);
  });

  it('Fault 6210 is closed too, in a 2xx as well, its code in the text', async () => {
    const { g, call } = sending('vendor-update');
    g.set({ post: () => fault('6210', undefined, 200) });
    expect(textOf(await call())).toBe(`reason: write:closed\nreceipt: ${keyOf('vendor-update')}\ncode: 6210\n\nQuickBooks answered the send with Fault 6210: the books are closed.`);
    expect(g.outcomes()).toMatchObject([{ result: 'failed', error: { code: '6210', intuit_tid: null } }]);
  });

  it('a create with a difference: its new Id is recorded, and both files go', async () => {
    const { g, call } = sending('vendor-create');
    g.stores({ DisplayName: 'Fixture Vendor 2' });
    expect(lineOf(await call())).toMatchObject({ result: 'sent-diff', id: '5102', sync_token: '0', diff: ['DisplayName'], writes_off: true });
    expect(g.outcomes()).toMatchObject([{ result: 'sent-diff', id_after: '5102', sync_token_after: '0', diff: ['DisplayName'] }]);
    expect(files(g)).toEqual([false, false]);
  });

  const record = (over: Rec) => (g: GeneralWorld, call: StubCall): StubAnswer => ({ status: 200, body: JSON.stringify(g.stored(call, over)) });
  const status = (code: number, body = '{}') => (): StubAnswer => ({ status: code, body });
  it.each<[string, string, (g: GeneralWorld, call: StubCall) => StubAnswer]>([
    ['a numeric Id (Review Focus 5)', 'vendor-create', record({ Id: 5102 })],
    ['a numeric Id, on an update', 'vendor-update', record({ Id: 5101 })],
    ['an Id that is no number', 'vendor-create', record({ Id: 'x' })],
    ['a SyncToken that is no number', 'vendor-create', record({ SyncToken: 'x' })],
    ['a SyncToken that is no string', 'vendor-update', record({ SyncToken: 3 })],
    ['no record', 'vendor-create', status(200)],
    ['another entity’s record', 'vendor-create', status(200, '{"Bill":{"Id":"5102","SyncToken":"0"}}')],
    ['not JSON', 'vendor-create', status(200, '<html>')],
    ['a 199 holding a whole record', 'vendor-create', (g, call) => ({ ...record({})(g, call), status: 199 })],
    ['a 302', 'vendor-create', status(302)],
    ['a 401, never retried', 'vendor-create', status(401)],
    ['a 429, never retried', 'vendor-create', status(429)],
    ['a 500', 'vendor-create', status(500)],
    ['a 500 holding a whole record', 'vendor-create', (g, call) => ({ ...record({})(g, call), status: 500 })],
    ['a Fault code off its form', 'vendor-create', () => fault('bad code!')],
    ['a Fault with no code, beside a whole record', 'vendor-create', (g, call) => ({ status: 200, body: JSON.stringify({ ...g.stored(call), Fault: {} }) })],
  ])('%s is no answer', async (_name, name, post) => {
    const { g, call } = sending(name);
    g.set({ post: (sent) => post(g, sent) });
    expect(textOf(await call())).toBe(textOf(fixtureOf('unknown')).replace(keyOf('vendor-create'), keyOf(name)));
    expect(g.outcomes()).toMatchObject([{ ...NOTHING, result: 'unknown' }]);
    expect(rig.posts()).toHaveLength(1);
    expect(files(g)).toEqual([true, true]);
  });

  it.each(['timeout', 'reset'] as const)('a %s is no answer', async (how) => {
    const { g, call } = sending('vendor-create');
    rig.fail = (sent) => (sent.method === 'POST' ? how : undefined);
    expect(await call()).toEqual(fixtureOf('unknown'));
    expect(g.outcomes()).toMatchObject([{ ...NOTHING, result: 'unknown' }]);
    expect(rig.posts()).toHaveLength(1);
  });

  it.each<[string, string, string, (g: GeneralWorld, call: StubCall) => StubAnswer]>([
    ['no record', 'vendor-create', 'write:unknown', status(500)],
    ['a SyncToken that is no number', 'vendor-create', 'write:unknown', record({ SyncToken: 'x' })],
    ['a Fault code off its form', 'vendor-create', 'write:unknown', () => fault('bad code!')],
    ['another Id', 'class-update', 'write:unknown', record({ Id: '5409' })],
    ['a stale version', 'account-update', 'write:stale', () => fault('5010')],
    ['closed books', 'vendor-update', 'write:closed', () => fault('6210')],
    ['another Fault', 'vendor-update', 'write:failed', () => fault('6000')],
  ])('an answer with %s gives its intuit_tid (T6-2)', async (_name, name, reason, post) => {
    const { g, call } = sending(name);
    g.set({ post: (sent) => ({ ...post(g, sent), headers: { intuit_tid: 'fake-tid-1' } }) });
    const headers = textOf(await call()).split('\n\n')[0].split('\n');
    expect(headers[0]).toBe(`reason: ${reason}`);
    expect(headers).toContain('intuit_tid: fake-tid-1');
  });

  it('a padded Id is the record’s own (AN1)', async () => {
    const { g, call } = sending('vendor-update');
    g.stores({ Id: '005101' });
    expect(await call()).toEqual(fixtureOf('vendor-update-sent'));
    expect(files(g)).toEqual([true, true]);
  });

  it.each<[string, unknown, string]>([
    ['could not be recorded', { ok: false, reason: 'failed', cause: 'lock' }, 'none'],
    ['is in the ledger alone', { ok: true, notion: false }, 'ledger'],
  ])('an outcome that %s: the result says so', async (_name, answer, recorded) => {
    const sent = sending('class-create', { outcome: [{ answer }] });
    const result = await sent.call();
    expect(lineOf(result)).toEqual({ ...lineOf(fixtureOf('sent-recorded-none')), recorded });
    await rig.stop();
    const failed = sending('class-create', { outcome: [{ answer }] });
    failed.g.set({ post: () => fault('6000') });
    expect(textOf(await failed.call())).toContain(`\nrecorded: ${recorded}\n`);
  });

  it('a throw after the send is write:unknown, recorded as that, and not sent again', async () => {
    const { g, call } = sending('vendor-create', {}, [{ ...contractEntity('Vendor'), compare: null as never }]);
    expect(await call()).toEqual(fixtureOf('unknown'));
    expect(g.outcomes()).toMatchObject([{ ...NOTHING, result: 'unknown' }]);
    expect(rig.posts()).toHaveLength(1);
  });
});

// Sanctuary Computer (quickbooks-mcp-435): a 5xx Fault doesn't say a create was not stored, and nothing on the books names it yet.
describe('a Fault in a 5xx answer (435 C3.4)', () => {
  it.each(
    ['bill-create', 'vendor-create'].flatMap((name): [string, number, string][] => [
      [name, 500, '6000'],
      [name, 503, '6000'],
      [name, 502, '6000'],
      [name, 599, '6000'],
      [name, 500, '5010'],
      [name, 500, '6200'],
    ]),
  )('%s answered %i with Fault %s is write:unknown, left pending, both files kept', async (name, status, code) => {
    const { g, call } = sending(name);
    g.set({ post: () => fault(code, 'fake-tid-g009', status) });
    const result = await call();
    expect(result.isError).toBe(true);
    expect(reasonOf(result)).toBe('reason: write:unknown');
    expect(textOf(result)).toContain(`receipt: ${keyOf(name)}`);
    expect(textOf(result)).toContain('intuit_tid: fake-tid-g009');
    expect(rig.posts()).toHaveLength(1);
    expect(g.outcomes()).toMatchObject([{ key: keyOf(name), ...NOTHING, result: 'unknown' }]);
    expect(files(g)).toEqual([true, true]);
  });

  it.each<[string, string, Rec]>([
    ['6000', 'write:failed', { result: 'failed', error: { code: '6000', intuit_tid: 'fake-tid-g009' } }],
    ['5010', 'write:stale', { result: 'stale' }],
  ])("an update's Fault %s still decides: %s", async (code, reason, outcome) => {
    const { g, call } = sending('purchase-update');
    g.set({ post: () => fault(code, 'fake-tid-g009', 500) });
    expect(reasonOf(await call())).toBe(`reason: ${reason}`);
    expect(g.outcomes()).toMatchObject([{ key: keyOf('purchase-update'), ...NOTHING, ...outcome }]);
    expect(rig.posts()).toHaveLength(1);
  });

  it("a create's Fault in a 499 still decides", async () => {
    const { g, call } = sending('bill-create');
    g.set({ post: () => fault('6000', undefined, 499) });
    expect(reasonOf(await call())).toBe('reason: write:failed');
    expect(g.outcomes()).toMatchObject([{ result: 'failed' }]);
  });
});

describe('a write that never left', () => {
  const ended = (g: GeneralWorld, result: Result, key: string): void => {
    expect(textOf(result)).toBe(`reason: fork-error\nreceipt: ${key}\n\nThe server failed before it could read QuickBooks.`);
    expect([g.cmds().at(-1), rig.posts(), files(g)]).toEqual(['intent', [], [true, true]]);
  };
  it('the guard refuses it: fork-error with its receipt, and no outcome', async () => {
    const { g, params } = sending('vendor-create');
    const { mode, runtime } = await g.start();
    const { registry, sw, kit } = mode;
    const tools = { registry: { ...registry, register: () => undefined } as typeof registry, sw, kit };
    ended(g, (await runGeneral('garden3d', params, { runtime, tools, inGeneral: mode.inGeneral, entities: g.entities })) as Result, keyOf('vendor-create'));
  });
  it('the registry refuses it', async () => {
    const { g, call } = sending('vendor-create');
    await g.start({ mono: () => NaN });
    ended(g, await call(), keyOf('vendor-create'));
  });
  it('the check of its body refuses it', async () => {
    const { g, call } = sending('vendor-update', {}, [{ ...contractEntity('Vendor'), updateForm: 'sparse' }]);
    ended(g, await call(), keyOf('vendor-update'));
  });
});

describe('postGeneral', () => {
  it('sends only what the check made', async () => {
    const { g, params } = sending('vendor-create');
    const { mode, runtime } = await g.start();
    const { registry, sw, kit } = mode;
    const asked: unknown[] = [];
    const register: typeof registry.register = (checked) => {
      for (const forged of [{ ...checked }, structuredClone(checked), undefined]) asked.push(postGeneral(forged as any).catch((e: Error) => e.message));
      return registry.register(checked);
    };
    await runGeneral('garden3d', params, { runtime, tools: { registry: { ...registry, register } as typeof registry, sw, kit }, inGeneral: mode.inGeneral, entities: g.entities });
    expect(await Promise.all(asked)).toEqual(Array(3).fill('write client: not a checked request'));
    expect(rig.posts()).toHaveLength(1);
  });
});

describe('the guard’s rule for it (A4.7)', () => {
  it.each(['vendor-create', 'item-update'])('%s is allowed as write-update, its body the one sent', async (name) => {
    const { g, params } = sending(name);
    const mode = writeMode({ wall: () => STAMP_NOW }, testFamilies(...g.entities.values()));
    const seen: { method?: string; data?: unknown; decision: unknown }[] = [];
    const extraRules: typeof mode.extraRules = {
      decide: (request, context) => {
        const { method, data } = request;
        const decision = mode.extraRules.decide(request, context);
        seen.push({ method: String(method).toUpperCase(), data, decision });
        return decision;
      },
    };
    const { client } = await rig.start({ env: g.env, mode: { ...mode, extraRules } });
    expect(await client.callTool({ name: 'qbo_write', arguments: { company: 'garden3d', params } })).toEqual(fixtureOf(`${name}-sent`));
    const [post] = rig.posts();
    expect(seen.filter(({ method }) => method === 'POST')).toEqual([{ method: 'POST', data: post.body, decision: expect.objectContaining({ allow: true, rule: 'write-update' }) }]);
  });
});

describe('both switches off (A2.3)', () => {
  const DIFF = { PrivateNote: 'x' };
  const categorize = { id: '1001', reason: 'r', lines: [{ line_id: '1', account_id: '77' }] } as any;
  it('a sent-diff stops the next general write and the next categorize call', async () => {
    const { g, call } = sending('purchase-update');
    g.stores(DIFF);
    expect(await call()).toEqual(fixtureOf('sent-diff'));
    expect(files(g)).toEqual([false, false]);
    expect(await call()).toEqual(fixtureOf('purchase-create-disabled'));
    expect(reasonOf(await g.call(categorize, 'qbo_categorize_purchase'))).toBe('reason: write:disabled');
    expect(rig.posts()).toHaveLength(1);
  });

  it('one file gone already is off all the same', async () => {
    const { g, call } = sending('purchase-update');
    g.set({ post: (sent) => (rmSync(g.generalPath), { status: 200, body: JSON.stringify(g.stored(sent, DIFF)) }) });
    expect(await call()).toEqual(fixtureOf('sent-diff'));
    expect(files(g)).toEqual([false, false]);
  });

  it.each(['write-enabled', 'general-write-enabled'])('%s that will not go: not off, and the result tells a person', async (name) => {
    const { g, call } = sending('purchase-update');
    g.stores(DIFF);
    await g.start(stuck(name));
    const result = await call();
    expect(lineOf(result)).toMatchObject({ result: 'sent-diff', writes_off: false });
    expect(result.content.slice(1)).toEqual([{ type: 'text', text: `WARNING: ${STUCK}` }]);
  });

  it('the same after another Id: the error ends with it, and says only this server has stopped', async () => {
    const { g, call } = sending('class-update');
    g.stores({ Id: '5409' });
    await g.start(stuck('write-enabled', 'general-write-enabled'));
    // quickbooks-mcp-391: not "writes are switched off": the files are there, and only this server's latch holds.
    const [head] = textOf(fixtureOf('unknown-id-mismatch')).split('\n\n');
    expect(textOf(await call())).toBe(`${head}\n\nQuickBooks answered with another record's Id; this server has stopped the writes whose switch file it couldn't delete until it restarts; it will be settled by a later call. ${STUCK}`);
    expect(await call()).toEqual(fixtureOf('purchase-create-disabled'));
  });

  it.each(['write-enabled', 'general-write-enabled'])('the same after another Id with only %s stuck', async (name) => {
    const { g, call } = sending('class-update');
    g.stores({ Id: '5409' });
    await g.start(stuck(name));
    const text = textOf(await call());
    expect(text).toContain("; this server has stopped the writes whose switch file it couldn't delete until it restarts; ");
    expect(text).not.toContain('switched off');
  });
});

describe('diff names the receipt command would not take (AN3)', () => {
  it('are cut, in the outcome and the result alike', async () => {
    const { g, call } = sending('purchase-update');
    g.stores({ [`PrivateNote.${'x'.repeat(60)}`]: 1, 'a[b': 1, DocNumber: '7' });
    const diff = ['DocNumber', 'PrivateNote', 'diff:cut', 'field'];
    expect(lineOf(await call())).toMatchObject({ result: 'sent-diff', diff, recorded: 'notion' });
    expect(g.outcomes()).toMatchObject([{ diff }]);
  });
});

describe('a 401 after the send (d-20261214-140203706)', () => {
  it('the token is left: the next call’s first read is refused, gets a new one once and goes on; the first write is not sent again', async () => {
    const NEW = ['qbo', 'fake', 'access', 'token', 'renewed'].join('-');
    rig.tokens.push(NEW);
    const renewed = { enterprise: 'garden3d', realm_id: REALMS.garden3d, access_token: NEW, expires_at: '2026-11-18T12:00:00Z', company_name: 'garden3d, LLC' };
    rig.stacks = stacksFake({ sequence: ['200-garden3d.json', { status: 200, body: renewed }] });
    const next = generalCall('class-create').params;
    const { request } = generalVector('intent-create-ok.json');
    const { cmd: _cmd, ...asked } = request;
    const first = { intent: { v: '1.4', kind: 'intent', ...asked, key: keyOf('vendor-create'), n: 1, at: new Date(STAMP_NOW).toISOString() }, result: 'unknown', id_after: null, sync_token_after: null, settled_by: null };
    const OK = { answer: { ok: true, notion: true } };
    const { g, call } = sending('vendor-create', { pending: ['pending-empty.json', { answer: { ok: true, intents: [first] } }], intent: [intentOk(generalCall('vendor-create').params), intentOk(next)], outcome: [OK, OK] });
    // QuickBooks stops taking the first token as the write arrives.
    const bearer = ({ headers }: StubCall): string => String(Object.entries(headers ?? {}).find(([name]) => name.toLowerCase() === 'authorization')?.[1]);
    const books = rig.answer;
    let ended = false;
    rig.answer = (sent) => {
      ended ||= sent.method === 'POST';
      return ended && bearer(sent) !== `Bearer ${NEW}` ? { status: 401, body: '' } : books(sent);
    };

    expect(await call()).toEqual(fixtureOf('unknown'));
    const before = rig.net.calls.length;
    expect(rig.net.calls.at(-1)!.method).toBe('POST');
    expect(await g.call(next)).toEqual(fixtureOf('class-create-sent'));
    const after = rig.net.calls.slice(before).map((sent) => [sent.hostname === QBO_HOST ? `${sent.method} ${qboPath(sent)}` : 'stacks', bearer(sent) === `Bearer ${NEW}`]);
    expect(after).toEqual([['GET preferences', false], ['stacks', false], ['GET preferences', true], ['POST class', true]]);
    expect(rig.posts().map(qboPath)).toEqual(['vendor', 'class']);
    expect(g.outcomes()).toMatchObject([{ key: keyOf('vendor-create'), result: 'unknown' }, { result: 'sent' }]);
  });
});

describe('what stands around a send', () => {
  const old = generalVector('pending-ok.json').answer.intents[0];
  const at = new Date(STAMP_NOW - 11 * 60_000).toISOString();

  it('five pending creates hold nothing up: the call sends its own write, once (Review Focus 2)', async () => {
    const { intent } = old;
    const after = { Name: 'A' };
    const digests = { Name: createHash('sha256').update('"A"').digest('hex') };
    const creates = [1, 2, 3, 4, 5].map((n) => ({ ...old, intent: { ...intent, entity: 'Class', op: 'create', id: null, sync_token: null, n, key: `quickbooks-write:garden3d:g:class:new:0:${n}`, fields: ['Name'], before: {}, after, digests, at } }));
    const { g, call } = sending('vendor-create', { pending: [{ answer: { ok: true, intents: creates } }] });
    expect(await call()).toEqual(fixtureOf('vendor-create-sent'));
    expect([g.cmds(), rig.posts().length]).toEqual([['pending', 'intent', 'outcome'], 1]);
  });

  it('a switch deleted once the intent is taken stops the next write, not this one (Review Focus 4)', async () => {
    const { g, params } = sending('vendor-create');
    const { mode, runtime } = await g.start();
    const { registry, sw, kit } = mode;
    const register: typeof registry.register = (checked) => (rmSync(g.generalPath), registry.register(checked));
    const result = await runGeneral('garden3d', params, { runtime, tools: { registry: { ...registry, register } as typeof registry, sw, kit }, inGeneral: mode.inGeneral, entities: g.entities });
    expect(result).toEqual(fixtureOf('vendor-create-sent'));
    expect(await g.call(params)).toEqual(fixtureOf('vendor-create-disabled'));
    expect(rig.posts()).toHaveLength(1);
  });

  it('a settle decides by the read, though its record carries the attempt’s requestid (A3.2)', async () => {
    const { g, call } = sending('vendor-create', { pending: [{ answer: { ok: true, intents: [{ ...old, intent: { ...old.intent, at } }] } }], outcome: [{ answer: { ok: true, notion: true } }, { answer: { ok: true, notion: true } }] });
    g.edit('Purchase', { requestid: requestidOf(old.intent.key) });
    await call();
    expect(g.outcomes()).toMatchObject([{ key: old.intent.key, result: 'failed' }, { result: 'sent' }]);
  });
});
