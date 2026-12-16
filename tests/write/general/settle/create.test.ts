// Sanctuary Computer (quickbooks-mcp-444): settling a create or a reversal that had no answer, contract 1.4 §26 General create settling
// (docs/contracts/quickbooks.md in Stacksbot; spec "Settling a create or a reversal", A1.1 to A1.3, A1.5, A1.6, A1.9). A read finds the
// record by its creation time and what the body carried; nothing is sent again.
import { describe, expect, it, jest } from '@jest/globals';
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { fakePath } from '../../../helpers/server.js';
import type { GeneralAttempt } from '../../../../src/write/general-receipt.js';
import { whereOf, windowOf } from '../../../../src/write/general/settle/create.js';
import type { Rec } from '../../../../src/write/general/rules/index.js';
import { contractEntity, generalCall, generalWorld, intentOk, qboPath, STAMP_NOW, writeRig } from '../../write-rig.js';
import { generalVector } from '../receipt-rig.js';
import { madeBooks, madeRecord, MINUTE, OK, readOutcome, settling, unanswered } from './settle-rig.js';

jest.setTimeout(30000);
const rig = writeRig();

const fixtureOf = (name: string) => JSON.parse(readFileSync(fakePath(`general/tool-results/qbo_write/${name}.json`), 'utf8'));
const bodyOf = (name: string): Record<string, any> => {
  const { entity: _entity, ...body } = generalCall(name).params.record as Rec;
  return body;
};
const NOT_HELD = { answer: { ok: true, created: false, settled_by: null } };
const HELD = { answer: { ok: true, created: true, settled_by: null } };
const NOT_OK = { raw: 'not json', exit: 1 };
const lookupOf = (attempt: GeneralAttempt, over: Rec = {}) => ({ answer: { ok: true, ...attempt, ...over } });
/** A time `minutes` after the rig's clock, as QuickBooks writes one, in Pacific time. */
const pacific = (minutes: number): string => new Date(STAMP_NOW + minutes * MINUTE - 8 * 60 * MINUTE).toISOString().replace('.000Z', '-08:00');

