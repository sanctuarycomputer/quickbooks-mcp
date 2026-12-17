// Sanctuary Computer (quickbooks-mcp-433): the reads before a general write (contract 1.4 §24 General order steps 3 to 5, docs/contracts/
// quickbooks.md in Stacksbot), through the guard and the interceptors, over the stub network: what each asks, and what each failure answers.
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { currentCall } from '../../../src/clients/call-context.js';
import type { ReceiptDoor } from '../../../src/write/general-receipt.js';
import { canonicalId, gatherReads, queryAll, readById, readLinked, readPrefs, type ReadContext } from '../../../src/write/general/reads.js';
import { afterWrite, firstRefusal, missingReads, type GeneralWrite, type Reads, type Rec } from '../../../src/write/general/rules/index.js';
import type { WriteMode } from '../../../src/write/mode.js';
import { contractEntity, STAMP_NOW, world, writeRig, type World } from '../write-rig.js';

// Each call runs the receipt command as a child process, slow on a loaded machine.
jest.setTimeout(30000);

const rig = writeRig();
const FAULT = { answer: { status: 500, body: '{}' } };
const ACCOUNTS: Record<string, Rec> = {
  '10': { AccountType: 'Bank', AccountSubType: 'Checking' },
  '77': { AccountType: 'Expense', AccountSubType: 'OfficeGeneralAdministrativeExpenses' },
};
let w: World;
let mode: WriteMode;
let door: ReceiptDoor;
/** Every query's statement, in order. */
let asked: string[];
/** The rows a query answers, by its entity. */
let rows: Record<string, Rec[]>;
const start = async (answers: Parameters<typeof world>[2] = { general: {} }): Promise<void> => {
  await rig.stop(); // a second start in one test replaces the first
  w = world(rig, {}, answers);
  asked = [];
  rows = {};
  w.onQuery = (statement) => {
    asked.push(statement);
    const entity = / from (\w+) /.exec(statement)![1];
    return { QueryResponse: rows[entity] === undefined ? {} : { [entity]: rows[entity], maxResults: rows[entity].length } };
  };
  for (const [id, account] of Object.entries(ACCOUNTS)) w.books[`account/${id}`] = { Account: { Id: id, SyncToken: '0', ...account } };
  const started = await w.start();
  mode = started.mode;
  door = { cfg: started.runtime.cfg, kit: mode.kit };
};
beforeEach(() => start());
afterEach(() => expect(rig.posts()).toEqual([]));

const inCall = <T>(fn: () => Promise<T>): Promise<T> => rig.inCall(() => mode.inGeneral(fn));
const book = (entity: string, id: string, over: Rec = {}): Rec => {
  const record = { Id: id, SyncToken: '3', ...over };
  w.books[`${entity.toLowerCase()}/${id}`] = { [entity]: record };
  return record;
};
const context = (entity: string): ReadContext => ({ company: 'garden3d', door, wall: () => STAMP_NOW, entity: contractEntity(entity) });
const writeOf = (entity: string, fields: Rec, fetched: Rec | null = null): GeneralWrite => ({
  entity,
  op: fetched === null ? 'create' : 'update',
  fields,
  form: contractEntity(entity).updateForm,
  after: afterWrite(fetched, fields, []),
  fetched,
});
const BASE: Reads = { accountingInfoPrefs: {} };
const gather = (write: GeneralWrite, base: Reads = BASE) => inCall(() => gatherReads(write, base, context(write.entity)));
/** The reads, which must have come. */
async function gathered(write: GeneralWrite): Promise<Reads> {
  const out = await gather(write);
  if (!out.ok) throw new Error(`refused: ${out.reason}`);
  expect(missingReads(write, out.reads)).toEqual([]);
  return out.reads;
}
const payment = (TxnId: string, TxnType: string): GeneralWrite =>
  writeOf('BillPayment', {
    VendorRef: { value: '55' },
    TotalAmt: 10,
    TxnDate: '2026-11-18',
    PayType: 'Check',
    CheckPayment: { BankAccountRef: { value: '10' } },
    Line: [{ Amount: 10, LinkedTxn: [{ TxnId, TxnType }] }],
  });

