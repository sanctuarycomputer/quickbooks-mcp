// Sanctuary Computer (quickbooks-mcp-435): each money call of the contract's, and the refusals its fixtures name, contract 1.4 §22 and §28 (docs/contracts/quickbooks.md in
// Stacksbot), through the started server.
import { describe, expect, it, jest } from '@jest/globals';
import { writeRig } from '../../../write-rig.js';
import { CLOSE_DATE, fixtureOf, MONEY, moneyWorld, textOf, type Result } from './rig.js';

jest.setTimeout(30000);
const rig = writeRig();

const DATED = { TxnDate: '2026-12-10' };
const expense = (Amount: number, account: string) => ({ DetailType: 'AccountBasedExpenseLineDetail', Amount, AccountBasedExpenseLineDetail: { AccountRef: { value: account } } });
const office = { Id: '1', DetailType: 'AccountBasedExpenseLineDetail', Amount: 42, AccountBasedExpenseLineDetail: { AccountRef: { value: '77', name: 'Office' } } };
const journal = (PostingType: string, account: string) => ({ DetailType: 'JournalEntryLineDetail', Amount: 50, JournalEntryLineDetail: { PostingType, AccountRef: { value: account } } });
const paysBill = { Amount: 120, LinkedTxn: [{ TxnId: '6201', TxnType: 'Bill' }] };
const payee = { value: '5101', name: 'Fixture Vendor', type: 'Vendor' };
/** Each body, written out: nothing here is asked of the code that makes them. */
const BODIES: Record<string, unknown> = {
  'purchase-create': { PaymentType: 'CreditCard', AccountRef: { value: '36' }, ...DATED, EntityRef: payee, Line: [expense(42, '77')] },
  'purchase-update': { Id: '6101', SyncToken: '5', sparse: false, TxnDate: '2026-12-01', PaymentType: 'CreditCard', AccountRef: { value: '36', name: 'Card' }, EntityRef: payee, Line: [office] },
  'bill-create': { VendorRef: { value: '5101' }, ...DATED, Line: [expense(120, '84')] },
  'bill-update': { Id: '6201', SyncToken: '1', sparse: false, TxnDate: '2026-12-01', DueDate: '2027-01-09', VendorRef: { value: '5101' }, Balance: 120, Line: [office] },
  'billpayment-create': { VendorRef: { value: '5101' }, PayType: 'Check', TotalAmt: 120, CheckPayment: { BankAccountRef: { value: '35' } }, ...DATED, Line: [paysBill] },
  'billpayment-update': {
    Id: '6301',
    SyncToken: '0',
    sparse: false,
    TxnDate: '2026-12-01',
    VendorRef: { value: '5101' },
    PayType: 'Check',
    CheckPayment: { BankAccountRef: { value: '35' } },
    TotalAmt: 120,
    Line: [paysBill],
    PrivateNote: 'Paid by check',
  },
  'journalentry-create': { ...DATED, Line: [journal('Debit', '77'), journal('Credit', '35')] },
  'journalentry-update': { Id: '6401', SyncToken: '2', sparse: true, PrivateNote: 'Fixture memo' },
  'transfer-create': { FromAccountRef: { value: '35' }, ToAccountRef: { value: '37' }, Amount: 300, ...DATED },
  'transfer-update': { Id: '6501', SyncToken: '0', sparse: true, PrivateNote: 'Fixture transfer' },
  'deposit-create': { DepositToAccountRef: { value: '35' }, ...DATED, Line: [{ Amount: 75, DepositLineDetail: { AccountRef: { value: '40' } } }] },
  'deposit-update': { Id: '6601', SyncToken: '1', sparse: false, TxnDate: '2026-12-01', DepositToAccountRef: { value: '35' }, Line: [{ Id: '1', Amount: 75, DepositLineDetail: { AccountRef: { value: '40' } } }], PrivateNote: 'Fixture deposit' },
  'vendorcredit-create': { VendorRef: { value: '5102' }, ...DATED, Line: [{ Amount: 20, AccountBasedExpenseLineDetail: { AccountRef: { value: '84' } } }] },
  'vendorcredit-update': { Id: '6701', SyncToken: '0', sparse: false, TxnDate: '2026-12-01', VendorRef: { value: '5102' }, Line: [{ ...office, Amount: 20 }], PrivateNote: 'Fixture credit' },
};

describe('each of the fourteen money calls (C1.3)', () => {
  it.each(MONEY.flatMap((entity) => [`${entity}-create`, `${entity}-update`]))('%s is sent once, whole, and answers its fixture', async (name) => {
    const { call, bodies } = moneyWorld(rig, name);
    expect(await call()).toEqual(fixtureOf(`${name}-sent`));
    expect(bodies()).toStrictEqual([BODIES[name]]);
  });
});

/** A refusal's header block is the fixture's; the text under it is free (contract §5 Errors, §23), and the server's own: 433's D4 compares
 * these five by their header block too. Here the whole text is also held to the server's own words. */
const block = (result: Result): string => textOf(result).split('\n\n')[0];
type Refusal = { fixture: string; call: string; set?: (g: ReturnType<typeof moneyWorld>['g']) => void; text: string };
const stackBill = { Id: '9001', DocNumber: 'Stacks_1', VendorRef: { value: '5102' }, Balance: 10 };
const REFUSALS: Refusal[] = [
  { fixture: 'bill-update-closed', call: 'bill-update', set: (g) => g.edit('Bill', { TxnDate: CLOSE_DATE }), text: "The record's date is on or before the company's close date; nothing was sent." },
  {
    fixture: 'purchase-update-line',
    call: 'purchase-update-line',
    set: (g) => g.edit('Purchase', { Line: [{ ...office, AccountBasedExpenseLineDetail: { ...office.AccountBasedExpenseLineDetail, TaxCodeRef: { value: 'NON' } } }] }),
    text: 'The stored lines carry AccountBasedExpenseLineDetail.TaxCodeRef, which a replacement would lose; nothing was sent.',
  },
  { fixture: 'purchase-create-size', call: 'purchase-create-size', text: 'The record has more than 100 lines; nothing was sent.' },
  {
    fixture: 'vendorcredit-create-stacks-synced',
    call: 'vendorcredit-create',
    set: (g) => g.set({ onQuery: () => ({ QueryResponse: { Bill: [stackBill] } }) }),
    text: 'The vendor has an open Stacks bill the credit could be applied to; nothing was sent.',
  },
  { fixture: 'billpayment-update-not-found', call: 'billpayment-update', set: (g) => void delete g.books['billpayment/6301'], text: 'QuickBooks has no such record; nothing was sent.' },
];
describe('each refusal (C1.4)', () => {
  it.each(REFUSALS)('$fixture, with nothing sent', async ({ fixture, call: name, set, text }) => {
    const { g, call, bodies } = moneyWorld(rig, name);
    set?.(g);
    const result = await call();
    expect(result.isError).toBe(true);
    expect(block(result)).toBe(block(fixtureOf(fixture)));
    expect(textOf(result)).toBe(`${block(fixtureOf(fixture))}\n\n${text}`);
    expect([bodies(), g.intents()]).toEqual([[], []]);
  });
});
