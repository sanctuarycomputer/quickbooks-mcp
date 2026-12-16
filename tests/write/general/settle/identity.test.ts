// Sanctuary Computer (quickbooks-mcp-444): which stored record a lost create made, by the identifying fields its body carried (spec D3, A1.4).
// Matching is loose and the compare after it strict: a record that landed a little differently must match, so it ends sent-diff, never failed.
import { describe, expect, it } from '@jest/globals';
import { identityOf, isMatch } from '../../../../src/write/general/settle/identity.js';
import { CONTRACT_ENTITIES } from '../../../../src/write/general/family.js';
import { generalCall } from '../../write-rig.js';

type Rec = Record<string, any>;
const bodyOf = (entity: string): Rec => {
  const { entity: _named, ...body } = generalCall(`${entity.toLowerCase()}-create`).params.record as Rec;
  return body;
};
/** QuickBooks' stored copy of a body: what it adds, the body over it. */
const storedOf = (body: Rec, over: Rec = {}): Rec => ({ Id: '9001', SyncToken: '0', MetaData: { CreateTime: '2026-12-11T06:41:00-08:00' }, ...structuredClone(body), ...over });
const matches = (entity: string, body: Rec, stored: Rec): boolean => {
  const identity = identityOf(entity, body);
  if (identity === null) throw new Error(`no identity for ${entity}`);
  return isMatch(identity, entity, stored);
};
const MONEY = ['Purchase', 'Bill', 'BillPayment', 'JournalEntry', 'Transfer', 'Deposit', 'VendorCredit'];

describe('each contract create matches its own stored copy', () => {
  it.each(CONTRACT_ENTITIES)('%s', (entity) => {
    const body = bodyOf(entity);
    if (MONEY.includes(entity) && body.TxnDate === undefined) body.TxnDate = '2026-12-10';
    expect(matches(entity, body, storedOf(body))).toBe(true);
  });
});

describe('a part the body carried, changed alone, is no match', () => {
  const line = (account: string, amount = 50) => ({ DetailType: 'AccountBasedExpenseLineDetail', Amount: amount, AccountBasedExpenseLineDetail: { AccountRef: { value: account } } });
  const purchase = { PaymentType: 'CreditCard', AccountRef: { value: '36' }, TxnDate: '2026-12-10', EntityRef: { value: '5101', type: 'Vendor' }, Line: [line('77'), line('84', 10)] };
  it.each<[string, string, Rec, Rec]>([
    ['the date', 'Purchase', purchase, { TxnDate: '2026-12-11' }],
    ['the total, by 1.00', 'Purchase', purchase, { Line: [line('77', 51), line('84', 10)] }],
    ['the payee', 'Purchase', purchase, { EntityRef: { value: '5102', type: 'Vendor' } }],
    ['a header account', 'Purchase', purchase, { AccountRef: { value: '37' } }],
    ['a line account', 'Purchase', purchase, { Line: [line('77'), line('40', 10)] }],
    ['a Bill Payment total', 'BillPayment', bodyOf('BillPayment'), { TotalAmt: 121 }],
    ['a check account', 'BillPayment', bodyOf('BillPayment'), { CheckPayment: { BankAccountRef: { value: '37' } } }],
    ['a Transfer amount', 'Transfer', bodyOf('Transfer'), { Amount: 301 }],
    ['a Transfer from account', 'Transfer', bodyOf('Transfer'), { FromAccountRef: { value: '37' } }],
    ['a Transfer to account', 'Transfer', bodyOf('Transfer'), { ToAccountRef: { value: '35' } }],
    ['a Deposit account', 'Deposit', bodyOf('Deposit'), { DepositToAccountRef: { value: '37' } }],
    ['a Vendor Credit vendor', 'VendorCredit', bodyOf('VendorCredit'), { VendorRef: { value: '5101' } }],
    ['a Bill vendor', 'Bill', bodyOf('Bill'), { VendorRef: { value: '5102' } }],
    ['a Bill Payment vendor', 'BillPayment', bodyOf('BillPayment'), { VendorRef: { value: '5102' } }],
    ['a Bill A/P account', 'Bill', { ...bodyOf('Bill'), APAccountRef: { value: '33' } }, { APAccountRef: { value: '34' } }],
    ['a card account', 'BillPayment', { ...bodyOf('BillPayment'), CheckPayment: undefined, PayType: 'CreditCard', CreditCardPayment: { CCAccountRef: { value: '36' } } }, { CreditCardPayment: { CCAccountRef: { value: '35' } } }],
    ['a journal line account', 'JournalEntry', bodyOf('JournalEntry'), { Line: bodyOf('JournalEntry').Line.map((l: Rec, i: number) => (i === 0 ? { ...l, JournalEntryLineDetail: { ...l.JournalEntryLineDetail, AccountRef: { value: '84' } } } : l)) }],
    ['a name', 'Vendor', bodyOf('Vendor'), { DisplayName: 'Other Vendor' }],
    ['a list name', 'Class', bodyOf('Class'), { Name: 'Other Class' }],
  ])('%s', (_name, entity, body, change) => {
    expect(matches(entity, body, storedOf(body))).toBe(true);
    expect(matches(entity, body, storedOf(body, change))).toBe(false);
  });

  it('a part the body left out is never compared', () => {
    const { EntityRef: _payee, ...unnamed } = purchase;
    expect(matches('Purchase', unnamed, storedOf(purchase, { EntityRef: { value: '5999', type: 'Vendor' } }))).toBe(true);
    expect(matches('Bill', bodyOf('Bill'), storedOf(bodyOf('Bill'), { APAccountRef: { value: '33' } }))).toBe(true);
  });

  it('an id with leading zeros is the same id', () => {
    expect(matches('Purchase', { ...purchase, AccountRef: { value: '036' } }, storedOf(purchase))).toBe(true);
    expect(matches('Purchase', { ...purchase, Line: [line('077'), line('84', 10)] }, storedOf(purchase))).toBe(true);
  });
});

