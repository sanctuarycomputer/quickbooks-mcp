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

jest.setTimeout(30000);
const rig = writeRig();

const REALM = REALMS.garden3d;
const CHECK = 'qbo_write_check';
const PURCHASE_Q = 'select * from Purchase orderby TxnDate desc maxresults 20';
const BILL_Q = 'select * from Bill orderby TxnDate desc maxresults 20';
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
function checkWorld(opts: { switchOn?: boolean; ping?: unknown[] } = {}): World {
  w = world(rig, { pending: ['pending-none.json'], ping: (opts.ping ?? ['ping-ok.json']) as any }, { switchOn: opts.switchOn });
  w.books['query:Purchase'] = purchases();
  w.books['query:Bill'] = bills(...ALL_BILLS);
  for (const row of rowsOf(purchases())) w.books[`purchase/${row.Id}`] ??= { Purchase: row, time: '2026-11-18T09:00:00.000-08:00' };
  const base = rig.answer;
  rig.answer = (call) => {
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
const cmds = (): string[] => w.fake.requests().map((r: any) => r.cmd);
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
    expect(rig.qbo()).toEqual([`GET companyinfo/${REALM}`, 'GET preferences', 'GET query', 'GET purchase/1001', 'GET preferences', 'GET account/77', 'GET account/84', 'GET class/12']);
    const query = rig.net.calls.find((c) => qboPath(c) === 'query')!;
    expect([...new URL(query.path!, 'https://x').searchParams]).toEqual([
      ['query', PURCHASE_Q],
      ['minorversion', '75'],
      ['format', 'json'],
    ]);
    expect(statementsOf()).toEqual([PURCHASE_Q]);
    expect(cmds()).toEqual(['ping']);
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
    expect(statementsOf()).toEqual([PURCHASE_Q, BILL_Q]);
    expect(byIdFetches()).toEqual(['GET bill/2001']);
  });

  it('A2.3: no Purchase passes → the Bill query; 2002 (Stacks_) and 2003 (intercompany) skipped, 2001 taken; the dry request on the bill URL', async () => {
    checkWorld();
    w.books['query:Purchase'] = nonePassing();
    const dry = jest.fn(decideDry);
    const { call } = await start({ dry });
    expect(await call()).toEqual(expected('ok.json'));
    expect(statementsOf()).toEqual([PURCHASE_Q, BILL_Q]);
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
    expect(statementsOf()).toEqual([PURCHASE_Q, BILL_Q]);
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
    expect(cmds()).toEqual([]);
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
    expect(cmds()).toEqual([]);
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
    const { call } = await start({ dry }, (mode) => mode.tools.map((t) => (t.name === CHECK ? writeCheckTool({ sw: mode.sw, kit: mode.kit, guard: () => undefined }) : t)));
    expect(await call()).toEqual(expected('fork-error.json'));
    expect(dry).not.toHaveBeenCalled();
  });

  it('no context kept with ping failing → receipt-failed.json (row 2 above 10)', async () => {
    checkWorld({ ping: [{ answer: { ok: false, reason: 'failed', cause: 'ledger' } }] });
    const { call } = await start({}, (mode) => mode.tools.map((t) => (t.name === CHECK ? writeCheckTool({ sw: mode.sw, kit: mode.kit, guard: () => undefined }) : t)));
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
    expect(cmds()).toEqual([]);
  });
});

describe('A2.7: ping', () => {
  it.each([true, false])('asked once per run, with settle %s', async (settle) => {
    checkWorld();
    const { call } = await start();
    expect(await call({ settle })).toEqual(expected('ok.json'));
    expect(cmds()).toEqual(['ping']);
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
  it.each(STAMP_CASES.flatMap(([f, t]) => [[f, t, true], [f, t, false]] as Array<[string, string, boolean]>))('%s, switch present %s → write:sweep', async (file, free, switchOn) => {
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
  it('4 excludes 5-10: no subject is chosen after it (no query, no by-id fetch)', async () => {
    await pair(() => ROWS['4'](w) ?? {}, ROW_ANSWER['4']);
    expect(statementsOf()).toEqual([]);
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
    expect(cmds()).toEqual([]);
  });
  it('the call’s prepare failing (companyinfo answering 500) is row 1, nothing read after it', async () => {
    checkWorld({ switchOn: false });
    w.books[`companyinfo/${REALM}`] = fail500;
    const { call } = await start();
    expect(text(await call())).toMatch(/^reason: http-500\n/);
    expect(rig.qbo()).toEqual([`GET companyinfo/${REALM}`]);
    expect(cmds()).toEqual([]);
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
