// Sanctuary Computer (quickbooks-mcp-443): the write check's general part, contract 1.4 §29 (docs/contracts/quickbooks.md in Stacksbot): the
// dry run on the newest Vendor, and the settling of the general writes that had no answer, each through the started server.
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { stat } from 'fs/promises';
import { join } from 'path';
import { fakePath, REALMS } from '../helpers/server.js';
import { contractEntity, generalCall, qboPath, STAMP_NOW, testFamilies, world, writeRig, type World } from './write-rig.js';
import type { GeneralScript, GeneralStep } from './general/receipt-rig.js';
import { requestidOf } from '../../src/write/general/send.js';
import type { Rec } from '../../src/write/general/rules/index.js';
import { writeCheckTool, type CheckTools } from '../../src/write/write-check.js';
import type { WriteKit } from '../../src/write/kit.js';
import { writeMode } from '../../src/write/mode.js';
import { fixture, type Json } from './derive.js';
import { madeBooks, madeRecord, unanswered } from './general/settle/settle-rig.js';
import { attemptOf, found } from './general/settle/undo-rig.js';
import { buildBody } from '../../src/write/rules.js';
import { vector } from './receipt-fake.js';

jest.setTimeout(30000);
const rig = writeRig();
/** Nothing is ever sent by the check. */
afterEach(() => expect(rig.posts()).toEqual([]));

const general = (name: string): Json => JSON.parse(readFileSync(fakePath(`general/tool-results/qbo_write_check/${name}.json`), 'utf8'));
const DAY = 24 * 60;
const VENDOR: Rec = { Id: '5101', SyncToken: '2', DisplayName: 'Fixture Vendor', Active: true, Balance: 0, domain: 'QBO', sparse: false };
const VENDOR_Q = 'select * from Vendor orderby MetaData.CreateTime desc maxresults 1';
const pending = (...intents: unknown[]): GeneralStep => ({ answer: { ok: true, intents } });
const OK = { answer: { ok: true, notion: true } };
const NOT_OK = { answer: { ok: false, reason: 'failed', cause: 'lock' } };

/** A world the whole check passes in: the newest expense 1001, the newest Vendor, and `script` for the general requests. */
function checking(script: GeneralScript = {}, more: { kit?: Partial<WriteKit>; vendors?: unknown; queries?: (statement: string) => any; tools?: Partial<CheckTools> } = {}) {
  const w: World = world(rig, {}, { general: { pending: ['pending-empty.json'], ...script } });
  const generalPath = join(w.dir, 'general-write-enabled');
  writeFileSync(generalPath, '');
  w.env.QBO_GENERAL_WRITE_SWITCH = generalPath;
  const statements: string[] = [];
  w.onQuery = (statement) => {
    statements.push(statement);
    if (statement.startsWith('select * from Purchase orderby TxnDate')) return fixture('query/purchase-newest-20.json');
    if (statement === VENDOR_Q) return (more.vendors ?? { QueryResponse: { Vendor: [VENDOR] } }) as Json;
    return more.queries?.(statement) ?? { QueryResponse: {} };
  };
  const kit = { wall: () => STAMP_NOW, ...more.kit };
  const families = testFamilies(contractEntity('Vendor'), contractEntity('Purchase'));
  const mode = writeMode(kit, families);
  const entities = new Map([...families.list.entities, ...families.money.entities].map((def) => [def.entity, def]));
  const scoped: string[] = [];
  const inGeneral: CheckTools['inGeneral'] = async (fn) => {
    const from = statements.length;
    const answer = await mode.inGeneral(fn);
    scoped.push(...statements.slice(from));
    return answer;
  };
  const own = writeCheckTool({ sw: mode.sw, kit: mode.kit, guard: () => undefined, inGeneral, entities, ...more.tools });
  const tools = more.tools === undefined ? mode.tools : mode.tools.map((tool) => (tool.name === own.name ? own : tool));
  return {
    w,
    statements,
    /** The queries asked under the general rules, when `tools` is given. */
    scoped,
    files: (): boolean[] => [w.switchPath, generalPath].map((path) => existsSync(path)),
    cmds: (): string[] => (w.general.requests() as Json[]).map(({ cmd, family }) => (family === 'general' ? `general ${cmd}` : cmd)),
    outcomes: (): Json[] => (w.general.requests() as Json[]).filter(({ cmd }) => cmd === 'outcome'),
    run: async (params: Json = {}): Promise<any> => (await rig.start({ env: w.env, mode, tools })).client.callTool({ name: 'qbo_write_check', arguments: { company: 'garden3d', params } }),
  };
}

