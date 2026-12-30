// Sanctuary Computer (quickbooks-mcp-293): the write server started as the entry starts it (writeMode, 291's secureStart with its rules,
// then startWriteServer), over the socket trap and the stub network, with an in-memory MCP client. Its hooks are the importing file's.
// Changed by Sanctuary Computer (quickbooks-mcp-294): `start` takes the kit's deps and hands them to writeMode (or, with `production`, no
// deps anywhere: A3.5); the Stacks fake is the rig's to set; a request may be made to time out or reset (`fail`); `world` lays out one test's
// switch file, sweep stamp, fake receipt command and books in a temp directory the rig removes, pass or fail; and A3.4's token collector
// runs after each test: no known token in any result, logged receipt request or stderr line, and no Stacks token in a logged env.
// Changed by Sanctuary Computer (quickbooks-mcp-433): `contractEntity` and `testFamilies`, general entities built from contract 1.4's
// entities.json for the tests alone, and a world's `onQuery`, which answers its queries. With `general`, a world's receipt command is the general fake (445), its requests collected too.
// `generalWorld` is a world every contract 1.4 tool call passes in, up to its send.
import { afterAll, afterEach, beforeEach, expect, jest } from '@jest/globals';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import https from 'https';
import { tmpdir } from 'os';
import { join } from 'path';
import { z } from 'zod';
import { trapNetwork } from '../fakes/no-network.js';
import { installStubNetwork, type StubAnswer, type StubCall } from '../fakes/stub-network.js';
import { stacksFake } from '../fakes/stacks-token.js';
import { companyInfos, fakePath, fixtureToken, NOW, QBO_HOST, REALMS, STACKS_KEY, testEnv } from '../helpers/server.js';
import { startWriteServer, type WriteTool } from '../../src/allowlist.js';
import { guardedAxios, secureStart } from '../../src/http-guard.js';
import { runInCall, setCallToken } from '../../src/clients/call-context.js';
import type { WriteRuntime } from '../../src/helpers/register-tool.js';
import { CONTRACT_ENTITIES, type GeneralEntityDef, type GeneralFamilies, type StrictObject } from '../../src/write/general/family.js';
import type { QboWriteParams } from '../../src/write/general/tool.js';
import type { WriteKit } from '../../src/write/kit.js';
import { writeMode, type WriteMode } from '../../src/write/mode.js';
import { byId, fixture, type Json } from './derive.js';
import { generalFake, type GeneralLogged, type GeneralScript } from './general/receipt-rig.js';
import { receiptFake, type FakeScript } from './receipt-fake.js';

/** The four keys, in contract §3's order, each with a value of its own. */
export const WRITE_KEYS: Record<string, string> = {
  QBO_WRITE_RECEIPT_CMD: 'node receipt.mjs',
  QBO_WRITE_SWITCH: '/nowhere/switch',
  QBO_WRITE_LEDGER: '/nowhere/writes.jsonl',
  QBO_WRITE_SWEEP_STAMP: '/nowhere/stamp',
};
export const writeEnv = (over: Record<string, string | undefined> = {}) => testEnv({ QBO_MODE: 'write', ...WRITE_KEYS, ...over });

/** The sweep-stamp/ fixtures' clock: clean.json is 10 minutes old at it. */
export const STAMP_NOW = Date.parse('2026-11-18T15:00:00.000Z');
/** NOTION_API_KEY in a world's env, built at runtime (no secret-shaped literal); A3.4 looks for it outside the env. */
export const NOTION_KEY = ['notion', 'test', 'key', 'value'].join('-');

/** Interceptors on the guarded instance: a runtime that is open holds two. */
export const interceptorCount = (): number => {
  const { request, response } = guardedAxios().interceptors as any;
  return [...request.handlers, ...response.handlers].filter((h: unknown) => h !== null).length;
};

export type WriteServer = { mode: WriteMode; runtime: WriteRuntime; client: Client };
/** A request's own failure in place of its answer: nothing within the transport's limit, or a reset connection. */
export type Failing = 'timeout' | 'reset' | undefined;
type ReceiptFake = ReturnType<typeof receiptFake>;
/** A GET's answer in the books: a body (200), or a whole answer. */
export type Book = Json | { answer: StubAnswer };

/** The path under the company's realm, without its query: `purchase/1001`, `companyinfo/<realm>`. */
export const qboPath = (call: StubCall): string => /^\/v3\/company\/[0-9]+\/([^?]*)/.exec(call.path ?? '')?.[1] ?? '';

