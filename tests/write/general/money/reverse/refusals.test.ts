// Sanctuary Computer (quickbooks-mcp-436): what the undo of a money create refuses, contract 1.4 §27 (General undo kinds, Reversals) and
// By-hand steps, through the started server: each refusal's whole text, and nothing asked to be sent.
import { describe, expect, it, jest } from '@jest/globals';
import type { Rec } from '../../../../../src/write/general/rules/index.js';
import { writeRig } from '../../../write-rig.js';
import { attemptOf, found, reasonOf, taken, textOf, undoFixture } from '../../settle/undo-rig.js';
import { undoTool } from '../../undo/tool-rig.js';
import { CLOSE_DATE, families, ORIGINALS, reversing, type Kind } from './rig.js';

jest.setTimeout(30000);
const rig = writeRig();

const nothingSent = (g: { intents(): Rec[] }): void => {
  expect(rig.posts()).toEqual([]);
  expect(g.intents()).toEqual([]);
};
const NARROWED = textOf(undoFixture('no-reversal-narrowed'));
const MULTI = { Preferences: { AccountingInfoPrefs: { BookCloseDate: CLOSE_DATE }, CurrencyPrefs: { MultiCurrencyEnabled: true, HomeCurrency: { value: 'USD' } } } };
const EUR = { value: 'EUR' };
const itemLine = { Id: '9', DetailType: 'ItemBasedExpenseLineDetail', Amount: 5, ItemBasedExpenseLineDetail: { ItemRef: { value: '5501' } } };
// Its total kept the account lines' alone: so the item line's own guard refuses it, never the total's (D5 would refuse it as well).
const withItem = (kind: Kind): Rec => ({ Line: [...(ORIGINALS[kind].stored.Line as Rec[]), itemLine], TotalAmt: ORIGINALS[kind].stored.TotalAmt });
const EMPLOYEE = { value: '55', name: 'Fixture Employee', type: 'Employee' };

describe('the types with no reversal, each with its by-hand steps', () => {
  it.each([
    ['Bill', '6202', 'no-reversal-bill'],
    ['VendorCredit', '6702', 'no-reversal-vendorcredit'],
    ['BillPayment', '6302', 'no-reversal-billpayment'],
  ])('a %s', async (entity, id, fixture) => {
    const attempt = attemptOf({ entity, op: 'create', after: { TxnDate: '2026-12-01' }, id_after: id, sync_token_after: '0' });
    const u = undoTool(rig, attempt, 'quickbooks-write:garden3d:g:journalentry:new:0:9', {}, families());
    u.g.books[`${entity.toLowerCase()}/${id}`] = { [entity]: { Id: id, SyncToken: '0', TxnDate: '2026-12-01', TotalAmt: 20, Balance: 20 } };
    expect(await u.undo()).toEqual(undoFixture(fixture));
    nothingSent(u.g);
  });
});

describe('linked, paid or applied since (write:no-reversal, linked)', () => {
  it.each<[string, Kind, Rec]>([
    ['a LinkedTxn on the record', 'card', { LinkedTxn: [{ TxnId: '1', TxnType: 'ReimburseCharge' }] }],
    ['a LinkedTxn on a second line', 'deposit', { Line: [(ORIGINALS.deposit.stored.Line as Rec[])[0], { ...(ORIGINALS.deposit.stored.Line as Rec[])[1], LinkedTxn: [{ TxnId: '7', TxnType: 'Payment' }] }] }],
    ['a LinkedTxn on a line', 'deposit', { Line: [{ Id: '1', Amount: 75, LinkedTxn: [{ TxnId: '7', TxnType: 'Payment' }], DepositLineDetail: { AccountRef: { value: '40' } } }] }],
    ['a Balance unequal to its total', 'journalentry', { Balance: 20 }],
  ])('%s', async (_name, kind, over) => {
    const u = reversing(rig, kind, over);
    expect(await u.undo()).toEqual(undoFixture('no-reversal-linked'));
    nothingSent(u.g);
  });
  it('linked and outside its row: linked, the link judged first (spec decision steps 3, 5)', async () => {
    const u = reversing(rig, 'card', { ...withItem('card'), LinkedTxn: [{ TxnId: '1', TxnType: 'ReimburseCharge' }] });
    expect(await u.undo()).toEqual(undoFixture('no-reversal-linked'));
    nothingSent(u.g);
  });
  it('a Balance equal to its total is no link', async () => {
    const u = reversing(rig, 'journalentry', { Balance: 80 });
    expect(await u.undo()).toEqual(undoFixture('reverse-journalentry-sent'));
  });
});