describe('the dry run', () => {
  it('one Vendor read after the expense’s, and nothing else: ok', async () => {
    const c = checking();
    expect(await c.run()).toEqual(general('general-ok'));
    expect(c.statements.slice(-1)).toEqual([VENDOR_Q]);
    expect(rig.qbo().filter((path) => path === 'GET query')).toHaveLength(2);
    expect(c.cmds()).toEqual(['pending', 'general pending', 'ping']);
  });
  it('a Vendor with a masked tax identifier passes: nothing is sent (GJ7)', async () => {
    expect(await checking({}, { vendors: { QueryResponse: { Vendor: [{ ...VENDOR, TaxIdentifier: 'XXXXX6789' }] } } }).run()).toEqual(general('general-ok'));
  });
  it('a company with no Vendor skips it (GE10)', async () => {
    const c = checking({}, { vendors: { QueryResponse: {} } });
    expect(await c.run()).toEqual(general('general-ok'));
    expect(c.statements).toContain(VENDOR_Q);
  });
  it('with settle false it runs, and nothing is settled', async () => {
    const c = checking();
    expect(await c.run({ settle: false })).toEqual(general('general-dry-run-ok'));
    expect(c.statements).toContain(VENDOR_Q);
    expect(c.cmds()).toEqual(['ping']);
  });
  it('the guard is asked about the whole Vendor, unchanged, at its next attempt’s requestid', async () => {
    const asked: Json[] = [];
    const context = {} as never;
    const generalDry: CheckTools['generalDry'] = (request, given, { company }) => {
      asked.push({ request, own: given === context, company: company() });
      return { answer: 'allowed-with-capability', rule: 'write-update', form: 'update', text: '', url: '' };
    };
    expect(await checking({}, { tools: { generalDry, guard: () => context } }).run()).toMatchObject({ isError: true });
    const requestid = requestidOf('quickbooks-write:garden3d:g:vendor:5101:2:1');
    expect(asked).toEqual([
      {
        request: {
          method: 'POST',
          url: `https://quickbooks.api.intuit.com/v3/company/${REALMS.garden3d}/vendor?operation=update&minorversion=75&requestid=${requestid}`,
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          data: JSON.stringify(VENDOR),
        },
        own: true,
        company: 'garden3d',
      },
    ]);
  });
  it('the Vendor is read under the general rules, the expense isn’t', async () => {
    const c = checking({}, { tools: { generalDry: () => ({ answer: 'allowed-with-capability', rule: 'write-update', form: 'update', text: '', url: '' }) } });
    await c.run();
    expect(c.statements).toHaveLength(2);
    expect(c.scoped).toEqual([VENDOR_Q]);
  });
  it('a body that isn’t the Vendor (it has no SyncToken to send): write:diff', async () => {
    const { SyncToken: _token, ...bare } = VENDOR;
    expect(await checking({}, { vendors: { QueryResponse: { Vendor: [bare] } } }).run()).toEqual(general('general-diff'));
  });
  it('a body the guard refuses (an Id that isn’t text): write:diff', async () => {
    const result = await checking({}, { vendors: { QueryResponse: { Vendor: [{ ...VENDOR, Id: 5101 }] } } }).run();
    expect(result).toEqual({ isError: true, content: [{ type: 'text', text: "reason: write:diff\n\nThe guard's dry decision refused the general dry run's built body." }] });
  });
  it.each<[string, unknown, string]>([
    ['fails', { answer: { status: 500, body: '{}' } }, 'reason: http-500'],
    ['isn’t a list', { QueryResponse: { Vendor: {} } }, 'reason: fork-error'],
  ])('a Vendor read that %s answers its own reason, and nothing more is asked', async (_name, vendors, reason) => {
    const c = checking({}, { vendors });
    expect((await c.run()).content[0].text.split('\n')[0]).toBe(reason);
    expect(c.cmds()).toEqual(['pending']);
  });
});