describe('canonicalId (D7)', () => {
  it.each([
    ['12', '12'],
    ['012', '12'],
    ['0', '0'],
    ['000', '0'],
    ['100', '100'],
  ])('%s is %s', (given, id) => expect(canonicalId(given)).toBe(id));
});

describe('readById', () => {
  const read = (id = '5101') => inCall(() => readById('vendor', id));
  it('finds the record, its Id compared canonically', async () => {
    const record = book('Vendor', '5101');
    expect(await read()).toEqual({ kind: 'found', record });
    w.books['vendor/5101'] = { Vendor: { ...record, Id: '05101' } };
    expect(await read()).toEqual({ kind: 'found', record: { ...record, Id: '05101' } });
    expect(rig.qbo().slice(-1)).toEqual(['GET vendor/5101']);
  });
  it('reads an invoice by its own key', async () => {
    const record = book('Invoice', '7');
    expect(await inCall(() => readById('invoice', '7'))).toEqual({ kind: 'found', record });
  });
  it('a Fault 610 is missing, in a 4xx or a 2xx, and leaves no failure on the call', async () => {
    expect(await read()).toEqual({ kind: 'missing' });
    const left = await inCall(async () => {
      await readById('vendor', '5101');
      return currentCall()!.failure;
    });
    expect(left).toBeNull();
    w.books['vendor/5101'] = { Fault: { Error: [{ code: '610' }] } };
    expect(await read()).toEqual({ kind: 'missing' });
  });
  it('a failed GET answers the reason the call recorded (AN8)', async () => {
    w.books['vendor/5101'] = FAULT as any;
    expect(await read()).toMatchObject({ kind: 'failed', failure: { reason: 'http-500' } });
    // Each read's reason is its own, never the one before it.
    const next = await inCall(async () => {
      await readById('vendor', '5101');
      w.books['vendor/5101'] = { Vendor: {} };
      return readById('vendor', '5101');
    });
    expect(next).toEqual({ kind: 'failed', failure: { reason: 'fork-error' } });
    rig.fail = () => 'timeout';
    expect(await read()).toMatchObject({ kind: 'failed', failure: { reason: 'timeout' } });
  });
  it.each([404, 500])('a %i holding a whole record is a failed read all the same', async (status) => {
    w.books['vendor/5101'] = { answer: { status, body: JSON.stringify({ Vendor: { Id: '5101', SyncToken: '3' } }) } } as any;
    expect(await read()).toMatchObject({ kind: 'failed', failure: { reason: `http-${status}` } });
  });
  it.each<[string, number, Rec]>([
    ['a 500', 500, {}],
    ['a record beside it', 200, { Vendor: { Id: '5101', SyncToken: '3' } }],
  ])('a Fault 610 with %s does not say the record is gone (T4-6)', async (_name, status, beside) => {
    w.books['vendor/5101'] = { answer: { status, body: JSON.stringify({ ...beside, Fault: { Error: [{ code: '610' }] } }) } } as any;
    expect(await read()).toMatchObject({ kind: 'failed', failure: { reason: status === 500 ? 'http-500' : 'fork-error' } });
  });
  it.each<[string, Rec]>([
    ['no record under its key', { Bill: { Id: '5101', SyncToken: '3' } }],
    ['a list under its key', { Vendor: [{ Id: '5101', SyncToken: '3' }] }],
    ['another Id', { Vendor: { Id: '5102', SyncToken: '3' } }],
    ['a numeric Id', { Vendor: { Id: 5101, SyncToken: '3' } }],
    ['no SyncToken', { Vendor: { Id: '5101' } }],
    ['a numeric SyncToken', { Vendor: { Id: '5101', SyncToken: 3 } }],
    ['a SyncToken that is no number', { Vendor: { Id: '5101', SyncToken: 'x' } }],
    ['a Fault beside the record', { Vendor: { Id: '5101', SyncToken: '3' }, Fault: { Error: [{ code: '1' }] } }],
  ])('a 2xx with %s is fork-error', async (_name, body) => {
    w.books['vendor/5101'] = body as any;
    expect(await read()).toEqual({ kind: 'failed', failure: { reason: 'fork-error' } });
  });
});

