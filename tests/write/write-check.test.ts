// Sanctuary Computer (quickbooks-mcp-298): `qbo_write_check` through the write server in process, without settling (spec A2.1-A2.10,
// A2.12, A2.14, and the settle-free files of A2.11; contract 1.2 §19): the subject's choice from copies of 297's query and Bills, the three
// new reads' row-1 failures, the dry decision on the guard's own context, each fresh-copy rule, ping, the sweep stamp, the switch, and the
// precedence pair by pair. Each result with a file is compared whole; after every test nothing reached the write path (A2.12).
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'fs';
import path from 'path';
import { fakePath, REALMS } from '../helpers/server.js';
import type { GuardContext } from '../../src/clients/guard-decide.js';
import { guardedAxios } from '../../src/http-guard.js';
import { decideDry } from '../../src/write/guard-rules.js';
import type { WriteKit } from '../../src/write/kit.js';
import { writeMode, type WriteMode } from '../../src/write/mode.js';
import { buildBody } from '../../src/write/rules.js';
import { writeCheckTool } from '../../src/write/write-check.js';
import { entityOf, fixture, sharedId, withoutId, type Json } from './derive.js';
import { STAMP_NOW, qboPath, world, writeRig, type World } from './write-rig.js';
import { vector } from './receipt-fake.js';
import { stacksFake } from '../fakes/stacks-token.js';

jest.setTimeout(30000);
const rig = writeRig();

const REALM = REALMS.garden3d;
const CHECK = 'qbo_write_check';
const PURCHASE_Q = 'select * from Purchase orderby TxnDate desc maxresults 20';
const BILL_Q = 'select * from Bill orderby TxnDate desc maxresults 20';
const VENDOR_Q = 'select * from Vendor orderby MetaData.CreateTime desc maxresults 1';
const expected = (name: string): Json => JSON.parse(readFileSync(fakePath(`tool-results/qbo_write_check/${name}`), 'utf8'));
const errorOf = (reason: string, free: string) => ({ isError: true, content: [{ type: 'text', text: `reason: ${reason}\n\n${free}` }] });
const FORK_TEXT = 'The server failed before it could read QuickBooks.';
const text = (r: any): string => r.content[0].text;
const HTTP_500 = errorOf('http-500', 'QuickBooks answered 500.');
const FORK = errorOf('fork-error', FORK_TEXT);
const SUBJECT_TEXT = errorOf('write:line', 'The newest expense has no account-based expense line any more.');
const BEFORE_SEND = errorOf('write:closed', "The books have closed for the newest expense's date.");

/** 297's query, a fresh copy. */
const purchases = (): Json => fixture('query/purchase-newest-20.json');
const rowsOf = (q: Json): Json[] => q.QueryResponse.Purchase;
/** A Bill query answer of the fetched Bills named, in that order. */
const bills = (...names: string[]): Json => ({ QueryResponse: { Bill: names.map((n) => fixture(`fetched/${n}.json`).Bill) }, time: '2026-11-18T09:00:00.000-08:00' });
const ALL_BILLS = ['bill-2002-stacks', 'bill-2003-intercompany', 'bill-2001'];
/** A Purchase query where no row passes: the credit and the item-only rows. */
const nonePassing = (): Json => {
  const q = purchases();
  q.QueryResponse.Purchase = rowsOf(q).filter((r) => r.Id === '1002' || r.Id === '1003');
  return q;
};
const fail500 = { answer: { status: 500, body: '{}' } };
const unreadable = { answer: { status: 200, body: 'not json' } };

let w: World;
let current: WriteMode | undefined;
/** Every receipt command this file's calls ran, read as each call answers: the fake's log is gone by the time an afterEach runs. */
const ran: string[] = [];
/** Every request the guard decided during a call that wasn't a GET: a dry run that tries to send shows here, though the guard refuses it. */
const sent: string[] = [];
/** The world, its books gaining the two query answers (`query:Purchase`, `query:Bill`, by the decoded statement's entity) and every query row's own fetch. */
function checkWorld(opts: { switchOn?: boolean; ping?: unknown[]; pending?: unknown[]; outcome?: unknown[] } = {}): World {
  // After categorize's `pending` the general one is asked (contract 1.4 §29): nothing pending there.
  const script = { pending: [...(opts.pending ?? ['pending-none.json']), 'pending-none.json'], ping: opts.ping ?? ['ping-ok.json'], outcome: opts.outcome ?? [] };
  w = world(rig, script as any, { switchOn: opts.switchOn });
  w.books['query:Purchase'] = purchases();
  w.books['query:Bill'] = bills(...ALL_BILLS);
  w.books['query:Vendor'] = { QueryResponse: {} };
  for (const row of rowsOf(purchases())) w.books[`purchase/${row.Id}`] ??= { Purchase: row, time: '2026-11-18T09:00:00.000-08:00' };
  const base = rig.answer;
  const taken = new Map<string, number>();
  rig.answer = (call) => {
    // A path holding a list answers its items in turn, the last kept (a refetch, then the subject's own fetch).
    const listed = w.books[qboPath(call)] as unknown;
    if (call.method === 'GET' && Array.isArray(listed)) {
      const n = taken.get(qboPath(call)) ?? 0;
      taken.set(qboPath(call), n + 1);
      const book = listed[Math.min(n, listed.length - 1)];
      return 'answer' in book ? book.answer : { status: 200, body: JSON.stringify(book) };
    }
    if (call.method === 'GET' && qboPath(call) === 'query') {
      const entity = /\bfrom\s+([A-Za-z]+)/i.exec(new URL(call.path!, 'https://x').searchParams.get('query') ?? '')?.[1];
      const book = w.books[`query:${entity}`] as any;
      if (book === undefined) return { status: 404, body: '{}' };
      return 'answer' in book ? book.answer : { status: 200, body: JSON.stringify(book) };
    }
    return base(call);
  };
  return w;
}
/** Starts the server: its own write mode on the world's clock and `kit`, whose rules note each context the guard hands them. */
async function start(kit: Partial<WriteKit> = {}, tools?: (mode: WriteMode) => WriteMode['tools']) {
  const mode = writeMode({ wall: () => STAMP_NOW, ...kit });
  current = mode;
  const contexts = new Set<GuardContext>();
  const methods: string[] = [];
  const noted = {
    ...mode,
    extraRules: { decide: (request: any, context: GuardContext) => (contexts.add(context), methods.push(String(request.method)), mode.extraRules.decide(request, context)) },
  };
  const { client } = await rig.start({ env: w.env, mode: noted as WriteMode, tools: tools?.(mode) });
  const call = async (params: Json = {}) => {
    methods.length = 0;
    const result = await client.callTool({ name: CHECK, arguments: { company: 'garden3d', params } });
    ran.push(...cmds());
    sent.push(...methods.filter((m) => m.toUpperCase() !== 'GET'));
    return result;
  };
  return { client, mode, contexts, call };
}
const statementsOf = (): string[] =>
  rig.net.calls.filter((c) => c.method === 'GET' && qboPath(c) === 'query').map((c) => new URL(c.path!, 'https://x').searchParams.get('query')!);