describe('the settling', () => {
  const lost = (minutes: number, over: Rec = {}) => attemptOf({ minutes, result: null, ...over });
  /** Purchase 6101 as the update left it, or not. */
  const holds = (w: World, over: Json = {}): void => void (w.books['purchase/6101'] = { Purchase: { Id: '6101', SyncToken: '6', EntityRef: { value: '5101', type: 'Vendor' }, ...over } });

  it('an update and a create settle by reads, sent nowhere and named nowhere', async () => {
    const create = unanswered('vendor-create');
    const { entity: _entity, ...body } = generalCall('vendor-create').params.record;
    const books = madeBooks({ Vendor: [madeRecord(body, '5102', create.intent.at)] });
    const c = checking({ pending: [pending(lost(30), create)], outcome: [OK, OK], lookup: [found(create as never)] }, { queries: books.onQuery });
    holds(c.w);
    expect(await c.run()).toEqual(general('general-ok'));
    expect(c.outcomes()).toMatchObject([{ key: lost(30).intent.key, result: 'sent' }, { key: create.intent.key, result: 'sent', id_after: '5102', settled_by: 'read' }]);
    expect(c.files()).toEqual([true, true]);
  });
  it('an update QuickBooks gave a name it didn’t send settles sent by the mode’s own compare, and writes stay on (final FB1)', async () => {
    const card = lost(30, { after: { AccountRef: { value: '36' } } });
    const c = checking({ pending: [pending(card)], outcome: [OK] });
    holds(c.w, { AccountRef: { value: '36', name: 'Card' } });
    expect(await c.run()).toEqual(general('general-ok'));
    expect(c.outcomes()).toMatchObject([{ key: card.intent.key, result: 'sent' }]);
    expect(c.files()).toEqual([true, true]);
  });
  it('one under 10 minutes old waits', async () => {
    const c = checking({ pending: [pending(lost(9))] });
    expect(await c.run()).toEqual(general('general-ok'));
    expect(c.cmds()).toEqual(['pending', 'general pending', 'ping']);
  });
  it('five are tried in one run', async () => {
    const five = [1, 2, 3, 4, 5].map((n) => lost(60 - n, { n }));
    const c = checking({ pending: [pending(...five)], outcome: five.map(() => OK) });
    holds(c.w);
    expect(await c.run()).toEqual(general('general-ok'));
    expect(c.outcomes().map(({ key }) => key)).toEqual(five.map(({ intent }) => intent.key));
  });
  it('a sent-diff turns both switches off, and the check says writes are off', async () => {
    const c = checking({ pending: [pending(lost(30))], outcome: [OK] });
    holds(c.w, { EntityRef: { value: '5102', type: 'Vendor' } });
    expect((await c.run()).content[0].text.split('\n')[0]).toBe('reason: write:disabled');
    expect(c.outcomes()).toMatchObject([{ result: 'sent-diff' }]);
    expect(c.files()).toEqual([false, false]);
  });

  it('a sent-diff whose switch files can’t be deleted: writes are off in this server, the outcome recorded, the files still there', async () => {
    const stderr = jest.spyOn(process.stderr, 'write').mockReturnValue(true);
    const unlink = async (): Promise<never> => Promise.reject(Object.assign(new Error('no'), { code: 'EACCES' }));
    const c = checking({ pending: [pending(lost(30))], outcome: [OK] }, { kit: { fs: { stat, unlink } } });
    holds(c.w, { EntityRef: { value: '5102', type: 'Vendor' } });
    const result = await c.run();
    stderr.mockRestore();
    expect(result.content[0].text.split('\n')[0]).toBe('reason: write:disabled');
    expect(c.outcomes()).toMatchObject([{ result: 'sent-diff' }]);
    expect(c.files()).toEqual([true, true]);
  });
  it('a dry run that differs is told before an attempt a day unknown', async () => {
    const { SyncToken: _token, ...bare } = VENDOR;
    const attempt = lost(DAY);
    const c = checking({ pending: [pending(attempt)], outcome: [OK], lookup: [found({ ...attempt, result: 'unknown' })] }, { vendors: { QueryResponse: { Vendor: [bare] } } });
    c.w.books['purchase/6101'] = { answer: { status: 500, body: '{}' } };
    expect(await c.run()).toEqual(general('general-diff'));
    expect(c.cmds()).toContain('general lookup');
  });

  it.each<[string, number, unknown, Json]>([
    ['a day old and still unknown', DAY, 'unknown', general('general-unknown')],
    ['a day old with no outcome', DAY, null, general('general-unknown')],
    ['a minute short of a day', DAY - 1, 'unknown', general('general-ok')],
  ])('one it can’t read, %s', async (_name, minutes, result, answer) => {
    const attempt = lost(minutes);
    const c = checking({ pending: [pending(attempt)], outcome: [OK], lookup: [found({ ...attempt, result })] });
    c.w.books['purchase/6101'] = { answer: { status: 500, body: '{}' } };
    expect(await c.run()).toEqual(answer);
    expect(c.outcomes()).toMatchObject([{ result: 'unknown' }]);
  });
  it('one a day old that settles is no unknown (GI3: unsettled isn’t either)', async () => {
    const attempt = lost(DAY);
    const c = checking({ pending: [pending(attempt)], outcome: [OK], lookup: [found({ ...attempt, result: 'unsettled' })] });
    c.w.books['purchase/6101'] = { answer: { status: 400, body: JSON.stringify(fixture('faults/get-deleted.json')) } };
    expect(await c.run()).toEqual(general('general-ok'));
    expect(c.outcomes()).toMatchObject([{ result: 'unsettled', note: 'deleted' }]);
  });

  it.each<[string, GeneralScript]>([
    ['pending', { pending: [NOT_OK] }],
    ['a pending line nested past 100 levels', { pending: [pending(lost(30, { after: { EntityRef: Array.from({ length: 101 }).reduce((held) => ({ held }), {}) } }))] }],
    ['a lookup', { pending: [pending(lost(DAY))], outcome: [OK], lookup: [NOT_OK] }],
  ])('%s not ok: write:receipt-failed', async (_name, script) => {
    const c = checking(script);
    holds(c.w);
    expect(await c.run()).toEqual(general('general-receipt-failed'));
  });

  it('at the query bound every create left waits for the next run, an update behind them settles, and none is called unknown (DD2)', async () => {
    const creates = [1, 2, 3].map((n) => unanswered('vendor-create', { minutes: DAY + 60 - n, n }));
    const update = lost(30);
    // Every page full, so the first create's query runs to the guard's 20.
    const page = { QueryResponse: { Vendor: Array.from({ length: 1000 }, () => ({ DisplayName: 'x' })) } };
    const c = checking({ pending: [pending(...creates, update)], outcome: [OK] }, { queries: () => page });
    holds(c.w);
    expect(await c.run()).toEqual(general('general-ok'));
    expect(c.statements).toHaveLength(20);
    expect(c.outcomes()).toMatchObject([{ key: update.intent.key, result: 'sent' }]);
  });
  it('at the query bound a reversal waits as a create does, and the update behind it settles (final FB2)', async () => {
    const reversal = unanswered('journalentry-create', { op: 'reverse', undo_of: 'quickbooks-write:garden3d:g:purchase:new:0:1', minutes: DAY + 60 });
    const update = lost(30);
    // Every page full, so the reversal's query runs to the guard's 20.
    const page = { QueryResponse: { JournalEntry: Array.from({ length: 1000 }, () => ({ PrivateNote: 'x' })) } };
    const c = checking({ pending: [pending(reversal, update)], outcome: [OK] }, { queries: () => page });
    holds(c.w);
    expect(await c.run()).toEqual(general('general-ok'));
    expect(c.statements).toHaveLength(20);
    expect(c.outcomes()).toMatchObject([{ key: update.intent.key, result: 'sent' }]);
  });
  it('a day-old attempt whose lookup is not ok: write:receipt-failed, and the attempt after it is still tried (final FB3)', async () => {
    const first = lost(DAY, { n: 1 });
    const second = lost(DAY, { n: 2 });
    const c = checking({ pending: [pending(first, second)], outcome: [OK, OK], lookup: [NOT_OK, found({ ...second, result: 'sent' })] });
    holds(c.w);
    expect(await c.run()).toEqual(general('general-receipt-failed'));
    expect(c.outcomes().map(({ key }) => key)).toEqual([first.intent.key, second.intent.key]);
  });
  it('anything else thrown is fork-error', async () => {
    const c = checking({ pending: [pending(lost(30))] }, { tools: { entities: { get: () => { throw new Error('a bug'); } } as never } });
    holds(c.w);
    expect((await c.run()).content[0].text.split('\n')[0]).toBe('reason: fork-error');
  });
});