describe('readPrefs', () => {
  const prefs = (body: Rec) => {
    w.books.preferences = { Preferences: body } as any;
    return inCall(readPrefs);
  };
  it('reads what a build step and the rules ask', async () => {
    const AccountingInfoPrefs = { BookCloseDate: '2026-06-30' };
    expect(await prefs({ AccountingInfoPrefs, CurrencyPrefs: { MultiCurrencyEnabled: true, HomeCurrency: { value: 'USD' } } })).toEqual({
      ok: true,
      prefs: { multiCurrency: true, homeCurrency: 'USD', bookCloseDate: '2026-06-30' },
      accountingInfoPrefs: AccountingInfoPrefs,
    });
    expect(await prefs({ AccountingInfoPrefs: {} })).toEqual({ ok: true, prefs: { multiCurrency: false, homeCurrency: null, bookCloseDate: undefined }, accountingInfoPrefs: {} });
    expect(await prefs({ AccountingInfoPrefs: {}, CurrencyPrefs: { MultiCurrencyEnabled: 'true', HomeCurrency: { value: 1 } } })).toMatchObject({ prefs: { multiCurrency: false, homeCurrency: null } });
  });
  it('an empty or blank home currency is not known, as a missing one is (quickbooks-mcp-520)', async () => {
    for (const value of ['', '   ']) {
      expect(await prefs({ AccountingInfoPrefs: {}, CurrencyPrefs: { MultiCurrencyEnabled: true, HomeCurrency: { value } } })).toMatchObject({ prefs: { multiCurrency: true, homeCurrency: null } });
    }
  });
  it('without AccountingInfoPrefs the close date is not known: fork-error', async () => {
    expect(await prefs({})).toEqual({ ok: false, reason: 'fork-error' });
  });
  it('a failed GET is its reason', async () => {
    w.books.preferences = FAULT as any;
    expect(await inCall(readPrefs)).toMatchObject({ ok: false, reason: 'http-500' });
    w.books.preferences = { answer: { status: 500, body: JSON.stringify({ Preferences: { AccountingInfoPrefs: {} } }) } } as any;
    expect(await inCall(readPrefs)).toMatchObject({ ok: false, reason: 'http-500' });
  });
});