export function writeRig() {
  const trap = trapNetwork();
  const net = installStubNetwork((call) => (call.hostname === QBO_HOST ? rig.answer(call) : rig.stacks.handler(call)));
  // Under the backstop's wrap, over the stub's request: a request made to time out fires its transport's limit at once; a reset fails it.
  const stubRequest = https.request as any;
  (https as any).request = (...args: unknown[]) => {
    const req = stubRequest(...args);
    const failing = rig.fail(net.calls.at(-1)!);
    if (failing === undefined) return req;
    let expire: () => void = () => undefined;
    req.setTimeout = (_ms: number, onTimeout: () => void) => ((expire = onTimeout), req);
    req.end = (chunk: unknown) => {
      if (chunk !== undefined && chunk !== null && typeof chunk !== 'function') req.write(chunk);
      queueMicrotask(() => (failing === 'timeout' ? expire() : req.destroy(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }))));
      return req;
    };
    return req;
  };
  const undo: Array<() => unknown> = [];
  const fakes: ReceiptFake[] = [];
  /** Each fake's log, kept as it is done, so the collector reads it whichever afterEach runs first. */
  const kept = new Map<ReceiptFake, ReturnType<ReceiptFake['log']>>();
  /** The general fakes, and what they were asked by the last call's end: their own afterEach removes their logs before the collector. */
  const generals: ReturnType<typeof generalFake>[] = [];
  let asked: GeneralLogged[] = [];
  let stderr: ReturnType<typeof jest.spyOn> | undefined;
  const rig = {
    net,
    stacks: stacksFake(),
    answer: ((): StubAnswer => ({ status: 200 })) as (call: StubCall) => StubAnswer | Promise<StubAnswer>,
    fail: ((): Failing => undefined) as (call: StubCall) => Failing,
    /** Every result a started server's client got, for the collector. */
    results: [] as unknown[],
    /** Tokens a test adds to A3.4's known ones (a forced get's new token). */
    tokens: [] as string[],
    posts: (): StubCall[] => net.calls.filter((c) => c.method === 'POST'),
    /** QuickBooks requests, as `METHOD path` with the realm and query left out. */
    qbo: (): string[] => net.calls.filter((c) => c.hostname === QBO_HOST).map((c) => `${c.method} ${qboPath(c)}`),
    /** secureStart alone: read mode's when no rules are given. */
    secure(env: Record<string, string | undefined>, mode?: WriteMode): void {
      const restore = mode === undefined ? secureStart(env as NodeJS.ProcessEnv, []) : secureStart(env as NodeJS.ProcessEnv, [], { extraRules: mode.extraRules });
      undo.push(restore);
    },
    onStop(fn: () => unknown): void {
      undo.push(fn);
    },
    /** A fake receipt command the collector reads after the test. */
    receipt(script: FakeScript = {}): ReceiptFake {
      const fake = receiptFake(script);
      const done = fake.done;
      fake.done = () => {
        kept.set(fake, fake.log());
        done();
      };
      fakes.push(fake);
      return fake;
    },
    /** The general fake, the same. */
    generalReceipt(...args: Parameters<typeof generalFake>): ReturnType<typeof generalFake> {
      const fake = generalFake(...args);
      generals.push(fake);
      return fake;
    },
    /**
     * Starts the write server. `kit` and `families` go to writeMode (a `mode` given is used as it is); `production` passes no deps at all, to writeMode
     * or to startWriteServer, as src/index.ts does (A3.5).
     */
    async start(opts: { env?: Record<string, string | undefined>; tools?: readonly WriteTool[]; mode?: WriteMode; kit?: Partial<WriteKit>; families?: GeneralFamilies; production?: boolean } = {}): Promise<WriteServer> {
      const env = opts.env ?? writeEnv();
      const mode = opts.mode ?? (opts.production === true ? writeMode() : writeMode(opts.kit, opts.families));
      rig.secure(env, mode);
      const server = new McpServer({ name: 'write-rig', version: '0.0.0' }, { capabilities: { tools: {} } });
      const tools = opts.tools ?? mode.tools;
      const runtime = opts.production === true ? startWriteServer(env, server, tools, {}, mode.listed) : startWriteServer(env, server, tools, { now: () => NOW }, mode.listed);
      rig.onStop(() => runtime.close());
      const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
      await server.connect(serverSide);
      const client = new Client({ name: 'write-rig-client', version: '0.0.0' });
      await client.connect(clientSide);
      const callTool = client.callTool.bind(client);
      client.callTool = (async (...args: Parameters<Client['callTool']>) => {
        const result = await callTool(...args);
        rig.results.push(result);
        asked = generals.flatMap((fake) => fake.log());
        return result;
      }) as Client['callTool'];
      rig.onStop(async () => {
        await client.close();
        await server.close();
      });
      return { mode, runtime, client };
    },
    async stop(): Promise<void> {
      while (undo.length > 0) await undo.pop()!();
    },
    /** Runs `fn` as a tool call that holds its company's fake token. */
    inCall: <T>(fn: () => Promise<T>, company = 'garden3d'): Promise<T> =>
      runInCall(company, () => {
        setCallToken(fixtureToken(company), REALMS[company]);
        return fn();
      }),
  };
  /** A3.4: the known tokens appear in no result, receipt request or stderr line; the Stacks ones in no logged env either. */
  function collect(): void {
    const stacksTokens = [...Object.keys(REALMS).map(fixtureToken), STACKS_KEY, ...rig.tokens];
    const all = [...stacksTokens, NOTION_KEY];
    const logged = fakes.flatMap((fake) => [...(kept.get(fake) ?? []), ...fake.log()]);
    const texts: Array<[string, string]> = [
      ...rig.results.map((r): [string, string] => ['result', JSON.stringify(r)]),
      ...[...logged, ...asked].map((l): [string, string] => ['request', JSON.stringify(l.request)]),
      ...(stderr?.mock.calls ?? []).map((c: unknown[]): [string, string] => ['stderr', String(c[0])]),
    ];
    const leaks = texts.flatMap(([where, text]) => all.filter((token) => text.includes(token)).map((token) => `${where} holds ${token}`));
    for (const { env } of logged) for (const token of stacksTokens) if (JSON.stringify(env).includes(token)) leaks.push(`env holds ${token}`);
    expect(leaks).toEqual([]);
  }
  beforeEach(() => {
    stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    rig.answer = () => ({ status: 200 });
    rig.fail = () => undefined;
    rig.stacks = stacksFake();
    rig.results = [];
    rig.tokens = [];
    fakes.length = 0;
    generals.length = 0;
    asked = [];
    kept.clear();
    net.calls.length = 0;
  });
  afterEach(async () => {
    try {
      collect();
    } finally {
      await rig.stop();
      jest.restoreAllMocks();
    }
    expect(trap.reached).toEqual([]);
  });
  afterAll(() => {
    (https as any).request = stubRequest;
    net.restore();
    trap.restore();
  });
  return rig;
}