describe('of two failures the lower row answers', () => {
  const { SyncToken: _token, ...bare } = VENDOR;
  const DIFFERS = { vendors: { QueryResponse: { Vendor: [bare] } } };
  const REFUSED = { vendors: { QueryResponse: { Vendor: [{ ...VENDOR, Id: 5101 }] } } };
  const NO_DRY = { kit: { dry: (() => ({ answer: 'refuse', rule: 'write-update' })) as any } };
  const old = attemptOf({ minutes: DAY, result: null });
  const UNKNOWN: GeneralScript = { pending: [pending(old)], outcome: [OK], lookup: [found({ ...old, result: 'unknown' })] };
  const stale = (w: World): void => copyFileSync(fakePath('sweep-stamp/stale.json'), w.stampPath);
  const off = (w: World): void => rmSync(w.switchPath);
  const noClass = (w: World): void => void delete w.books['class/12'];
  /** Categorize's own diff (9): a built body that isn't the expense. */
  const CATEGORIZE_DIFF = { kit: { buildBody: ((t: any, c: any) => ({ ...buildBody(t, c), TotalAmt: 1 })) as any } };
  /** Categorize's own unknown (11): its one attempt, 60 minutes old and unknown, whose refetch answers 500; the subject's own fetch then passes. */
  const categorizeUnknown: GeneralScript = { 'categorize pending': [{ answer: { ok: true, intents: vector('pending-unknown.json').answer.intents } }] };
  const refetchFails = (): void => {
    // world() sets the rig's answer afresh for each test: only this one's first read of 1001 fails.
    const base = rig.answer;
    let first = true;
    rig.answer = (call) => {
      if (!(first && call.method === 'GET' && qboPath(call) === 'purchase/1001')) return base(call);
      first = false;
      return { status: 500, body: '{}' };
    };
  };
  it.each<[string, GeneralScript, Parameters<typeof checking>[1], (w: World) => void, string]>([
    ['a general pending not ok (2), a stale stamp (3)', { pending: [NOT_OK] }, {}, stale, 'The receipt command answered not ok while settling general writes.'],
    ['a general pending not ok (2), then ping (2)', { pending: [NOT_OK], 'categorize ping': [NOT_OK] }, {}, () => {}, 'The receipt command answered not ok while settling general writes.'],
    ['categorize’s pending not ok (2), then the general one (2)', { 'categorize pending': [NOT_OK], pending: [NOT_OK] }, {}, () => {}, "The receipt command's pending failed."],
    ['categorize’s class (8), a Vendor that differs (9)', {}, DIFFERS, noClass, 'reason: write:class'],
    ['categorize’s class (8), a Vendor the guard refuses (9)', {}, REFUSED, noClass, 'reason: write:class'],
    ['categorize’s diff (9), then a Vendor that differs (9)', {}, { ...DIFFERS, ...CATEGORIZE_DIFF }, () => {}, 'The built request differs from the expense.'],
    ['categorize’s diff (9), then a Vendor the guard refuses (9)', {}, { ...REFUSED, ...CATEGORIZE_DIFF }, () => {}, 'The built request differs from the expense.'],
    ['categorize’s unknown (11), then a day-old general one (11)', { ...UNKNOWN, ...categorizeUnknown }, {}, refetchFails, "A change's result is still unknown after its refetch failed."],
    ['a stale stamp (3), a Vendor that differs (9)', {}, DIFFERS, stale, 'reason: write:sweep'],
    ['a Vendor that differs (9), categorize’s dry decision (10)', {}, { ...DIFFERS, ...NO_DRY }, () => {}, "The general dry run's built body differs from the fetched Vendor."],
    ['a Vendor the guard refuses (9), categorize’s dry decision (10)', {}, { ...REFUSED, ...NO_DRY }, () => {}, "The guard's dry decision refused the general dry run's built body."],
    ['categorize’s dry decision (10), a day-old unknown (11)', UNKNOWN, NO_DRY, () => {}, 'reason: fork-error'],
    ['a day-old unknown (11), the switch off (12)', UNKNOWN, {}, off, "A general write's result is still unknown 24 hours on."],
  ])('%s', async (_name, script, more, breakIt, said) => {
    const c = checking(script, more);
    c.w.books['purchase/6101'] = { answer: { status: 500, body: '{}' } };
    breakIt(c.w);
    expect((await c.run()).content[0].text.split('\n')).toContain(said);
  });
});

it('a failed categorize part is told before the general one of a later row', async () => {
  const c = checking({ 'categorize ping': [NOT_OK] }, { vendors: { QueryResponse: { Vendor: [{ ...VENDOR, Id: 5101 }] } } });
  expect((await c.run()).content[0].text).toBe("reason: write:receipt-failed\n\nThe receipt command's ping failed.");
});