describe('queryAll', () => {
  const full = (n: number): Rec[] => Array.from({ length: n }, (_, i) => ({ Id: String(i) }));
  const all = () => inCall(() => queryAll('Customer', 'Active IN (true, false)'));
  it('pages until a page is short: exactly 1000 rows ask the next one', async () => {
    const pages = [full(1000), full(1000), []];
    w.onQuery = (statement) => (asked.push(statement), { QueryResponse: { Customer: pages[asked.length - 1] } });
    expect(await all()).toEqual({ ok: true, rows: [...full(1000), ...full(1000)] });
    expect(asked).toEqual([1, 1001, 2001].map((n) => `select * from Customer where Active IN (true, false) startposition ${n} maxresults 1000`));
  });
  it('no rows is an empty list', async () => {
    expect(await all()).toEqual({ ok: true, rows: [] });
    expect(asked).toHaveLength(1);
  });
  it('a later page failing fails the whole read (AN8)', async () => {
    w.onQuery = (statement) => (asked.push(statement), asked.length === 1 ? { QueryResponse: { Customer: full(1000) } } : (FAULT as any));
    expect(await all()).toMatchObject({ ok: false, reason: 'http-500' });
  });
  it('a 500 holding a whole empty answer is a failed read, not no rows', async () => {
    w.onQuery = () => ({ answer: { status: 500, body: '{"QueryResponse":{}}' } }) as any;
    expect(await all()).toMatchObject({ ok: false, reason: 'http-500' });
  });
  it.each<[string, Rec]>([
    ['a null list', { QueryResponse: { Customer: null } }],
    ['no QueryResponse', {}],
    ['a QueryResponse that is a list', { QueryResponse: [] }],
    ['a list that is no list', { QueryResponse: { Customer: {} } }],
    ['a row that is no record', { QueryResponse: { Customer: ['x'] } }],
    ['a Fault', { QueryResponse: {}, Fault: { Error: [{ code: '610' }] } }],
  ])('a 2xx with %s is fork-error, never an empty list', async (_name, body) => {
    w.onQuery = () => body as any;
    expect(await all()).toEqual({ ok: false, reason: 'fork-error' });
  });
  it("the guard's query limit is thrown on: the 21st page", async () => {
    w.onQuery = (statement) => (asked.push(statement), { QueryResponse: { Customer: full(1000) } });
    await expect(all()).rejects.toMatchObject({ name: 'GuardRefusedError', rule: 'query-limit' });
    expect(asked).toHaveLength(20);
  });
});