describe('names (SB4)', () => {
  const vendor = (name: string): Rec => ({ DisplayName: name });
  it.each<[string, string, Rec, boolean]>([
    ['case and inner spaces', 'Acme  Co ', { DisplayName: 'acme co' }, true],
    ['a tab and a newline inside', 'Acme\t\nCo', { DisplayName: 'ACME CO' }, true],
    ['the deleted suffix on an inactive record', 'Acme', { DisplayName: 'Acme (deleted)', Active: false }, true],
    ['the deleted suffix on an active record', 'Acme', { DisplayName: 'Acme (deleted)', Active: true }, false],
    ['the deleted suffix with no Active', 'Acme', { DisplayName: 'Acme (deleted)' }, false],
    ['a longer name', 'Acme', { DisplayName: 'Acme Co' }, false],
    ['a shorter name', 'Acme Co', { DisplayName: 'Acme' }, false],
    ['a stored name that is no string', 'Acme', { DisplayName: 7 }, false],
  ])('%s', (_name, sent, stored, expected) => {
    expect(matches('Vendor', vendor(sent), storedOf({}, stored))).toBe(expected);
  });
  it('an Account by its Name, inactive with the suffix', () => {
    expect(matches('Account', { Name: 'Clearing' }, storedOf({}, { Name: 'Clearing (deleted)', Active: false }))).toBe(true);
  });
});

describe('line accounts (SB4)', () => {
  const je = (...accounts: string[]): Rec => ({
    TxnDate: '2026-12-10',
    Line: accounts.map((value, i) => ({ DetailType: 'JournalEntryLineDetail', Amount: 10, JournalEntryLineDetail: { PostingType: i % 2 ? 'Credit' : 'Debit', AccountRef: { value } } })),
  });
  it('a stored line naming an account the body left out matches', () => {
    const body = { TxnDate: '2026-12-10', DepositToAccountRef: { value: '35' }, Line: [{ Amount: 75, DepositLineDetail: {} }] };
    expect(matches('Deposit', body, storedOf(body, { Line: [{ Amount: 75, DepositLineDetail: { AccountRef: { value: '40' } } }] }))).toBe(true);
  });
  it('an account named twice needs two stored lines naming it', () => {
    expect(matches('JournalEntry', je('77', '77'), storedOf(je('77', '35')))).toBe(false);
    expect(matches('JournalEntry', je('77', '77'), storedOf(je('77', '77')))).toBe(true);
  });
  it('stored lines in another order match', () => {
    expect(matches('JournalEntry', je('77', '35'), storedOf(je('35', '77')))).toBe(true);
  });
});