describe("outside a row's only-when (write:no-reversal, narrowed, with the by-hand steps)", () => {
  it.each<[string, Kind, Rec, Rec | null]>([
    ['a card Purchase with an item-based line', 'card', withItem('card'), null],
    ['a Credit Purchase with an item-based line', 'credit', withItem('credit'), null],
    ['a cash Purchase with an item-based line', 'cash', withItem('cash'), null],
    ['a Cash Purchase with an item-based line', 'cash', { ...withItem('cash'), PaymentType: 'Cash' }, null],
    ['a foreign-currency Cash Purchase', 'cash', { CurrencyRef: EUR, ExchangeRate: 1.1, PaymentType: 'Cash' }, MULTI],
    ['a Journal Entry whose third line names an employee (DK5)', 'journalentry', { Line: [...(ORIGINALS.journalentry.stored.Line as any[]).slice(0, 2), { ...(ORIGINALS.journalentry.stored.Line as any[])[2], JournalEntryLineDetail: { ...(ORIGINALS.journalentry.stored.Line as any[])[2].JournalEntryLineDetail, Entity: { Type: 'Employee', EntityRef: { value: '55' } } } }] }, null],
    ['a Deposit whose second line names an employee (DK5)', 'deposit', { Line: [(ORIGINALS.deposit.stored.Line as Rec[])[0], { ...(ORIGINALS.deposit.stored.Line as any[])[1], DepositLineDetail: { AccountRef: { value: '40' }, Entity: { value: '55', type: 'Employee' } } }] }, null],
    ['a foreign-currency check Purchase', 'cash', { CurrencyRef: EUR, ExchangeRate: 1.1 }, MULTI],
    ['a foreign-currency Deposit', 'deposit', { CurrencyRef: EUR, ExchangeRate: 1.1 }, MULTI],
    ['a check Purchase with a line on Accounts Payable', 'cash', { Line: [{ Id: '1', DetailType: 'AccountBasedExpenseLineDetail', Amount: 62, AccountBasedExpenseLineDetail: { AccountRef: { value: '33' } } }] }, null],
    ['a check Purchase with a line on Accounts Receivable', 'cash', { Line: [{ Id: '1', DetailType: 'AccountBasedExpenseLineDetail', Amount: 62, AccountBasedExpenseLineDetail: { AccountRef: { value: '32' } } }] }, null],
    ['a Deposit whose line names a customer on an expense account (DJ6)', 'deposit', { Line: [{ Id: '1', Amount: 100, DepositLineDetail: { AccountRef: { value: '77' }, Entity: { value: '5201', type: 'Customer' } } }] }, null],
    ['a Journal Entry whose line names an employee (DK5)', 'journalentry', { Line: [{ Id: '0', DetailType: 'JournalEntryLineDetail', Amount: 5, JournalEntryLineDetail: { PostingType: 'Debit', AccountRef: { value: '77' }, Entity: { Type: 'Employee', EntityRef: { value: '55' } } } }, { Id: '1', DetailType: 'JournalEntryLineDetail', Amount: 5, JournalEntryLineDetail: { PostingType: 'Credit', AccountRef: { value: '35' } } }] }, null],
    ['a Deposit whose line names an employee (DK5)', 'deposit', { Line: [{ Id: '1', Amount: 100, DepositLineDetail: { AccountRef: { value: '40' }, Entity: { value: '55', type: 'EMPLOYEE' } } }] }, null],
    ['a card Purchase whose payee is an employee (DL5)', 'card', { EntityRef: EMPLOYEE }, null],
    ['a Credit Purchase whose payee is an employee (DL5)', 'credit', { EntityRef: EMPLOYEE }, null],
    ['a check Purchase whose payee is an employee (DL5)', 'cash', { EntityRef: EMPLOYEE }, null],
    ['a check Purchase whose second line is on Accounts Payable', 'cash', { Line: [(ORIGINALS.cash.stored.Line as Rec[])[0], { Id: '2', DetailType: 'AccountBasedExpenseLineDetail', Amount: 20, AccountBasedExpenseLineDetail: { AccountRef: { value: '33' } } }] }, null],
    ['a Deposit whose second customer line is on an expense account (DJ6)', 'deposit', { Line: [(ORIGINALS.deposit.stored.Line as Rec[])[0], { Id: '2', Amount: 25, DepositLineDetail: { AccountRef: { value: '77' }, Entity: { value: '5201', type: 'Customer' } } }] }, null],
    ['a cash Purchase outside its row whose date is now closed: the row answers first (spec D1)', 'cash', { ...withItem('cash'), TxnDate: CLOSE_DATE }, null],
  ])('%s', async (_name, kind, over, preferences) => {
    const u = reversing(rig, kind, over);
    u.g.books['account/32'] = { Account: { Id: '32', SyncToken: '0', AccountType: 'Accounts Receivable' } };
    u.g.books['account/33'] = { Account: { Id: '33', SyncToken: '0', AccountType: 'Accounts Payable' } };
    if (preferences !== null) u.g.books.preferences = preferences;
    expect(textOf(await u.undo())).toBe(NARROWED);
    nothingSent(u.g);
  });
  it.each([
    ['to', '35', '37'],
    ['from', '37', '35'],
  ])('a Transfer whose %s-account is in a foreign currency', async (_side, home, foreign) => {
    const u = reversing(rig, 'transfer');
    u.g.books.preferences = MULTI;
    u.g.books[`account/${home}`] = { Account: { Id: home, SyncToken: '0', AccountType: 'Bank', CurrencyRef: { value: 'USD' } } };
    u.g.books[`account/${foreign}`] = { Account: { Id: foreign, SyncToken: '0', AccountType: 'Bank', CurrencyRef: EUR } };
    expect(textOf(await u.undo())).toBe(NARROWED);
    nothingSent(u.g);
  });
  const billable = { Id: '2', DetailType: 'AccountBasedExpenseLineDetail', Amount: 20, AccountBasedExpenseLineDetail: { AccountRef: { value: '84' }, CustomerRef: { value: '5201' } } };
  it.each<[string, Rec[]]>([
    ['its one line', [{ ...billable, Amount: 62 }]],
    ['its second line', [(ORIGINALS.cash.stored.Line as Rec[])[0], billable]],
  ])("a check Purchase whose customer is on %s (F2A2): the customer line's steps", async (_name, lines) => {
    const u = reversing(rig, 'cash', { Line: lines });
    expect(await u.undo()).toEqual(undoFixture('no-reversal-customer-line'));
    nothingSent(u.g);
  });
});