describe('gatherReads (AN2)', () => {
  it('reads a payment its accounts, its linked bills and its vendor’s Stacks bills, until nothing is missing', async () => {
    book('Bill', '901', { Balance: 5, VendorRef: { value: '55' } });
    rows.Bill = [{ Id: '1', DocNumber: 'Stacks_1', Balance: 0 }, { Id: '2', DocNumber: '44', Balance: 9 }];
    const write = payment('901', 'Bill');
    const reads = await gathered(write);
    expect([...reads.accounts!.keys()]).toEqual(['10']);
    expect(reads.linkedBills!.get('901')).toMatchObject({ Balance: 5 });
    // 10 is more than the bill's 5, so the vendor's own Stacks bills are asked for, and the one that isn't Stacks' is left out.
    expect([...reads.stacksBills!]).toEqual([['55', [rows.Bill[0]]]]);
    expect(asked).toEqual(["select * from Bill where VendorRef = '55' startposition 1 maxresults 1000"]);
    expect(firstRefusal(write, reads)).toBeNull();
  });

  it('keeps the accounts of an earlier round', async () => {
    const reads = await inCall(() =>
      gatherReads(writeOf('Transfer', {}), BASE, context('Transfer'), (_write, { accounts }) => (accounts?.has('10') ? (accounts.has('77') ? [] : [{ read: 'accounts', ids: ['77'] }]) : [{ read: 'accounts', ids: ['10'] }])),
    );
    expect(reads).toMatchObject({ ok: true });
    expect([...(reads as { reads: Reads }).reads.accounts!.keys()]).toEqual(['10', '77']);
  });

  it("asks a customer's create, its invoices and the company's customers, inactive ones too", async () => {
    await start({ general: { created: ['created-true.json'] } });
    const fetched = book('Customer', '061', { DisplayName: 'A', CompanyName: 'A' });
    const reads = await gathered(writeOf('Customer', { CompanyName: 'B' }, fetched));
    expect(reads.created).toEqual({ created: true, settled_by: null });
    expect(w.general.requests()).toEqual([{ cmd: 'created', company: 'garden3d', family: 'general', entity: 'Customer', id: '61' }]);
    expect(asked.sort()).toEqual([
      'select * from Customer where Active IN (true, false) startposition 1 maxresults 1000',
      "select * from Invoice where CustomerRef = '61' startposition 1 maxresults 1000",
    ]);
  });

  it("asks an item's invoices by last update, since the item was made", async () => {
    await start({ general: { created: ['created-true.json'] } });
    const fetched = book('Item', '071', { Name: 'A', Type: 'Service', MetaData: { CreateTime: '2026-10-01T09:00:00-07:00' } });
    await gathered(writeOf('Item', { Name: 'B' }, fetched));
    expect(w.general.requests()).toMatchObject([{ entity: 'Item', id: '71' }]);
    expect(asked).toEqual(["select * from Invoice where MetaData.LastUpdatedTime >= '2026-10-01T09:00:00-07:00' startposition 1 maxresults 1000"]);
  });

  it.each([[undefined], ["2026-10-01' or Id > '0"], [7]])('an item whose CreateTime is %j is fork-error, and no invoices are asked', async (CreateTime) => {
    await start({ general: { created: ['created-true.json'] } });
    const fetched = book('Item', '71', { Name: 'A', Type: 'Service', MetaData: { CreateTime } });
    expect(await gather(writeOf('Item', { Name: 'B' }, fetched))).toEqual({ ok: false, reason: 'fork-error' });
    expect(asked).toEqual([]);
  });

  it.each([[undefined], ["61' or Id > '0"], [61]])('a customer whose Id is %j is fork-error, and no invoices are asked', async (Id) => {
    const { customers, created }: Reads = { customers: [], created: { created: true, settled_by: null } };
    expect(await gather(writeOf('Customer', { CompanyName: 'B' }, { Id, CompanyName: 'A' }), { ...BASE, customers, created })).toEqual({ ok: false, reason: 'fork-error' });
    expect(asked).toEqual([]);
  });

  it.each([
    ['2026-11-18T15:00:00.000Z', '2026-11-18', '2024-11-18'],
    ['2026-11-18T04:59:59.000Z', '2026-11-17', '2024-11-17'], // still the 17th in New York
    ['2028-02-29T15:00:00.000Z', '2028-02-29', '2026-02-28'],
  ])('at %s it is %s in New York, and the last 24 months of Stacks bills start at %s', async (at, today, from) => {
    await start({ general: { created: ['created-true.json'] } });
    rows.Bill = [{ Id: '1', DocNumber: ' Stacks_1' }, { Id: '2' }];
    const fetched = book('Account', '84', { Name: 'A', AccountType: 'Expense', CurrentBalance: 0 });
    const clock = { wall: () => Date.parse(at) };
    const write = writeOf('Account', { Active: false }, fetched);
    const out = await inCall(() => gatherReads(write, BASE, { ...context('Account'), ...clock }));
    expect(out).toMatchObject({ ok: true, reads: { recentStacksBills: [rows.Bill[0]] } });
    expect(asked).toEqual([`select * from Bill where TxnDate >= '${from}' startposition 1 maxresults 1000`]);
    const { TxnDate: _TxnDate, ...undated } = payment('901', 'Bill').fields;
    expect(await inCall(() => gatherReads(writeOf('Transfer', undated), { accountingInfoPrefs: { BookCloseDate: '2020-01-01' } }, { ...context('Transfer'), ...clock }))).toMatchObject({ reads: { today } });
  });

  it("holds an update's lines to the entity's own keys", async () => {
    const fetched = book('Purchase', '6101', { TxnDate: '2026-11-18', AccountRef: { value: '10' }, Line: [{ Id: '1', Amount: 1, DetailType: 'AccountBasedExpenseLineDetail', AccountBasedExpenseLineDetail: { AccountRef: { value: '77' } } }] });
    const { lineKeys } = await gathered(writeOf('Purchase', { Line: [{ Amount: 1, DetailType: 'AccountBasedExpenseLineDetail', AccountBasedExpenseLineDetail: { AccountRef: { value: '77' } } }] }, fetched));
    expect(lineKeys!.line).toContain('AccountBasedExpenseLineDetail');
  });

  it('an account or a bill QuickBooks has none of is held as null, for the judge', async () => {
    const write = payment('906', 'Bill');
    const reads = await gathered(write);
    expect(reads.linkedBills!.get('906')).toBeNull();
    expect(firstRefusal(write, reads)).toEqual({ reason: 'write:stacks-synced', detail: { case: 'missing' } });
  });

  it.each(['AccountType', 'AccountSubType'])('an account with no %s is fork-error (AN4)', async (key) => {
    const { [key]: _gone, ...left } = ACCOUNTS['10'];
    w.books['account/10'] = { Account: { Id: '10', SyncToken: '0', ...left } } as any;
    expect(await gather(payment('901', 'Bill'))).toEqual({ ok: false, reason: 'fork-error' });
  });

  it('a failed read is its reason (AN8)', async () => {
    w.books['account/10'] = FAULT as any;
    expect(await gather(payment('901', 'Bill'))).toMatchObject({ ok: false, reason: 'http-500' });
    await start();
    w.onQuery = () => FAULT as any;
    book('Bill', '901', { Balance: 5 });
    expect(await gather(payment('901', 'Bill'))).toMatchObject({ ok: false, reason: 'http-500' });
  });

  it('a created request not ok is write:receipt-failed', async () => {
    await start({ general: { created: [{ answer: { ok: false, reason: 'failed', cause: 'ledger' } }] } });
    expect(await gather(writeOf('Vendor', { Active: false }, book('Vendor', '5101')))).toEqual({ ok: false, reason: 'write:receipt-failed', detail: {} });
  });

  it('a round that lists only reads made already is fork-error, and nothing is read twice', async () => {
    const again = () => [{ read: 'accounts' as const, ids: ['10'] }];
    expect(await inCall(() => gatherReads(writeOf('Transfer', {}), BASE, context('Transfer'), again))).toEqual({ ok: false, reason: 'fork-error' });
    expect(rig.qbo().filter((got) => got === 'GET account/10')).toHaveLength(1);
  });

  it("a read that isn't this function's to make, and a line's keys for an entity with no lines, are fork-error", async () => {
    expect(await gather(payment('901', 'Bill'), {})).toEqual({ ok: false, reason: 'fork-error' });
    expect(await inCall(() => gatherReads(writeOf('Transfer', {}), BASE, context('Transfer'), () => [{ read: 'lineKeys', ids: [] }]))).toEqual({ ok: false, reason: 'fork-error' });
  });
});