describe('a later call settles a create whose answer was lost (A1.1, A1.2)', () => {
  type Later = { records?: Record<string, Rec[]>; created?: unknown[]; lookup?: unknown; body?: Rec; failPage?: boolean };
  /** The create is sent at the rig's clock and its answer dropped; a call 16 minutes on settles it before its own write. */
  async function later(name: string, { records = {}, created = [], lookup, body, failPage = false }: Later = {}) {
    const given = generalCall(name).params;
    const create = body === undefined ? given : { ...given, record: { entity: given.record.entity, ...body } };
    const next = generalCall('class-create').params;
    const line = unanswered(given.record.entity, { at: new Date(STAMP_NOW).toISOString(), body: body ?? bodyOf(name) });
    const g = generalWorld(rig, {
      pending: ['pending-empty.json', { answer: { ok: true, intents: [line] } }],
      intent: [intentOk(create), intentOk(next)],
      created: created as any,
      lookup: [(lookup ?? lookupOf(line)) as any],
      outcome: [OK, OK, OK],
    });
    g.stores();
    const books = madeBooks(records);
    g.set({ onQuery: (failPage ? (statement: string) => (statement.includes('MetaData.CreateTime') ? { answer: { status: 500, body: '{}' } } : books.onQuery(statement)) : books.onQuery) as any });
    let now = STAMP_NOW;
    await g.start({ wall: () => now });

    rig.fail = (call) => (call.method === 'POST' ? 'timeout' : undefined);
    expect(JSON.stringify(await g.call(create))).toBe(JSON.stringify(fixtureOf('unknown')).replace('g:vendor:new', `g:${given.record.entity.toLowerCase()}:new`));
    // The line the ledger lists is the one the call asked for.
    expect(g.intents()[0]).toMatchObject({ fields: line.intent.fields, after: line.intent.after, digests: line.intent.digests });

    rig.fail = () => undefined;
    now += 16 * MINUTE;
    writeFileSync(g.stampPath, JSON.stringify({ ...JSON.parse(readFileSync(g.stampPath, 'utf8')), at: new Date(now).toISOString() }));
    const answer = await g.call(next);
    const settled = g.outcomes().filter(({ key }) => key === line.intent.key).slice(1);
    const posts = rig.posts().map(qboPath).filter((path) => path === given.record.entity.toLowerCase());
    return { g, line, answer, books, settled, posts };
  }
  const customer = (over: Rec = {}) => madeRecord(bodyOf('customer-create'), '5202', pacific(1), over);

  it('one equal record: sent, as the vector records it, by a read', async () => {
    const { settled, posts, answer } = await later('customer-create', { records: { Customer: [customer()] }, created: [NOT_HELD] });
    expect(settled).toEqual([generalVector('outcome-read-settled.json').request]);
    expect(posts).toHaveLength(1);
    expect(answer).toEqual(fixtureOf('class-create-sent'));
  });

  it('one differing record: sent-diff, with its Id and version, and both switch files go', async () => {
    const { g, line, settled, posts } = await later('customer-create', { records: { Customer: [customer({ CompanyName: 'Other Co' })] }, created: [NOT_HELD] });
    expect(settled).toEqual([readOutcome(line, { result: 'sent-diff', id_after: '5202', sync_token_after: '0', diff: ['CompanyName'] })]);
    expect(posts).toHaveLength(1);
    expect([g.switchPath, g.generalPath].map((path) => existsSync(path))).toEqual([false, false]);
  });

  it.each<[string, Later, string]>([
    ['no record', {}, 'failed'],
    ['the one record another attempt holds', { records: { Customer: [customer()] }, created: [HELD] }, 'failed'],
    ['two matching records', { records: { Customer: [customer(), customer({ Id: '5203' })] }, created: [NOT_HELD, NOT_HELD] }, 'unsettled'],
  ])('%s', async (_name, given, result) => {
    const { line, settled, posts } = await later('customer-create', given);
    expect(settled).toEqual([readOutcome(line, { result })]);
    expect(posts).toHaveLength(1);
  });

  it('a body too bare to tell its record: unsettled, and nothing queried', async () => {
    const { TxnDate: _date, ...body } = bodyOf('purchase-create');
    const { line, settled, posts, books } = await later('purchase-create', { body });
    expect(settled).toEqual([readOutcome(line, { result: 'unsettled' })]);
    expect([posts, books.statements]).toEqual([['purchase'], []]);
  });

  it('a failed page records nothing, and the call answers its own write', async () => {
    const { settled, answer, g } = await later('customer-create', { failPage: true });
    expect(settled).toEqual([]);
    expect(answer).toEqual(fixtureOf('class-create-sent'));
    expect(g.cmds()).not.toContain('created');
  });
});