export type Rig = ReturnType<typeof writeRig>;

/**
 * One test's write world: a temp directory (removed by the rig after the test, pass or fail) holding the switch file and a copy of
 * sweep-stamp/clean.json; a fake receipt command with `script`, or the general one with `general`; the books every GET is answered from (297's purchase 1001, bill 2001,
 * preferences, accounts and classes, and each company's companyinfo); `post` answers the update. `start` starts the server on the
 * world's env with the wall clock at the stamps' 15:00:00.000Z.
 */
export function world(rig: Rig, script: FakeScript = {}, opts: { switchOn?: boolean; general?: GeneralScript } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'qbo-write-world-'));
  rig.onStop(() => rmSync(dir, { recursive: true, force: true }));
  const switchPath = join(dir, 'write-enabled');
  const stampPath = join(dir, 'job-sweep.json');
  if (opts.switchOn !== false) writeFileSync(switchPath, '');
  copyFileSync(fakePath('sweep-stamp/clean.json'), stampPath);
  const fake = rig.receipt(script);
  const general = rig.generalReceipt(opts.general);
  const books: Record<string, Book> = { preferences: fixture('preferences/book-close-date.json'), 'purchase/1001': fixture('fetched/purchase-1001.json'), 'bill/2001': fixture('fetched/bill-2001.json') };
  for (const [id, body] of byId('accounts')) books[`account/${id}`] = body;
  for (const [id, body] of byId('classes')) books[`class/${id}`] = body;
  for (const [realm, info] of Object.entries(companyInfos())) books[`companyinfo/${realm}`] = { CompanyInfo: info, time: '2026-11-18T00:00:00.000Z' };
  const w = {
    dir,
    switchPath,
    stampPath,
    fake,
    general,
    books,
    env: writeEnv({ QBO_WRITE_RECEIPT_CMD: (opts.general === undefined ? fake : general).cmd, QBO_WRITE_SWITCH: switchPath, QBO_WRITE_LEDGER: join(dir, 'writes.jsonl'), QBO_WRITE_SWEEP_STAMP: stampPath, NOTION_API_KEY: NOTION_KEY }),
    /** QuickBooks' answer to each POST; a 200 `{}` unless set. */
    post: ((): StubAnswer => ({ status: 200 })) as (call: StubCall, n: number) => StubAnswer | Promise<StubAnswer>,
    /** Run before a GET is answered from the books (a test's hook: delete the switch, move a clock). */
    onGet: ((): void => undefined) as (path: string, call: StubCall) => void,
    /** QuickBooks' answer to a query's statement; no rows unless set. */
    onQuery: ((): Book => ({ QueryResponse: {} })) as (statement: string) => Book,
    start: (kit: Partial<WriteKit> = {}, more: { tools?: readonly WriteTool[]; mode?: WriteMode; families?: GeneralFamilies } = {}) => rig.start({ env: w.env, kit: { wall: () => STAMP_NOW, ...kit }, ...more }),
  };
  let posts = 0;
  rig.answer = (call) => {
    if (call.method === 'POST') return w.post(call, posts++);
    const path = qboPath(call);
    w.onGet(path, call);
    const book = path === 'query' ? w.onQuery(new URL(call.path!, `https://${QBO_HOST}`).searchParams.get('query')!) : books[path];
    if (book === undefined) return { status: 404, body: JSON.stringify(fixture('faults/get-missing.json')) };
    return 'answer' in book ? (book.answer as StubAnswer) : { status: 200, body: JSON.stringify(book) };
  };
  return w;
}
export type World = ReturnType<typeof world>;