describe('readLinked (AN7)', () => {
  const linked = (TxnId: string, TxnType: string) => inCall(() => readLinked(payment(TxnId, TxnType).fields));
  it.each([
    ['VendorCredit', 'vendorcredit'],
    [' JournalEntry ', 'journalentry'],
  ])('a %s link is read by id', async (type, path) => {
    w.books[`${path}/12`] = { [type.trim()]: { Id: '12', SyncToken: '0' } } as any;
    expect(await linked('012', type)).toBeNull();
    expect(await linked('13', type)).toEqual({ ok: false, reason: 'write:not-found', detail: { case: 'linked' } });
    w.books[`${path}/12`] = FAULT as any;
    expect(await linked('12', type)).toMatchObject({ ok: false, reason: 'http-500' });
    expect(rig.qbo().slice(-3)).toEqual([`GET ${path}/12`, `GET ${path}/13`, `GET ${path}/12`]);
  });
  it('an id that is none is no record, and nothing is asked', async () => {
    const before = rig.qbo().length;
    expect(await linked('1/../2', 'VendorCredit')).toEqual({ ok: false, reason: 'write:not-found', detail: { case: 'linked' } });
    expect(rig.qbo()).toHaveLength(before);
  });
  it("every other type is 442's: an Expense link is its link-type, and no link is read", async () => {
    const write = payment('7', 'Expense');
    expect(firstRefusal(write, await gathered(write))).toEqual({ reason: 'write:stacks-synced', detail: { case: 'link-type' } });
    const before = rig.qbo().length;
    for (const type of ['Expense', 'Bill', 'Invoice']) expect(await linked('7', type)).toBeNull();
    expect(await inCall(() => readLinked({}))).toBeNull();
    expect(rig.qbo()).toHaveLength(before);
  });
});