describe('the query (A1.9)', () => {
  const AT = '2026-12-11T14:40:20.500Z';
  it('the window: five minutes before, fifteen after, each widened to the minute', () => {
    expect(windowOf(AT)).toEqual({ from: '2026-12-11T14:35:00Z', to: '2026-12-11T14:56:00Z', closes: Date.parse('2026-12-11T14:56:00Z') });
    expect(windowOf('2026-12-11T14:40:00.000Z')).toEqual({ from: '2026-12-11T14:35:00Z', to: '2026-12-11T14:55:00Z', closes: Date.parse('2026-12-11T14:55:00Z') });
    expect(windowOf('2026-12-31T23:50:00.001Z')).toEqual({ from: '2026-12-31T23:45:00Z', to: '2027-01-01T00:06:00Z', closes: Date.parse('2027-01-01T00:06:00Z') });
  });

  it('the whole statements, a list entity with the Active clause and a money one without', async () => {
    const vendor = unanswered('vendor-create', { at: AT });
    const purchase = unanswered('purchase-create', { at: AT });
    const books = madeBooks({});
    const s = await settling(rig, [vendor, purchase], { outcome: [OK, OK] });
    s.w.onQuery = books.onQuery as any;
    s.clock.now = Date.parse(AT) + 20 * MINUTE;
    await s.run();
    expect(books.statements).toEqual([
      "select * from Vendor where Active IN (true, false) and MetaData.CreateTime >= '2026-12-11T14:35:00Z' and MetaData.CreateTime <= '2026-12-11T14:56:00Z' startposition 1 maxresults 1000",
      "select * from Purchase where MetaData.CreateTime >= '2026-12-11T14:35:00Z' and MetaData.CreateTime <= '2026-12-11T14:56:00Z' startposition 1 maxresults 1000",
    ]);
  });

  it('reads no local time: the same text with every local Date method throwing', () => {
    const names = ['getHours', 'getMinutes', 'getSeconds', 'getDate', 'getDay', 'getMonth', 'getFullYear', 'getTimezoneOffset', 'setHours', 'setMinutes', 'toLocaleString', 'toLocaleDateString', 'toLocaleTimeString'] as const;
    const saved = names.map((name) => [name, Date.prototype[name]] as const);
    try {
      for (const name of names)
        (Date.prototype as any)[name] = () => {
          throw new Error(`local ${name}`);
        };
      expect(whereOf('Vendor', AT)).toBe("Active IN (true, false) and MetaData.CreateTime >= '2026-12-11T14:35:00Z' and MetaData.CreateTime <= '2026-12-11T14:56:00Z'");
      expect(windowOf(AT).closes).toBe(Date.parse('2026-12-11T14:56:00Z'));
    } finally {
      for (const [name, method] of saved) (Date.prototype as any)[name] = method;
    }
  });

  /** Settles a Vendor created 20 minutes before the clock, its record made `made` minutes after the attempt. */
  async function vendorAt(made: number, over: Rec = {}) {
    const vendor = unanswered('vendor-create');
    const record = madeRecord(bodyOf('vendor-create'), '5102', pacific(made - 20), over);
    const s = await settling(rig, [vendor], { created: [NOT_HELD], lookup: [lookupOf(vendor)], outcome: [OK] });
    s.w.onQuery = madeBooks({ Vendor: [record] }).onQuery as any;
    await s.run();
    return s.outcomes().map(({ result }) => result);
  }
  it.each<[string, number, string]>([
    ['at the lower bound', -5, 'sent'],
    ['at the upper bound', 15, 'sent'],
    ['a minute before the lower', -6, 'failed'],
    ['a minute after the upper', 16, 'failed'],
  ])('a record made %s: %s', async (_name, made, result) => {
    expect(await vendorAt(made)).toEqual([result]);
  });

  it('an inactive Vendor is found', async () => {
    expect(await vendorAt(1, { Active: false })).toEqual(['sent']);
  });

  it.each(['Vendor', 'Customer', 'Account', 'Class', 'Item'])('an inactive %s is asked for and found (T3-1)', async (entity) => {
    const name = `${entity.toLowerCase()}-create`;
    const attempt = unanswered(name);
    const books = madeBooks({ [entity]: [madeRecord(bodyOf(name), '5901', pacific(-19), { Active: false })] });
    const s = await settling(rig, [attempt], { created: [NOT_HELD], lookup: [lookupOf(attempt)], outcome: [OK] }, {}, [contractEntity(entity)]);
    s.w.onQuery = books.onQuery as any;
    await s.run();
    expect(books.statements).toEqual([expect.stringMatching(new RegExp(`^select \\* from ${entity} where Active IN \\(true, false\\) and MetaData`))]);
    expect(s.outcomes()).toEqual([readOutcome(attempt, { result: 'sent', id_after: '5901', sync_token_after: '0' })]);
  });

  it('a Purchase dated months before it was made is found (Review Focus 1)', async () => {
    const body = { ...bodyOf('purchase-create'), TxnDate: '2026-06-01' };
    const purchase = unanswered('Purchase', { body });
    const s = await settling(rig, [purchase], { created: [NOT_HELD], lookup: [lookupOf(purchase)], outcome: [OK] });
    s.w.onQuery = madeBooks({ Purchase: [madeRecord(body, '6102', pacific(-19))] }).onQuery as any;
    await s.run();
    expect(s.outcomes()).toEqual([readOutcome(purchase, { result: 'sent', id_after: '6102', sync_token_after: '0' })]);
  });
});

describe('a reversal (A1.3)', () => {
  it('queries the reversing entity alone, and settles sent', async () => {
    const reversal = unanswered('journalentry-create', { op: 'reverse', undo_of: 'quickbooks-write:garden3d:g:purchase:new:0:1' });
    const books = madeBooks({ JournalEntry: [madeRecord(bodyOf('journalentry-create'), '6402', pacific(-19), { Line: bodyOf('journalentry-create').Line.map((line: Rec, i: number) => ({ Id: String(i), ...line })) })] });
    const s = await settling(rig, [reversal], { created: [NOT_HELD], lookup: [lookupOf(reversal)], outcome: [OK] });
    s.w.onQuery = books.onQuery as any;
    await s.run();
    expect(books.statements.map((statement) => statement.split(' ')[3])).toEqual(['JournalEntry']);
    expect(s.outcomes()).toEqual([readOutcome(reversal, { result: 'sent', id_after: '6402', sync_token_after: '0' })]);
    expect(s.created()).toMatchObject([{ entity: 'JournalEntry', id: '6402' }]);
  });
});