/** A stored answer's whole stub answer, from a transactions/answers/ file (its body as JSON text), with headers. */
export const stubOf = (file: Json, headers: Record<string, string> = {}): StubAnswer => ({
  status: file.status,
  headers,
  body: typeof file.body === 'string' ? file.body : JSON.stringify(file.body),
});

type Fields = Record<string, string>;
type ContractEntity = {
  entity: string;
  family: 'list' | 'money';
  create: Fields;
  update: Fields;
  create_required: string[];
  update_form: GeneralEntityDef['updateForm'];
  compare: GeneralEntityDef['compare'];
};
const CONTRACT = JSON.parse(readFileSync(fakePath('general/entities.json'), 'utf8')) as { $types: Record<string, Fields>; entities: ContractEntity[] };

/** entities.json's type of one field, as zod; a trailing `?` makes it optional. */
function typeOf(form: string): z.ZodType {
  if (form.endsWith('?')) return typeOf(form.slice(0, -1)).optional();
  if (form.endsWith('[]')) return z.array(typeOf(form.slice(0, -2)));
  if (form.startsWith('(')) return z.union(form.slice(1, -1).split(' | ').map(typeOf) as [z.ZodType, z.ZodType]);
  if (form.startsWith('enum(')) return z.enum(form.slice(5, -1).split('|') as [string, ...string[]]);
  if (['string', 'date', 'datetime'].includes(form)) return z.string();
  if (form === 'number') return z.number();
  if (form === 'boolean') return z.boolean();
  if (form === 'ref') return z.strictObject({ value: z.string(), name: z.string().optional() });
  const fields = CONTRACT.$types[form];
  if (fields === undefined) throw new Error(`entities.json has no type ${form}`);
  return z.strictObject(Object.fromEntries(Object.entries(fields).filter(([key]) => key !== '$path').map(([key, type]) => [key, typeOf(type)])));
}

/** A general entity as entities.json has it, every field optional; its build step sends the call's fields, and an Item update's `include`, unless one is given. */
export function contractEntity(
  name: string,
  build: GeneralEntityDef['build'] = async ({ op, fields }) => ({ ok: true, fields, query: Object.fromEntries(name === 'Item' && op === 'update' ? [['include', 'donotupdateaccountontxns']] : []) }),
): GeneralEntityDef {
  const row = CONTRACT.entities.find(({ entity }) => entity === name);
  if (row === undefined) throw new Error(`entities.json has no ${name}`);
  const fields = Object.entries({ ...row.create, ...row.update }).map(([key, type]) => [key, typeOf(type.replace(/\??$/, '?'))]);
  return {
    entity: name,
    family: row.family,
    schema: z.strictObject({ entity: z.enum([name]), ...Object.fromEntries(fields) }) as StrictObject,
    createRequired: row.create_required,
    updateForm: row.update_form,
    compare: row.compare,
    stepFields: name === 'Account' ? ['SubAccount'] : [],
    build,
  };
}