describe('the start and the ledger', () => {
  it("the original's date now closed: write:closed, nothing sent", async () => {
    const u = reversing(rig, 'journalentry', { TxnDate: CLOSE_DATE });
    expect(reasonOf(await u.undo())).toBe('reason: write:closed');
    nothingSent(u.g);
  });
  it('a second undo: write:already-undone', async () => {
    const u = reversing(rig, 'journalentry', {}, { lookup: [found(attemptFor()), found(attemptFor())], pending: ['pending-empty.json', 'pending-empty.json'], undone: [NO, NO, YES], intent: [taken(ORIGINALS.journalentry.next)] });
    expect(await u.undo()).toEqual(undoFixture('reverse-journalentry-sent'));
    expect(await u.undo()).toEqual(undoFixture('already-undone'));
    expect(rig.posts()).toHaveLength(1);
  });
  it('an update of the original in flight: write:busy', async () => {
    const u = reversing(rig, 'journalentry', {}, { intent: ['intent-busy.json'] });
    expect(await u.undo()).toEqual(undoFixture('busy'));
    expect(rig.posts()).toEqual([]);
  });
});

const NO = { answer: { ok: true, undone: false } };
const YES = { answer: { ok: true, undone: true } };
function attemptFor(): Rec {
  return attemptOf({ entity: 'JournalEntry', op: 'create', n: 1, after: { TxnDate: '2026-12-01' }, id_after: '6402', sync_token_after: '0' });
}

it("a payee gone at the build step's read refuses the reversal: write:not-found, nothing sent (spec Refusals and edges)", async () => {
  const u = reversing(rig, 'journalentry');
  delete u.g.books['vendor/5101'];
  expect(reasonOf(await u.undo())).toBe('reason: write:not-found');
  nothingSent(u.g);
});