describe('what QuickBooks fills, and what differs (A1.5)', () => {
  async function settleOne(entity: string, body: Rec, stored: Rec, defs?: string[]) {
    const attempt = unanswered(entity, { body });
    const s = await settling(rig, [attempt], { created: [NOT_HELD], lookup: [lookupOf(attempt)], outcome: [OK] }, {}, defs?.map((name) => contractEntity(name)));
    s.w.onQuery = madeBooks({ [entity]: [madeRecord(body, '7001', pacific(-19), stored)] }).onQuery as any;
    const answer = await s.run();
    return { outcome: s.outcomes()[0], files: s.files(), answer };
  }
  const purchase = bodyOf('purchase-create');
  const bill = bodyOf('bill-create');

  it('an AccountRef sent without its name is sent', async () => {
    expect((await settleOne('Purchase', purchase, { AccountRef: { value: '36', name: 'Card' } })).outcome).toMatchObject({ result: 'sent' });
  });
  it('lines sent without Id or LineNum are sent', async () => {
    const lines = bill.Line.map((line: Rec, i: number) => ({ Id: String(i + 1), LineNum: i + 1, ...line, AccountBasedExpenseLineDetail: { AccountRef: { value: '84', name: 'Travel' } } }));
    expect((await settleOne('Bill', bill, { Line: lines, TotalAmt: 120, Balance: 120, VendorRef: { value: '5101', name: 'A' } })).outcome).toMatchObject({ result: 'sent' });
  });
  it.each<[string, string, Rec, Rec, string[]]>([
    ['a line amount a cent off', 'Bill', bill, { Line: [{ ...bill.Line[0], Amount: 120.01 }] }, ['Line.Amount']],
    ['another PrivateNote', 'Purchase', { ...purchase, PrivateNote: 'a' }, { PrivateNote: 'b' }, ['PrivateNote']],
    ['a Vendor deactivated since', 'Vendor', bodyOf('vendor-create'), { DisplayName: `${bodyOf('vendor-create').DisplayName} (deleted)`, Active: false }, ['DisplayName']],
  ])('%s is sent-diff, and both switch files go', async (_name, entity, body, stored, diff) => {
    const { outcome, files, answer } = await settleOne(entity, body, stored);
    expect(outcome).toMatchObject({ result: 'sent-diff', diff, settled_by: 'read' });
    expect([files, answer]).toEqual([[false, false], { ok: true, off: true, tail: undefined }]);
  });
  it('a field sent that QuickBooks kept none of is sent-diff', async () => {
    const attempt = unanswered('Purchase', { body: { ...purchase, PrivateNote: 'a' } });
    const s = await settling(rig, [attempt], { created: [NOT_HELD], lookup: [lookupOf(attempt)], outcome: [OK] });
    s.w.onQuery = madeBooks({ Purchase: [madeRecord(purchase, '7001', pacific(-19))] }).onQuery as any;
    await s.run();
    expect(s.outcomes()).toMatchObject([{ result: 'sent-diff', diff: ['PrivateNote'] }]);
  });
  it('an entity no family holds is settled by its digests alone', async () => {
    const { outcome } = await settleOne('Purchase', purchase, { AccountRef: { value: '36', name: 'Card' } }, ['Vendor']);
    expect(outcome).toMatchObject({ result: 'sent-diff', diff: ['AccountRef'] });
  });
});