/** Families holding these entities, each in its own family, in the order given. */
export function testFamilies(...entities: GeneralEntityDef[]): GeneralFamilies {
  const family = (which: 'list' | 'money') => {
    const held = entities.filter((def) => def.family === which);
    return { names: held.map(({ entity }) => entity), entities: held };
  };
  return { list: family('list'), money: family('money'), undo: { names: [], tools: () => [] } };
}

/** A general tool call of contract 1.4's, by its file's name. */
export const generalCall = (name: string): { company: string; params: QboWriteParams } => JSON.parse(readFileSync(fakePath(`general/tool-calls/qbo_write/${name}.json`), 'utf8'));
/** The receipt command's ok answer to this call's intent. */
export const intentOk = ({ record, id, sync_token }: QboWriteParams): { answer: unknown } => ({
  answer: { ok: true, key: `quickbooks-write:garden3d:g:${record.entity.toLowerCase()}:${id ?? 'new'}:${sync_token ?? '0'}:1`, n: 1 },
});
/** The accounts contract 1.4's calls name, by type and subtype. */
const ACCOUNTS: Record<string, [string, string]> = {
  '35': ['Bank', 'Checking'],
  '36': ['Credit Card', 'CreditCard'],
  '37': ['Bank', 'Savings'],
  '40': ['Income', 'ServiceFeeIncome'],
  '77': ['Expense', 'OfficeGeneralAdministrativeExpenses'],
  '84': ['Expense', 'Travel'],
};
const DATED = { TxnDate: '2026-12-01' };
const accountLine = { Id: '1', DetailType: 'AccountBasedExpenseLineDetail', Amount: 42, AccountBasedExpenseLineDetail: { AccountRef: { value: '77', name: 'Office' } } };
/** The records they update, as QuickBooks holds them, at the version each call gives. */
const STORED: Record<string, Json> = {
  Vendor: { Id: '5101', SyncToken: '2', DisplayName: 'Fixture Vendor', Active: true, Balance: 0 },
  Customer: { Id: '5201', SyncToken: '4', DisplayName: 'Fixture Customer', CompanyName: 'Fixture Customer Co', Active: true, Balance: 0 },
  Account: { Id: '5301', SyncToken: '1', Name: 'Fixture Clearing', AccountType: 'Other Current Asset', AccountSubType: 'OtherCurrentAssets', Active: true, CurrentBalance: 0 },
  Class: { Id: '5401', SyncToken: '0', Name: 'Fixture Class', Active: true },
  Item: { Id: '5501', SyncToken: '3', Name: 'Fixture Service', Type: 'Service', IncomeAccountRef: { value: '40', name: 'Income' }, Active: true },
  Purchase: { Id: '6101', SyncToken: '5', ...DATED, PaymentType: 'CreditCard', AccountRef: { value: '36', name: 'Card' }, Line: [accountLine] },
  Bill: { Id: '6201', SyncToken: '1', ...DATED, VendorRef: { value: '5101' }, Balance: 120, Line: [accountLine] },
  BillPayment: {
    Id: '6301',
    SyncToken: '0',
    ...DATED,
    VendorRef: { value: '5101' },
    PayType: 'Check',
    CheckPayment: { BankAccountRef: { value: '35' } },
    TotalAmt: 120,
    Line: [{ Amount: 120, LinkedTxn: [{ TxnId: '6201', TxnType: 'Bill' }] }],
  },
  JournalEntry: { Id: '6401', SyncToken: '2', ...DATED, Line: [{ Id: '0', DetailType: 'JournalEntryLineDetail', Amount: 50, JournalEntryLineDetail: { PostingType: 'Debit', AccountRef: { value: '77' } } }] },
  Transfer: { Id: '6501', SyncToken: '0', ...DATED, FromAccountRef: { value: '35' }, ToAccountRef: { value: '37' }, Amount: 300 },
  Deposit: { Id: '6601', SyncToken: '1', ...DATED, DepositToAccountRef: { value: '35' }, Line: [{ Id: '1', Amount: 75, DepositLineDetail: { AccountRef: { value: '40' } } }] },
  VendorCredit: { Id: '6701', SyncToken: '0', ...DATED, VendorRef: { value: '5102' }, Line: [{ ...accountLine, Amount: 20 }] },
};