describe('totals', () => {
  const lines = (...amounts: number[]): Rec => ({
    TxnDate: '2026-12-10',
    DepositToAccountRef: { value: '35' },
    Line: amounts.map((Amount) => ({ Amount, DepositLineDetail: { AccountRef: { value: '40' } } })),
  });
  it('three lines a cent each apart match, four cents apart do not', () => {
    expect(matches('Deposit', lines(1, 1, 1), storedOf(lines(1.01, 1.01, 1.01)))).toBe(true);
    expect(matches('Deposit', lines(1, 1, 1), storedOf(lines(1.02, 1.01, 1.01)))).toBe(false);
  });
  it('one line, one cent', () => {
    expect(matches('Deposit', lines(5), storedOf(lines(5.01)))).toBe(true);
    expect(matches('Deposit', lines(5), storedOf(lines(5.02)))).toBe(false);
  });
  it('a Transfer has one cent', () => {
    expect(matches('Transfer', bodyOf('Transfer'), storedOf(bodyOf('Transfer'), { Amount: 300.01 }))).toBe(true);
    expect(matches('Transfer', bodyOf('Transfer'), storedOf(bodyOf('Transfer'), { Amount: 300.02 }))).toBe(false);
  });
  it('a stored total under the body’s: one cent matches, two do not (T1B-1)', () => {
    expect(matches('Deposit', lines(5), storedOf(lines(4.99)))).toBe(true);
    expect(matches('Deposit', lines(5), storedOf(lines(4.98)))).toBe(false);
  });
  it('a cent that is no whole number of hundredths in floats still is one (T1B-2)', () => {
    expect(matches('Deposit', lines(0.06), storedOf(lines(0.07)))).toBe(true);
  });
  it('large totals are compared in whole cents', () => {
    expect(matches('Deposit', lines(100_000_000), storedOf(lines(100_000_000.01)))).toBe(true);
    expect(matches('Deposit', lines(100_000_000), storedOf(lines(100_000_000.02)))).toBe(false);
  });
  it('a stored total that is no number is no match', () => {
    expect(matches('Deposit', lines(5), storedOf(lines(5), { Line: [{ Amount: '5', DepositLineDetail: { AccountRef: { value: '40' } } }] }))).toBe(false);
    expect(matches('Transfer', bodyOf('Transfer'), storedOf(bodyOf('Transfer'), { Amount: '300' }))).toBe(false);
    expect(matches('Deposit', lines(5), storedOf(lines(5), { Line: 'x' }))).toBe(false);
  });
});

describe('too few to identify a record (null)', () => {
  it.each<[string, string, Rec]>([
    ['a Vendor with no name', 'Vendor', { CompanyName: 'A' }],
    ['a Customer with only CompanyName', 'Customer', { CompanyName: 'A' }],
    ['a name that is blank', 'Class', { Name: '  ' }],
    ['a money body without TxnDate', 'Deposit', { DepositToAccountRef: { value: '35' }, Line: [{ Amount: 5, DepositLineDetail: { AccountRef: { value: '40' } } }] }],
    ['a line Amount that is text', 'Deposit', { TxnDate: '2026-12-10', DepositToAccountRef: { value: '35' }, Line: [{ Amount: '5', DepositLineDetail: { AccountRef: { value: '40' } } }] }],
    ['no lines and no total', 'JournalEntry', { TxnDate: '2026-12-10' }],
    ['an empty Line beside a header account', 'Purchase', { TxnDate: '2026-12-10', AccountRef: { value: '36' }, Line: [] }],
    ['a line Amount that is Infinity', 'Deposit', { TxnDate: '2026-12-10', DepositToAccountRef: { value: '35' }, Line: [{ Amount: Infinity, DepositLineDetail: {} }] }],
    ['a line Amount that is NaN', 'Deposit', { TxnDate: '2026-12-10', DepositToAccountRef: { value: '35' }, Line: [{ Amount: NaN, DepositLineDetail: {} }] }],
    ['a Bill with no vendor and item lines only', 'Bill', { TxnDate: '2026-12-10', Line: [{ DetailType: 'ItemBasedExpenseLineDetail', Amount: 5, ItemBasedExpenseLineDetail: { ItemRef: { value: '1' } } }] }],
    ['an entity no one writes', 'Invoice', { TxnDate: '2026-12-10', Line: [{ Amount: 5, SalesItemLineDetail: { AccountRef: { value: '40' } } }] }],
    ...['', '2026-12-10Z', '2026-12-10-05:00', '2026/12/10', '2026-12-10T00:00:00', ' 2026-12-10', '2026-12-1', 20261210].map(
      (TxnDate): [string, string, Rec] => [`a TxnDate of ${JSON.stringify(TxnDate)}, which may be stored otherwise`, 'Deposit', { TxnDate, DepositToAccountRef: { value: '35' }, Line: [{ Amount: 5, DepositLineDetail: {} }] }],
    ),
  ])('%s', (_name, entity, body) => {
    expect(identityOf(entity, body)).toBeNull();
  });
});