describe('deciding nothing records nothing (A1.6)', () => {
  const customer = (over: Rec = {}) => madeRecord(bodyOf('customer-create'), '5202', pacific(-19), over);
  type Case = { minutes?: number; records?: Rec[]; created?: unknown[]; lookup?: unknown; at?: string; now?: number };
  async function decide({ minutes = 20, records = [], created = [NOT_HELD], lookup, at, now }: Case) {
    const attempt = unanswered('customer-create', { minutes, at });
    const books = madeBooks({ Customer: records });
    const s = await settling(rig, [attempt], { created: created as any, lookup: [(lookup ?? lookupOf(attempt)) as any], outcome: [OK] });
    s.w.onQuery = books.onQuery as any;
    if (now !== undefined) s.clock.now = now;
    const answer = await s.run();
    return { s, attempt, books, answer };
  }

  it('none left at 14 minutes: nothing', async () => {
    expect((await decide({ minutes: 14 })).s.outcomes()).toEqual([]);
  });
  it('none left with the clock at the window\'s close: nothing yet (T3-3)', async () => {
    expect((await decide({ minutes: 15 })).s.outcomes()).toEqual([]);
  });
  it('none left a millisecond past the close: failed (T3-3)', async () => {
    const { s, attempt } = await decide({ minutes: 15, now: STAMP_NOW + 1 });
    expect(s.outcomes()).toEqual([readOutcome(attempt, { result: 'failed' })]);
  });
  it('two matches, the first held by another attempt: sent, the second (T3-2)', async () => {
    const { s, attempt } = await decide({ records: [customer(), customer({ Id: '5203' })], created: [HELD, NOT_HELD] });
    expect(s.created().map(({ id }) => id)).toEqual(['5202', '5203']);
    expect(s.outcomes()).toEqual([readOutcome(attempt, { result: 'sent', id_after: '5203', sync_token_after: '0' })]);
  });
  it('an Id with leading zeros is asked about and recorded in its own form (T3-6)', async () => {
    const { s, attempt } = await decide({ records: [customer({ Id: '05202' })] });
    expect(s.created().map(({ id }) => id)).toEqual(['5202']);
    expect(s.outcomes()).toEqual([readOutcome(attempt, { result: 'sent', id_after: '5202', sync_token_after: '0' })]);
  });
  it('none left at 16 minutes: failed', async () => {
    const { s, attempt } = await decide({ minutes: 16 });
    expect(s.outcomes()).toEqual([readOutcome(attempt, { result: 'failed' })]);
  });

  it('the clock is read before the query: past the window only while it ran, nothing is recorded', async () => {
    const at = '2026-12-11T14:40:20.500Z';
    const attempt = unanswered('customer-create', { at });
    const books = madeBooks({});
    const s = await settling(rig, [attempt], { lookup: [lookupOf(attempt)], outcome: [OK] });
    s.clock.now = Date.parse(at) + 15.5 * MINUTE;
    s.w.onQuery = ((statement: string) => {
      s.clock.now = Date.parse('2026-12-11T14:57:00Z');
      return books.onQuery(statement);
    }) as any;
    await s.run();
    expect([books.statements.length, s.outcomes()]).toEqual([1, []]);
  });

  it('under 10 minutes nothing is queried', async () => {
    const { s, books } = await decide({ minutes: 9 });
    expect([books.statements, s.cmds()]).toEqual([[], ['pending']]);
  });

  it.each<[string, Case]>([
    ['created not ok', { records: [customer()], created: [NOT_OK] }],
    ['the lookup not ok', { records: [customer()], lookup: NOT_OK }],
    ['a lone match whose Id is no number', { records: [customer({ Id: 'x' })] }],
    ['a lone match whose SyncToken is no number', { records: [customer({ SyncToken: 'x' })] }],
  ])('%s: nothing recorded, both files kept', async (_name, given) => {
    const { s, answer } = await decide(given);
    expect([s.outcomes(), s.files(), answer]).toEqual([[], [true, true], { ok: true, off: false, tail: undefined }]);
    // An Id that is no id is never asked about.
    if (given.records?.[0].Id === 'x') expect(s.created()).toEqual([]);
  });

  it('a differing record, its lookup still unknown: sent-diff', async () => {
    const { s } = await decide({ records: [customer({ CompanyName: 'Other' })] });
    expect([s.outcomes().map(({ result }) => result), s.files()]).toEqual([['sent-diff'], [false, false]]);
  });
  it('the same, its lookup already settled by another: nothing recorded, and nothing turned off', async () => {
    const attempt = unanswered('customer-create');
    const settled = await decide({ records: [customer({ CompanyName: 'Other' })], lookup: lookupOf(attempt, { result: 'sent', id_after: '5202', sync_token_after: '0', settled_by: 'read' }) });
    expect([settled.s.outcomes(), settled.s.files()]).toEqual([[], [true, true]]);
  });

  it('a failed page is cleared from the call, and asks no more', async () => {
    const attempt = unanswered('customer-create');
    const s = await settling(rig, [attempt], { outcome: [OK] });
    s.w.onQuery = (() => ({ answer: { status: 500, body: '{}' } })) as any;
    expect(await s.run()).toEqual({ ok: true, off: false, tail: undefined });
    expect([s.cmds(), s.failure()]).toEqual([['pending'], null]);
  });
});