/**
 * A world with both switch files there, the books holding what contract 1.4's calls name, and the general receipt command answering
 * `script`, with nothing pending and an outcome recorded unless it says. `start` serves every contract entity, those of `defs` in place of the plain ones. `call` asks `qbo_write`, `cmds` and `gets` are
 * what was asked of the receipt command and of QuickBooks (each company's first read aside), and `intents` the intents.
 */
export function generalWorld(rig: Rig, script: GeneralScript = {}, defs: readonly GeneralEntityDef[] = []) {
  const w = world(rig, {}, { general: { pending: ['pending-empty.json'], outcome: [{ answer: { ok: true, notion: true } }], ...script } });
  const generalPath = join(w.dir, 'general-write-enabled');
  writeFileSync(generalPath, '');
  w.env.QBO_GENERAL_WRITE_SWITCH = generalPath;
  for (const [id, [AccountType, AccountSubType]] of Object.entries(ACCOUNTS)) w.books[`account/${id}`] = { Account: { Id: id, SyncToken: '0', AccountType, AccountSubType } };
  for (const [entity, record] of Object.entries(STORED)) w.books[`${entity.toLowerCase()}/${record.Id}`] = { [entity]: record };
  const entities = CONTRACT_ENTITIES.map((name) => defs.find(({ entity }) => entity === name) ?? contractEntity(name));
  const requests = (): Json[] => w.general.requests() as Json[];
  let server: WriteServer | undefined;
  const g = {
    ...w,
    generalPath,
    entities: new Map(entities.map((def) => [def.entity, def])),
    start: async (kit: Partial<WriteKit> = {}): Promise<WriteServer> => (server = await w.start(kit, { families: testFamilies(...entities) })),
    /** Starts the server on the first call. */
    call: async (params: QboWriteParams, name = 'qbo_write'): Promise<any> => (server ?? (await g.start())).client.callTool({ name, arguments: { company: 'garden3d', params } }),
    /** A change to a stored record, or to what a path answers. */
    edit: (entity: string, over: Json): void => {
      w.books[`${entity.toLowerCase()}/${STORED[entity].Id}`] = { [entity]: { ...STORED[entity], ...over } };
    },
    cmds: (): string[] => requests().map(({ cmd }) => cmd),
    intents: (): Json[] => requests().filter(({ cmd }) => cmd === 'intent'),
    gets: (): string[] => rig.net.calls.filter((c) => c.hostname === QBO_HOST && !qboPath(c).startsWith('companyinfo/')).map(qboPath),
    outcomes: (): Json[] => requests().filter(({ cmd }) => cmd === 'outcome'),
    /** What QuickBooks answers a write it stores: a create's record with the next id, a sparse update's over the one the books hold under its Id,
     * as `edit` left it, and a whole one's as its body alone, what it leaves out cleared (quickbooks-mcp-391); `over` on top. */
    stored: (call: StubCall, over: Json = {}): Json => {
      const entity = CONTRACT_ENTITIES.find((name) => name.toLowerCase() === qboPath(call))!;
      const body = JSON.parse(call.body);
      const answered = (record: Json): Json => ({ [entity]: { ...record, domain: 'QBO', sparse: false, ...over }, time: '2026-11-18T07:00:00.000-08:00' });
      if (body.Id === undefined) return answered({ ...body, Id: String(Number(STORED[entity].Id) + 1), SyncToken: '0' });
      const held = (w.books[`${entity.toLowerCase()}/${body.Id}`] as Json | undefined)?.[entity];
      if (held === undefined) throw new Error(`the rig's books hold no ${entity} ${body.Id} to update`);
      return answered({ ...(body.sparse === true ? held : {}), ...body, SyncToken: String(Number(held.SyncToken) + 1) });
    },
    /** QuickBooks stores every write, with `over` on its record. */
    stores: (over: Json = {}): void => void (w.post = (call) => ({ status: 200, body: JSON.stringify(g.stored(call, over)) })),
    /** The hooks are read from the world itself. */
    set: (over: Partial<Pick<World, 'onGet' | 'onQuery' | 'post'>>): void => void Object.assign(w, over),
  };
  return g;
}
export type GeneralWorld = ReturnType<typeof generalWorld>;