const cmds = (): string[] => w.fake.requests().map((r: any) => (r.family === undefined ? r.cmd : `${r.family} ${r.cmd}`));
/** The QuickBooks GETs of transactions by id. */
const byIdFetches = (): string[] => rig.qbo().filter((q) => /^GET (purchase|bill)\//.test(q));

afterEach(() => {
  // A2.12: nothing reaches the write path. Taken and cleared first, so one failure names its own test only.
  const asked = ran.splice(0).filter((c) => c === 'intent' || c === 'lookup');
  const tried = sent.splice(0);
  const registered = current?.registry.size ?? 0;
  current = undefined;
  expect(rig.posts()).toEqual([]);
  expect(tried).toEqual([]);
  expect(registered).toBe(0);
  expect(asked).toEqual([]);
});

describe('A2.1-A2.4: the subject', () => {
  it('A2.1: 1002 (credit) and 1003 (item-only) skipped, 1001 taken; the requests in order, the exact statement; ok.json', async () => {
    checkWorld();
    const { call } = await start();
    expect(await call()).toEqual(expected('ok.json'));
    expect(rig.qbo()).toEqual([`GET companyinfo/${REALM}`, 'GET preferences', 'GET query', 'GET purchase/1001', 'GET preferences', 'GET account/77', 'GET account/84', 'GET class/12', 'GET query']);
    const query = rig.net.calls.find((c) => qboPath(c) === 'query')!;
    expect([...new URL(query.path!, 'https://x').searchParams]).toEqual([
      ['query', PURCHASE_Q],
      ['minorversion', '75'],
      ['format', 'json'],
    ]);
    expect(statementsOf()).toEqual([PURCHASE_Q, VENDOR_Q]);
    expect(cmds()).toEqual(['pending', 'general pending', 'ping']);
  });

  it('A2.2: the newest closed row is skipped (1001 dated the close date, third) → 1005 taken', async () => {
    checkWorld();
    const q = purchases();
    rowsOf(q).find((r) => r.Id === '1001')!.TxnDate = '2026-10-31';
    w.books['query:Purchase'] = q;
    const { call } = await start();
    expect(await call()).toEqual(expected('ok.json'));
    expect(byIdFetches()).toEqual(['GET purchase/1005']);
  });

  it('A2.2: a close date of 2026-11-11 closes every passing Purchase → the Bill query, 2001 (2026-11-12) taken', async () => {
    checkWorld();
    const prefs = fixture('preferences/book-close-date.json');
    prefs.Preferences.AccountingInfoPrefs.BookCloseDate = '2026-11-11';
    w.books.preferences = prefs;
    const { call } = await start();
    expect(await call()).toEqual(expected('ok.json'));
    expect(statementsOf()).toEqual([PURCHASE_Q, BILL_Q, VENDOR_Q]);
    expect(byIdFetches()).toEqual(['GET bill/2001']);
  });

  it('A2.3: no Purchase passes → the Bill query; 2002 (Stacks_) and 2003 (intercompany) skipped, 2001 taken; the dry request on the bill URL', async () => {
    checkWorld();
    w.books['query:Purchase'] = nonePassing();
    const dry = jest.fn(decideDry);
    const { call } = await start({ dry });
    expect(await call()).toEqual(expected('ok.json'));
    expect(statementsOf()).toEqual([PURCHASE_Q, BILL_Q, VENDOR_Q]);
    expect(byIdFetches()).toEqual(['GET bill/2001']);
    expect((dry.mock.calls[0] as unknown as [Json])[0].url).toBe(`https://quickbooks.api.intuit.com/v3/company/${REALM}/bill?operation=update&minorversion=75`);
  });

  it('A2.4: none in either → ok-no-expense.json; no by-id fetch, no dry decision asked; no rows at all reads the same', async () => {
    checkWorld();
    w.books['query:Purchase'] = nonePassing();
    w.books['query:Bill'] = bills('bill-2002-stacks', 'bill-2003-intercompany');
    const dry = jest.fn(decideDry);
    const { call } = await start({ dry });
    expect(await call()).toEqual(expected('ok-no-expense.json'));
    expect(byIdFetches()).toEqual([]);
    expect(dry).not.toHaveBeenCalled();
  });

  it('a close date of 9999-12-31 is a date: every row is closed → ok-no-expense.json, not write:closed unreadable', async () => {
    checkWorld();
    const prefs = fixture('preferences/book-close-date.json');
    prefs.Preferences.AccountingInfoPrefs.BookCloseDate = '9999-12-31';
    w.books.preferences = prefs;
    const { call } = await start();
    expect(await call()).toEqual(expected('ok-no-expense.json'));
    expect(statementsOf()).toEqual([PURCHASE_Q, BILL_Q, VENDOR_Q]);
  });

  it('A2.4: absent entity keys are no rows', async () => {
    checkWorld();
    w.books['query:Purchase'] = { QueryResponse: {}, time: 't' };
    w.books['query:Bill'] = { QueryResponse: { startPosition: 1 }, time: 't' };
    const { call } = await start();
    expect(await call()).toEqual(expected('ok-no-expense.json'));
    expect(byIdFetches()).toEqual([]);
  });
});

describe('A2.4b: row 1 for the three new reads, the switch absent', () => {
  it.each([
    ['preferences', [PURCHASE_Q].slice(0, 0)],
    ['query:Purchase', [PURCHASE_Q]],
    ['query:Bill', [PURCHASE_Q, BILL_Q]],
  ])('%s answered 500 → http-500, nothing after it', async (book, statements) => {
    checkWorld({ switchOn: false });
    if (book === 'query:Bill') w.books['query:Purchase'] = nonePassing();
    w.books[book] = fail500;
    const { call } = await start();
    expect(await call()).toEqual(HTTP_500);
    expect(statementsOf()).toEqual(statements);
    expect(byIdFetches()).toEqual([]);
    // D8: no ping, sweep or switch after a row-1 failure.
    expect(cmds()).toEqual(['pending']);
  });

  it.each([
    ['preferences, not JSON', 'preferences', unreadable],
    ['preferences, no AccountingInfoPrefs', 'preferences', { Preferences: {}, time: 't' }],
    ['query:Purchase, not JSON', 'query:Purchase', unreadable],
    ['query:Purchase, QueryResponse.Purchase an object', 'query:Purchase', { QueryResponse: { Purchase: {} }, time: 't' }],
    ['query:Purchase, a row that is no object', 'query:Purchase', { QueryResponse: { Purchase: [1] }, time: 't' }],
    ['query:Purchase, no QueryResponse', 'query:Purchase', { time: 't' }],
    ['query:Bill, QueryResponse.Bill an object', 'query:Bill', { QueryResponse: { Bill: {} }, time: 't' }],
    ['query:Bill, a Fault at 200', 'query:Bill', { Fault: { Error: [{ code: '1' }] }, QueryResponse: { Bill: [] } }],
  ])('%s → fork-error with 286’s text', async (_label, book, answer) => {
    checkWorld({ switchOn: false });
    if (book === 'query:Bill') w.books['query:Purchase'] = nonePassing();
    w.books[book] = answer;
    const { call } = await start();
    expect(await call()).toEqual(FORK);
    expect(cmds()).toEqual(['pending']);
  });

  it('a chosen row whose Id isn’t one: preSend’s fork-error, row 1', async () => {
    checkWorld({ switchOn: false });
    const q = purchases();
    rowsOf(q).find((r) => r.Id === '1001')!.Id = 'x1';
    w.books['query:Purchase'] = q;
    const { call } = await start();
    expect(await call()).toEqual(FORK);
  });
});

describe('A2.5: the dry decision', () => {
  it('asked once, POST, the update URL and the exact checked body, on the guard’s own context; allowed → ok; no capability left', async () => {
    checkWorld();
    const dry = jest.fn(decideDry);
    const { call, mode, contexts } = await start({ dry });
    expect(mode.registry.size).toBe(0);
    expect(await call()).toEqual(expected('ok.json'));
    expect(dry).toHaveBeenCalledTimes(1);
    const [request, context] = dry.mock.calls[0] as unknown as [Json, GuardContext];
    const body = JSON.stringify(buildBody(entityOf(fixture('fetched/purchase-1001.json')) as any, []));
    expect(request).toEqual({ method: 'POST', url: `https://quickbooks.api.intuit.com/v3/company/${REALM}/purchase?operation=update&minorversion=75`, headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, data: body });
    expect(contexts.has(context)).toBe(true);
    expect(dry.mock.results[0].value).toMatchObject({ answer: 'allowed-with-capability' });
    expect(mode.registry.size).toBe(0);
    // A POST of that body in a call afterwards: no capability, so the guard refuses it.
    const post = rig.inCall(() => guardedAxios().post(request.url, body, { headers: request.headers, transformRequest: [(t: unknown) => t] }));
    await expect(post).rejects.toMatchObject({ name: 'GuardRefusedError' });
  });

  it('a dry seam answering refuse → fork-error.json', async () => {
    checkWorld();
    const { call } = await start({ dry: (() => ({ answer: 'refuse', rule: 'write-update' })) as any });
    expect(await call()).toEqual(expected('fork-error.json'));
  });

  it('a dry seam answering allow (291’s own decision, not a capability) → fork-error.json', async () => {
    checkWorld();
    const { call } = await start({ dry: (() => ({ answer: 'allow' })) as any });
    expect(await call()).toEqual(expected('fork-error.json'));
  });

  it.each([true, false])('no context kept (the getter answers undefined), switch present %s → fork-error.json (row 10 above 12), the seam not asked', async (switchOn) => {
    checkWorld({ switchOn });
    const dry = jest.fn(decideDry);
    const { call } = await start({ dry }, (mode) => mode.tools.map((t) => (t.name === CHECK ? writeCheckTool({ sw: mode.sw, kit: mode.kit, guard: () => undefined, inGeneral: mode.inGeneral, entities: new Map() }) : t)));
    expect(await call()).toEqual(expected('fork-error.json'));
    expect(dry).not.toHaveBeenCalled();
  });

  it('no context kept with ping failing → receipt-failed.json (row 2 above 10)', async () => {
    checkWorld({ ping: [{ answer: { ok: false, reason: 'failed', cause: 'ledger' } }] });
    const { call } = await start({}, (mode) => mode.tools.map((t) => (t.name === CHECK ? writeCheckTool({ sw: mode.sw, kit: mode.kit, guard: () => undefined, inGeneral: mode.inGeneral, entities: new Map() }) : t)));
    expect(await call()).toEqual(expected('receipt-failed.json'));
  });
});

/** Each row-5-to-10 failure of the subject 1001, made on the world. */
const FRESH: Record<string, { file?: string; result?: Json; make: (w: World) => Partial<WriteKit> | void }> = {
  'not-found': { file: 'not-found.json', make: (x) => void (x.books['purchase/1001'] = { answer: { status: 400, body: JSON.stringify(fixture('faults/get-deleted.json')) } }) },
  type: { file: 'type.json', make: (x) => void (x.books['purchase/1001'] = { Bill: fixture('fetched/bill-2001.json').Bill, time: 't' }) },
  'line ids': { file: 'line.json', make: (x) => void (x.books['purchase/1001'] = withoutId(fixture('fetched/purchase-1001.json'))) },
  'line shared': { file: 'line.json', make: (x) => void (x.books['purchase/1001'] = sharedId(fixture('fetched/purchase-1001.json'))) },
  'line subject': {
    result: SUBJECT_TEXT,
    make: (x) => {
      const f = fixture('fetched/purchase-1001.json');
      f.Purchase.Line = [{ Id: '1', Amount: 120, DetailType: 'ItemBasedExpenseLineDetail', ItemBasedExpenseLineDetail: { ItemRef: { value: '5' } } }];
      x.books['purchase/1001'] = f;
    },
  },
  'stacks-bill': {
    file: 'stacks-bill.json',
    make: (x) => {
      x.books['query:Purchase'] = nonePassing();
      x.books['query:Bill'] = bills('bill-2001');
      const fresh = fixture('fetched/bill-2001.json');
      fresh.Bill.DocNumber = 'Stacks_0009';
      x.books['bill/2001'] = fresh;
    },
  },
  closed: {
    result: BEFORE_SEND,
    make: (x) => {
      const f = fixture('fetched/purchase-1001.json');
      f.Purchase.TxnDate = '2026-10-01';
      x.books['purchase/1001'] = f;
    },
  },
  account: { file: 'account.json', make: (x) => void delete x.books['account/77'] },
  class: { file: 'class.json', make: (x) => void delete x.books['class/12'] },
  diff: { file: 'diff.json', make: () => ({ buildBody: ((t: any, c: any) => ({ ...buildBody(t, c), TotalAmt: 1 })) as any }) },
  dry: { file: 'fork-error.json', make: () => ({ dry: (() => ({ answer: 'refuse', rule: 'write-update' })) as any }) },
};
const ROW: Record<string, number> = { 'not-found': 5, type: 6, 'line ids': 6, 'line shared': 6, 'line subject': 6, 'stacks-bill': 6, closed: 6, account: 7, class: 8, diff: 9, dry: 10 };
const answerOf = (name: string): Json => FRESH[name].result ?? expected(FRESH[name].file!);

describe('A2.6: each fresh-copy rule, the subject passing at query time', () => {
  it.each(Object.keys(FRESH).filter((k) => k !== 'dry'))('%s', async (name) => {
    checkWorld();
    const kit = FRESH[name].make(w) ?? {};
    const { call } = await start(kit);
    expect(await call()).toEqual(answerOf(name));
  });

  it('a fresh fetch failing otherwise than Fault 610 is row 1 (http-500), nothing after it', async () => {
    checkWorld({ switchOn: false });
    w.books['purchase/1001'] = fail500;
    const { call } = await start();
    expect(await call()).toEqual(HTTP_500);
    expect(cmds()).toEqual(['pending']);
  });
});

describe('A2.7: ping', () => {
  it.each([true, false])('asked once per run, with settle %s', async (settle) => {
    checkWorld();
    const { call } = await start();
    expect(await call({ settle })).toEqual(expected('ok.json'));
    expect(cmds()).toEqual((settle ? ['pending', 'general pending', 'ping'] : ['ping']));
  });

  it.each([
    ['failed', { answer: { ok: false, reason: 'failed', cause: 'ledger' } }],
    ['an exit 1', { misbehave: 'exit 1' }],
    ['no JSON', { misbehave: 'no-json' }],
    ['an extra key', { answer: { ok: true, x: 1 } }],
  ])('not ok (%s) → receipt-failed.json', async (_label, step) => {
    checkWorld({ ping: [step] });
    const { call } = await start();
    expect(await call()).toEqual(expected('receipt-failed.json'));
  });
});

describe('A2.8: the sweep stamp', () => {
  const STAMP_CASES: Array<[string, string]> = [
    ['stale.json', "The job guard's stamp is stale."],
    ['unclean.json', "The job guard's last run wasn't clean."],
    ['malformed.json', "The job guard's stamp isn't in its shape."],
    ['v2.json', "The job guard's stamp is of another version."],
    ['future.json', "The job guard's stamp is dated in the future."],
    ['future-60001ms.json', "The job guard's stamp is dated in the future."],
    ['bad-at.json', "The job guard's stamp isn't in its shape."],
    ['bad-at-no-millis.json', "The job guard's stamp isn't in its shape."],
    ['negative-jobs.json', "The job guard's stamp isn't in its shape."],
    ['reason-with-clean.json', "The job guard's stamp isn't in its shape."],
  ];
  it.each(STAMP_CASES.flatMap(([f, t]) => [[f, true, t], [f, false, t]] as Array<[string, boolean, string]>))('%s, switch present %s → write:sweep', async (file, switchOn, free) => {
    checkWorld({ switchOn });
    copyFileSync(fakePath(`sweep-stamp/${file}`), w.stampPath);
    const { call } = await start();
    expect(await call()).toEqual(errorOf('write:sweep', free));
  });
  it('an empty stamp file (not JSON) → shape', async () => {
    checkWorld();
    writeFileSync(w.stampPath, '');
    const { call } = await start();
    expect(await call()).toEqual(errorOf('write:sweep', "The job guard's stamp isn't in its shape."));
  });
  it('a clock that isn’t a number → clock', async () => {
    checkWorld();
    const { call } = await start({ wall: () => NaN });
    expect(await call()).toEqual(errorOf('write:sweep', "The server's clock can't be read."));
  });
  it('a stamp path with nothing there → missing', async () => {
    checkWorld();
    w.env.QBO_WRITE_SWEEP_STAMP = path.join(w.dir, 'nowhere.json');
    expect(existsSync(w.env.QBO_WRITE_SWEEP_STAMP)).toBe(false);
    const { call } = await start();
    expect(await call()).toEqual(errorOf('write:sweep', "The job guard's stamp is missing or can't be read."));
  });
});

/** Each row's failure, made on a fresh world (switch as given); `kit` from the rows that need a seam. */
const ROWS: Record<string, (x: World) => Partial<WriteKit> | void> = {
  '1': (x) => void (x.books.preferences = fail500),
  '2': () => undefined, // ping, by the world's script
  '3': (x) => copyFileSync(fakePath('sweep-stamp/stale.json'), x.stampPath),
  '4': (x) => {
    const prefs = fixture('preferences/book-close-date.json');
    prefs.Preferences.AccountingInfoPrefs.BookCloseDate = 'soon';
    x.books.preferences = prefs;
  },
};
const ROW_ANSWER: Record<string, Json> = {
  '1': HTTP_500,
  '2': expected('receipt-failed.json'),
  '3': errorOf('write:sweep', "The job guard's stamp is stale."),
  '4': expected('closed.json'),
};
const PING_FAIL = [{ answer: { ok: false, reason: 'failed', cause: 'ledger' } }];

describe('A2.9: write:disabled’s place', () => {
  it('the switch absent, every other row passing → disabled.json', async () => {
    checkWorld({ switchOn: false });
    const { call } = await start();
    expect(await call()).toEqual(expected('disabled.json'));
  });
  it.each(['1', '2', '3', '4'])('the switch absent with row %s failing → that row', async (row) => {
    checkWorld({ switchOn: false, ping: row === '2' ? PING_FAIL : undefined });
    const kit = ROWS[row](w) ?? {};
    const { call } = await start(kit);
    expect(await call()).toEqual(ROW_ANSWER[row]);
  });
  it.each(Object.keys(FRESH))('the switch absent with %s failing (rows 5-10) → that row', async (name) => {
    checkWorld({ switchOn: false });
    const kit = FRESH[name].make(w) ?? {};
    const { call } = await start(kit);
    expect(await call()).toEqual(answerOf(name));
  });
});

describe('A2.10: the precedence, pair by pair (the higher row answers)', () => {
  const pair = async (setup: () => Partial<WriteKit>, answer: Json, opts: { ping?: unknown[]; switchOn?: boolean } = {}) => {
    checkWorld(opts);
    const kit = setup();
    const { call } = await start(kit);
    expect(await call()).toEqual(answer);
  };
  it('2+3: ping and the stamp', () => pair(() => ROWS['3'](w) ?? {}, ROW_ANSWER['2'], { ping: PING_FAIL }));
  it('3+4: the stamp and the close date', () => pair(() => ({ ...(ROWS['3'](w) ?? {}), ...(ROWS['4'](w) ?? {}) }), ROW_ANSWER['3']));
  it('4+12: the close date and the switch', () => pair(() => ROWS['4'](w) ?? {}, ROW_ANSWER['4'], { switchOn: false }));
  it('4 excludes 5-10: no subject is chosen after it (no expense query, no by-id fetch)', async () => {
    await pair(() => ROWS['4'](w) ?? {}, ROW_ANSWER['4']);
    expect(statementsOf()).toEqual([VENDOR_Q]);
    expect(byIdFetches()).toEqual([]);
  });
  it.each(Object.keys(FRESH))('2 with %s', (name) => pair(() => FRESH[name].make(w) ?? {}, ROW_ANSWER['2'], { ping: PING_FAIL }));
  it.each(Object.keys(FRESH))('3 with %s', (name) => pair(() => ({ ...(FRESH[name].make(w) ?? {}), ...(ROWS['3'](w) ?? {}) }), ROW_ANSWER['3']));
  it('rows 5-10 are numbered as the table numbers them', () => {
    expect(Object.keys(ROW)).toEqual(Object.keys(FRESH));
    expect(Object.values(ROW)).toEqual([5, 6, 6, 6, 6, 6, 6, 7, 8, 9, 10]);
  });
});

describe('row 1 and D7, the other ways', () => {
  it.each([
    ['timeout', errorOf('timeout', "QuickBooks didn't answer within the server's limit.")],
    ['reset', FORK],
  ] as const)('a query that fails outright (%s) is the call’s recorded failure (fork-error when none), row 1, nothing after it', async (how, answer) => {
    checkWorld({ switchOn: false });
    rig.fail = (call) => (qboPath(call) === 'query' ? how : undefined);
    const { call } = await start();
    expect(await call()).toEqual(answer);
    expect(cmds()).toEqual(['pending']);
  });
  it('the call’s prepare failing (companyinfo answering 500) is row 1, nothing read after it', async () => {
    checkWorld({ switchOn: false });
    w.books[`companyinfo/${REALM}`] = fail500;
    const { call } = await start();
    expect(text(await call())).toMatch(/^reason: http-500\n/);
    expect(rig.qbo()).toEqual([`GET companyinfo/${REALM}`]);
    expect(cmds()).toEqual(['pending']);
  });
  it('D7: a throw of the write check’s own (a dry seam that throws) answers fork-error with 286’s text', async () => {
    checkWorld();
    const { call } = await start({
      dry: (() => {
        throw new Error('seam');
      }) as any,
    });
    expect(await call()).toEqual(FORK);
  });
});

/**
 * A pending entry from pending-unknown.json's for the attempt named (D1's shape). `outcome` undefined keeps its `unknown` line (30 min old),
 * null drops it; `ahead` sets the superseded pair.
 */
function due(o: { type?: 'purchase' | 'bill'; id?: string; token?: string; n?: number; at?: string; outcome?: null | { at?: string; note?: string | null }; ahead?: number } = {}): Json {
  const e = vector('pending-unknown.json').answer.intents[0];
  const type = o.type ?? 'purchase';
  const id = o.id ?? '1001';
  const token = o.token ?? '3';
  const n = o.n ?? 1;
  const key = `quickbooks-write:garden3d:${type}:${id}:${token}:${n}`;
  e.key = key;
  Object.assign(e.intent, { key, n, type, id, sync_token: token }, o.at === undefined ? {} : { at: o.at });
  if (o.outcome === null) e.outcome = null;
  else {
    e.outcome.key = key;
    if (o.outcome?.at !== undefined) e.outcome.at = o.outcome.at;
    if (o.outcome?.note !== undefined) e.outcome.note = o.outcome.note;
  }
  if (o.ahead !== undefined) Object.assign(e, { superseded_ahead: o.ahead, superseded_by: `quickbooks-write:garden3d:${type}:${id}:${token}:${n + 1}` });
  return e;
}
const pendingOf = (...entries: Json[]): unknown[] => [{ answer: { ok: true, intents: entries } }];
const RECORDED = { answer: { ok: true, notion: true } };
const NOT_RECORDED = { answer: { ok: false, reason: 'failed', cause: 'lock' } };
const recorded = (k: number): unknown[] => Array.from({ length: k }, () => RECORDED);
const K1001 = 'quickbooks-write:garden3d:purchase:1001:3:1';
const keyOf = (id: string, token = '3', n = 1): string => `quickbooks-write:garden3d:purchase:${id}:${token}:${n}`;
const outcomes = (): Json[] => w.fake.requests().filter((r: any) => r.cmd === 'outcome') as Json[];
const AFTER = (): Json => fixture('fetched/purchase-1001-after.json');
const DELETED = { answer: { status: 400, body: JSON.stringify(fixture('faults/get-deleted.json')) } };
const okWith = (settled: Json[]): Json => ({ content: [{ type: 'text', text: JSON.stringify({ result: 'ok', note: null, settled }) }] });
/** An error result with `settled:` lines last in its header. */
const withSettled = (base: Json, ...lines: string[]): Json => {
  const t: string = base.content[0].text;
  const cut = t.indexOf('\n\n');
  return { ...base, content: [{ type: 'text', text: `${t.slice(0, cut)}\n${lines.map((l) => `settled: ${l}`).join('\n')}${t.slice(cut)}` }] };
};
const RECEIPT_SETTLE = errorOf('write:receipt-failed', "A settled outcome couldn't be recorded.");
const RECEIPT_PENDING = errorOf('write:receipt-failed', "The receipt command's pending failed.");
const UNKNOWN = expected('unknown.json');
const refetches = (id: string): number => rig.qbo().filter((q) => q === `GET purchase/${id}`).length;

describe('A2.11: the settle files, each from its own run', () => {
  it('ok-settled.json: 1001 settled sent from its refetch, bill 2002 deleted; the two outcome requests', async () => {
    checkWorld({ pending: pendingOf(due(), due({ type: 'bill', id: '2002', token: '7' })), outcome: recorded(2) });
    w.books['purchase/1001'] = AFTER();
    w.books['bill/2002'] = DELETED;
    const { call } = await start();
    expect(await call()).toEqual(expected('ok-settled.json'));
    expect(outcomes().map((o) => [o.key, o.result, o.sync_token_after, o.note])).toEqual([
      [K1001, 'sent', '4', null],
      ['quickbooks-write:garden3d:bill:2002:7:1', 'unsettled', null, 'deleted'],
    ]);
    expect(cmds()).toEqual(['pending', 'outcome', 'outcome', 'general pending', 'ping']);
  });

  it('ok-settled-id-mismatch.json: the latest outcome’s id-mismatch first in each entry’s notes', async () => {
    checkWorld({ pending: pendingOf(due({ outcome: { note: 'id-mismatch' } }), due({ id: '1008', token: '8', outcome: { note: 'id-mismatch' } })), outcome: recorded(2) });
    w.books['purchase/1008'] = DELETED;
    const { call } = await start();
    expect(await call()).toEqual(expected('ok-settled-id-mismatch.json'));
  });

  it('sweep-settled.json: the settled lines on a later row’s answer', async () => {
    checkWorld({ pending: pendingOf(due(), due({ type: 'bill', id: '2002', token: '7' })), outcome: recorded(2) });
    w.books['purchase/1001'] = AFTER();
    w.books['bill/2002'] = DELETED;
    copyFileSync(fakePath('sweep-stamp/stale.json'), w.stampPath);
    const { call } = await start();
    expect(await call()).toEqual(expected('sweep-settled.json'));
  });

  it('stacks-auth-settled.json: the token refused after the settle’s refetch (preferences 401, the forced get 403) keeps the entry', async () => {
    checkWorld({ pending: pendingOf(due()), outcome: recorded(1) });
    const moved = AFTER();
    moved.Purchase.SyncToken = '5';
    w.books['purchase/1001'] = moved;
    w.books.preferences = { answer: { status: 401, body: '{}' } };
    rig.stacks = stacksFake({ sequence: ['200-garden3d.json', '403.json'] });
    const { call } = await start();
    expect(await call()).toEqual(expected('stacks-auth-settled.json'));
    expect(outcomes().map((o) => [o.result, o.note])).toEqual([['sent', 'edited-since']]);
  });

  it('unknown.json (A1.6 in process): a due refetch answering 500 stays unknown; no entry, no outcome asked', async () => {
    checkWorld({ pending: pendingOf(due()) });
    w.books['purchase/1001'] = [fail500, fixture('fetched/purchase-1001.json')];
    const { call } = await start();
    expect(await call()).toEqual(UNKNOWN);
    expect(outcomes()).toEqual([]);
    expect(refetches('1001')).toBe(2);
  });
});

describe('A1.8-A1.12, A1.2b, A2.13: settling in process', () => {
  it('A1.8: six due → five refetches and five entries; the sixth never fetched', async () => {
    const ids = ['7000', '7001', '7002', '7003', '7004', '7005'];
    checkWorld({ pending: pendingOf(...ids.map((id) => due({ id, outcome: null }))), outcome: recorded(5) });
    const { call } = await start();
    expect(await call()).toEqual(okWith(ids.slice(0, 5).map((id) => ({ receipt: keyOf(id), outcome: 'unsettled', notes: ['deleted'] }))));
    expect(ids.map(refetches)).toEqual([1, 1, 1, 1, 1, 0]);
    expect(outcomes()).toHaveLength(5);
  });

  it.each([
    [599_999, 'waits: no entry, no outcome, no refetch, not write:unknown', expected('ok.json'), 0],
    [600_000, 'is settled', okWith([{ receipt: keyOf('9001'), outcome: 'unsettled', notes: ['deleted'] }]), 1],
  ] as const)('A1.9: an attempt %d ms old %s', async (age, _label, answer, fetched) => {
    checkWorld({ pending: pendingOf(due({ id: '9001', outcome: null, at: new Date(STAMP_NOW - age).toISOString() })), outcome: recorded(1) });
    const { call } = await start();
    expect(await call()).toEqual(answer);
    expect(refetches('9001')).toBe(fetched);
    expect(outcomes()).toHaveLength(fetched);
  });

  it('A1.10: the first outcome not recorded → both entries, the second still settled, write:receipt-failed (settle) with both lines', async () => {
    checkWorld({ pending: pendingOf(due({ id: '9001' }), due({ id: '9002' })), outcome: [NOT_RECORDED, RECORDED] });
    const { call } = await start();
    expect(await call()).toEqual(withSettled(RECEIPT_SETTLE, `${keyOf('9001')} unsettled deleted`, `${keyOf('9002')} unsettled deleted`));
    expect(outcomes().map((o) => o.key)).toEqual([keyOf('9001'), keyOf('9002')]);
  });

  const otherCompany = (): Json => JSON.parse(JSON.stringify(due({ id: '9001' })).split('garden3d').join('usb-club'));
  const sentLatest = (): Json => {
    const e = due({ id: '9001' });
    Object.assign(e.outcome, { result: 'sent', sync_token_after: '4' });
    return e;
  };
  const keyUnlike = (): Json => ({ ...due({ id: '9001' }), key: keyOf('9001', '3', 2) });
  it.each([
    ['{ ok: false }', [{ answer: { ok: false } }]],
    ['a killed command', [{ misbehave: 'exit 1' }]],
    ['no JSON', [{ misbehave: 'no-json' }]],
    ['an extra key', [{ answer: { ok: true, intents: [due({ id: '9001' })], x: 1 } }]],
    ['an entry of another company', pendingOf(otherCompany())],
    ['an entry whose outcome is sent', pendingOf(sentLatest())],
    ['a key unlike its intent’s', pendingOf(keyUnlike())],
    ['two entries with one key (D12)', pendingOf(due({ id: '9001' }), due({ id: '9001' }))],
  ])('A1.11: pending with %s → write:receipt-failed (pending), no refetch, no outcome', async (_label, pending) => {
    checkWorld({ pending });
    const { call } = await start();
    expect(await call()).toEqual(RECEIPT_PENDING);
    expect(refetches('9001')).toBe(0);
    expect(outcomes()).toEqual([]);
  });

  it('A1.12: a settled sent-diff deletes the switch: write:disabled with its line', async () => {
    checkWorld({ pending: pendingOf(due()), outcome: recorded(1) });
    const diff = AFTER();
    diff.Purchase.TotalAmt = 121;
    w.books['purchase/1001'] = diff;
    const { call } = await start();
    expect(existsSync(w.switchPath)).toBe(true);
    expect(await call()).toEqual(withSettled(expected('disabled.json'), `${K1001} sent-diff`));
    expect(existsSync(w.switchPath)).toBe(false);
    expect(outcomes().map((o) => [o.result, o.diff])).toEqual([['sent-diff', ['TotalAmt']]]);
  });

  it('A1.2b: two due attempts on one SyncToken: the older sent from the one refetch, the newer failed with none (D13)', async () => {
    checkWorld({ pending: pendingOf(due({ n: 1 }), due({ n: 2 })), outcome: recorded(2) });
    w.books['purchase/1001'] = AFTER();
    const { call } = await start();
    expect(await call()).toEqual(okWith([
      { receipt: keyOf('1001', '3', 1), outcome: 'sent', notes: [] },
      { receipt: keyOf('1001', '3', 2), outcome: 'failed', notes: [] },
    ]));
    expect(outcomes().map((o) => [o.key, o.result])).toEqual([
      [keyOf('1001', '3', 1), 'sent'],
      [keyOf('1001', '3', 2), 'failed'],
    ]);
    // One refetch, then the subject's own fetch.
    expect(refetches('1001')).toBe(2);
  });

  it('A1.2b: D13 acts on settle’s answer when its outcome wasn’t recorded too', async () => {
    checkWorld({ pending: pendingOf(due({ n: 1 }), due({ n: 2 })), outcome: [NOT_RECORDED, RECORDED] });
    w.books['purchase/1001'] = AFTER();
    const { call } = await start();
    expect(await call()).toEqual(withSettled(RECEIPT_SETTLE, `${keyOf('1001', '3', 1)} sent`, `${keyOf('1001', '3', 2)} failed`));
    expect(refetches('1001')).toBe(2);
  });

  it('A1.2b: the older settling unsettled (moved without the after values) leaves the newer refetched and settled by itself', async () => {
    checkWorld({ pending: pendingOf(due({ n: 1 }), due({ n: 2 })), outcome: recorded(2) });
    const moved = fixture('fetched/purchase-1001.json');
    moved.Purchase.SyncToken = '4';
    w.books['purchase/1001'] = moved;
    const { call } = await start();
    expect(await call()).toEqual(okWith([
      { receipt: keyOf('1001', '3', 1), outcome: 'unsettled', notes: [] },
      { receipt: keyOf('1001', '3', 2), outcome: 'unsettled', notes: [] },
    ]));
    expect(outcomes().map((o) => [o.key, o.result])).toEqual([
      [keyOf('1001', '3', 1), 'unsettled'],
      [keyOf('1001', '3', 2), 'unsettled'],
    ]);
    // Two refetches, then the subject's own fetch.
    expect(refetches('1001')).toBe(3);
  });

  const recent = (): { at: string } => ({ at: new Date(STAMP_NOW - 60_000).toISOString() });
  it.each([
    ['another id at the same type and SyncToken (9003 at 3)', due({ id: '9003', n: 1 }), { receipt: keyOf('9003'), outcome: 'unsettled', notes: ['deleted'] }, 'purchase/9003', 1],
    ['a bill with the same id and SyncToken (bill 1001 at 3)', due({ type: 'bill', n: 1 }), { receipt: 'quickbooks-write:garden3d:bill:1001:3:1', outcome: 'unsettled', notes: ['deleted'] }, 'bill/1001', 1],
    ['the same transaction at another SyncToken (1001 at 2)', due({ token: '2', n: 1 }), { receipt: keyOf('1001', '2'), outcome: 'sent', notes: ['edited-since'] }, 'purchase/1001', 3],
  ] as const)('D13’s mark is the type, id and SyncToken: after 1001 at 3 settles sent, %s is refetched and settled by itself (TG1)', async (_label, other, entry, path, gets) => {
    checkWorld({ pending: pendingOf(due({ n: 1 }), other), outcome: recorded(2) });
    w.books['purchase/1001'] = AFTER();
    const { call } = await start();
    expect(await call()).toEqual(okWith([{ receipt: K1001, outcome: 'sent', notes: [] }, entry]));
    // Its own refetch (with 1001's refetch and the subject's fetch when it is purchase 1001: task-4-2 TH1).
    expect(rig.qbo().filter((q) => q === `GET ${path}`).length).toBe(gets);
  });

  it('D13 after a settled sent-diff: the newer on that SyncToken failed with no refetch (TG2)', async () => {
    checkWorld({ pending: pendingOf(due({ n: 1 }), due({ n: 2 })), outcome: recorded(2) });
    const diff = AFTER();
    diff.Purchase.TotalAmt = 121;
    w.books['purchase/1001'] = diff;
    const { call } = await start();
    expect(await call()).toEqual(withSettled(expected('disabled.json'), `${keyOf('1001', '3', 1)} sent-diff`, `${keyOf('1001', '3', 2)} failed`));
    // One refetch, then the subject's own fetch.
    expect(refetches('1001')).toBe(2);
  });

  it('no D13 mark after a settled failed: the newer on that SyncToken is refetched by itself (TG2)', async () => {
    checkWorld({ pending: pendingOf(due({ n: 1 }), due({ n: 2 })), outcome: recorded(2) });
    const { call } = await start();
    expect(await call()).toEqual(okWith([
      { receipt: keyOf('1001', '3', 1), outcome: 'failed', notes: [] },
      { receipt: keyOf('1001', '3', 2), outcome: 'failed', notes: [] },
    ]));
    // Two refetches (each at SyncToken 3: row 7), then the subject's own fetch.
    expect(refetches('1001')).toBe(3);
  });

  it('a due attempt after one that waits and one that stays is still settled (TG3)', async () => {
    checkWorld({ pending: pendingOf(due({ id: '9004', outcome: recent() }), due({ id: '9002' }), due({ id: '9001' })), outcome: recorded(1) });
    w.books['purchase/9002'] = fail500;
    const { call } = await start();
    expect(await call()).toEqual(withSettled(UNKNOWN, `${keyOf('9001')} unsettled deleted`));
    expect([refetches('9004'), refetches('9002'), refetches('9001')]).toEqual([0, 1, 1]);
  });

  it('the cap is on the list, not the settles: a waiting attempt among the first five leaves the sixth unfetched (TG4)', async () => {
    const ids = ['7001', '7002', '7003', '7004', '7005'];
    checkWorld({ pending: pendingOf(due({ id: '9004', outcome: recent() }), ...ids.map((id) => due({ id, outcome: null }))), outcome: recorded(4) });
    const { call } = await start();
    expect(await call()).toEqual(okWith(ids.slice(0, 4).map((id) => ({ receipt: keyOf(id), outcome: 'unsettled', notes: ['deleted'] }))));
    expect(refetches('7005')).toBe(0);
  });

  it('a D13-marked attempt under 10 minutes old still waits: no entry, no outcome (TG5)', async () => {
    checkWorld({ pending: pendingOf(due({ n: 1 }), due({ n: 2, outcome: recent() })), outcome: recorded(2) });
    w.books['purchase/1001'] = AFTER();
    const { call } = await start();
    expect(await call()).toEqual(okWith([{ receipt: K1001, outcome: 'sent', notes: [] }]));
    expect(outcomes().map((o) => o.key)).toEqual([K1001]);
  });

  it('A1.2 in process: superseded_ahead 0 → failed with no refetch before the subject’s own fetch', async () => {
    checkWorld({ pending: pendingOf(due({ ahead: 0 })), outcome: recorded(1) });
    const { call } = await start();
    expect(await call()).toEqual(okWith([{ receipt: K1001, outcome: 'failed', notes: [] }]));
    expect(refetches('1001')).toBe(1);
  });

  it('A2.13: after one settle, a dry seam that throws → fork-error with 286’s text and that settled line (D7)', async () => {
    checkWorld({ pending: pendingOf(due({ id: '9001' })), outcome: recorded(1) });
    const { call } = await start({
      dry: (() => {
        throw new Error('seam');
      }) as any,
    });
    expect(await call()).toEqual(withSettled(FORK, `${keyOf('9001')} unsettled deleted`));
  });

  it('settle false: no pending, no refetch, no outcome; ping still asked', async () => {
    checkWorld({ pending: pendingOf(due({ id: '9001' })), outcome: recorded(1) });
    const { call } = await start();
    expect(await call({ settle: false })).toEqual(expected('ok.json'));
    expect(cmds()).toEqual(['ping']);
    expect(refetches('9001')).toBe(0);
  });

  it('D3: a prepare that fails makes the refetch failed (row 11 kept) and answers its reason at row 1 when preferences need it', async () => {
    checkWorld({ pending: pendingOf(due({ id: '9001' })) });
    w.books[`companyinfo/${REALM}`] = fail500;
    const { call } = await start();
    expect(text(await call())).toMatch(/^reason: http-500\n/);
    expect(rig.qbo()).toEqual([`GET companyinfo/${REALM}`]);
    expect(cmds()).toEqual(['pending']);
  });
});

/** Row 2 by the settle (its outcome not recorded) and row 11 (a due refetch failing), each on attempt 9002, apart from the subject. */
const SETTLE_ROWS = {
  '2 pending': { opts: { pending: [{ answer: { ok: false } }] }, answer: RECEIPT_PENDING },
  '2 settle': { opts: { pending: pendingOf(due({ id: '9002' })), outcome: [NOT_RECORDED] }, answer: withSettled(RECEIPT_SETTLE, `${keyOf('9002')} unsettled deleted`) },
  '11': { opts: { pending: pendingOf(due({ id: '9002' })) }, answer: UNKNOWN, make: (x: World) => void (x.books['purchase/9002'] = fail500) },
} as Record<string, { opts: Parameters<typeof checkWorld>[0]; answer: Json; make?: (x: World) => void }>;

describe('A2.9 and A2.10: the settle rows', () => {
  it.each(Object.keys(SETTLE_ROWS))('the switch absent with row %s failing → that row', async (name) => {
    const r = SETTLE_ROWS[name];
    checkWorld({ ...r.opts, switchOn: false });
    r.make?.(w);
    const { call } = await start();
    expect(await call()).toEqual(r.answer);
  });
  it('1+2: preferences 500 with pending failing → http-500', async () => {
    checkWorld({ pending: [{ answer: { ok: false } }] });
    w.books.preferences = fail500;
    const { call } = await start();
    expect(await call()).toEqual(HTTP_500);
  });
  it('2+11 (the settle’s outcome failing and another attempt staying) → receipt-failed', async () => {
    checkWorld({ pending: pendingOf(due({ id: '9001' }), due({ id: '9002' })), outcome: [NOT_RECORDED] });
    w.books['purchase/9002'] = fail500;
    const { call } = await start();
    expect(await call()).toEqual(withSettled(RECEIPT_SETTLE, `${keyOf('9001')} unsettled deleted`));
  });
  it('4+11: the close date and an attempt staying → closed', async () => {
    checkWorld({ pending: pendingOf(due({ id: '9002' })) });
    w.books['purchase/9002'] = fail500;
    ROWS['4'](w);
    const { call } = await start();
    expect(await call()).toEqual(ROW_ANSWER['4']);
  });
  it.each(Object.keys(FRESH))('%s with 11 → that row', async (name) => {
    checkWorld({ pending: pendingOf(due({ id: '9002' })) });
    w.books['purchase/9002'] = fail500;
    const kit = FRESH[name].make(w) ?? {};
    const { call } = await start(kit);
    expect(await call()).toEqual(answerOf(name));
  });
  it('11+12: an attempt staying with the switch absent → write:unknown', async () => {
    checkWorld({ pending: pendingOf(due({ id: '9002' })), switchOn: false });
    w.books['purchase/9002'] = fail500;
    const { call } = await start();
    expect(await call()).toEqual(UNKNOWN);
  });
});

describe('A2.14: the wiring', () => {
  it('write mode lists the real tool with §13’s schema and description; the stub is gone', async () => {
    checkWorld();
    const { client, mode } = await start();
    const tool = (await client.listTools()).tools.find((t) => t.name === CHECK)!;
    expect(tool.description).toBe("Run the write path's checks for a company without changing anything (the daily check's dry run).");
    expect((tool.inputSchema.properties as any).params).toMatchObject({ type: 'object', properties: { settle: { type: 'boolean', default: true } }, additionalProperties: false });
    expect(mode.tools.find((t) => t.name === CHECK)!.handler.toString()).not.toContain('not built yet');
    expect(existsSync(fakePath('../../src/write/stubs.ts'))).toBe(false);
  });
});
