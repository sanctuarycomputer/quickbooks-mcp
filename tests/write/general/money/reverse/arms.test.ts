// Sanctuary Computer (quickbooks-mcp-436): every refusal arm of the money family's reversal, the hook alone (the started server's cases are
// rows, refusals and rules): what QuickBooks wouldn't store is fork-error, an account it can't read refuses, and nothing fails open.
import { describe, expect, it } from '@jest/globals';
import type { ById, Prefs } from '../../../../../src/write/general/family.js';
import type { UndoGiven } from '../../../../../src/write/general/path.js';
import type { Rec } from '../../../../../src/write/general/rules/index.js';
import { reverseCreate } from '../../../../../src/write/general/money/reverse/index.js';
import { attemptOf } from '../../settle/undo-rig.js';
import { ORIGINALS, totalled, type Kind } from './rig.js';

const HOME: Prefs = { multiCurrency: false, homeCurrency: 'USD', bookCloseDate: '2026-10-31' };
const MULTI: Prefs = { multiCurrency: true, homeCurrency: 'USD', bookCloseDate: '2026-10-31' };
const ACCOUNTS: Record<string, Rec> = {
  '32': { Id: '32', AccountType: 'Accounts Receivable' },
  '35': { Id: '35', AccountType: 'Bank', CurrencyRef: { value: 'USD' } },
  '37': { Id: '37', AccountType: 'Bank', CurrencyRef: { value: 'USD' } },
  '40': { Id: '40', AccountType: 'Income', Classification: 'Revenue' },
  '77': { Id: '77', AccountType: 'Expense', Classification: 'Expense' },
  '84': { Id: '84', AccountType: 'Expense', Classification: 'Expense' },
  '90': { Id: '90', AccountType: 'Other Expense' },
  '91': { Id: '91', AccountType: 'Cost of Goods Sold' },
  '92': { Id: '92', AccountType: 'Fixed Asset', Classification: 'Expense' },
};
/** Reads from ACCOUNTS; `failing` ids fail as QuickBooks' 500 does, ids not there are missing. */
const books = (failing: string[] = []): ById & { asked: string[] } => {
  const asked: string[] = [];
  const read = (async (path: string, id: string) => {
    asked.push(`${path}/${id}`);
    if (failing.includes(id)) return { kind: 'failed', failure: { ok: false, reason: 'http-500' } };
    return ACCOUNTS[id] === undefined ? { kind: 'missing' } : { kind: 'found', record: ACCOUNTS[id] };
  }) as ById;
  return Object.assign(read, { asked });
};
const given = (kind: Kind | string, stored: Rec, { prefs = HOME, readById = books() }: { prefs?: Prefs; readById?: ById } = {}): UndoGiven => {
  const entity = kind in ORIGINALS ? ORIGINALS[kind as Kind].entity : kind;
  return { attempt: attemptOf({ entity, op: 'create', after: {}, id_after: String(stored.Id ?? '1'), sync_token_after: '0' }) as any, op: 'reverse', stored, prefs, readById };
};
const of = (kind: Kind, over: Rec = {}): Rec => totalled(ORIGINALS[kind].entity, ORIGINALS[kind].stored, over);
const FORK = { ok: false, reason: 'fork-error', detail: {} };
const NARROWED = { ok: false, reason: 'write:no-reversal', detail: { case: 'narrowed' } };
const jl = (side: unknown, account: unknown, amount: unknown): Rec => ({ DetailType: 'JournalEntryLineDetail', Amount: amount, JournalEntryLineDetail: { PostingType: side, AccountRef: { value: account } } });
const el = (account: string, amount: unknown, detail: Rec = {}): Rec => ({ DetailType: 'AccountBasedExpenseLineDetail', Amount: amount, AccountBasedExpenseLineDetail: { AccountRef: { value: account }, ...detail } });
const dl = (account: unknown, amount: unknown, detail: Rec = {}): Rec => ({ Amount: amount, DepositLineDetail: { AccountRef: { value: account }, ...detail } });

describe('what QuickBooks would not store is fork-error, and nothing is sent', () => {
  it.each<[string, Kind | string, Rec]>([
    ['an entity with no row', 'Vendor', { Id: '5102', TxnDate: '2026-12-01' }],
    ['no TxnDate', 'journalentry', of('journalentry', { TxnDate: undefined })],
    ['an Id that is no text', 'journalentry', of('journalentry', { Id: 6402 })],
    ['a journal line with no detail', 'journalentry', of('journalentry', { Line: [{ DetailType: 'JournalEntryLineDetail', Amount: 5 }] })],
    ['a journal line of neither side', 'journalentry', of('journalentry', { Line: [jl('constructor', '77', 5)] })],
    ['a journal line with no account', 'journalentry', of('journalentry', { Line: [jl('Debit', undefined, 5)] })],
    ['a journal line with no amount', 'journalentry', of('journalentry', { Line: [jl('Debit', '77', 'x')] })],
    ['a journal with no lines', 'journalentry', of('journalentry', { Line: [] })],
    ['a card line with no amount', 'card', of('card', { Line: [el('77', null)] })],
    ['a cash line with no amount', 'cash', of('cash', { Line: [el('77', 'x')] })],
    ['a Transfer with no from-account', 'transfer', of('transfer', { FromAccountRef: undefined })],
    ['a Transfer with no amount', 'transfer', of('transfer', { Amount: undefined })],
    ['a Deposit with no deposit account', 'deposit', of('deposit', { DepositToAccountRef: { value: 'x' } })],
    ['a Deposit line with no account', 'deposit', of('deposit', { Line: [dl(undefined, 5)] })],
    ['a Deposit line whose amount is no number', 'deposit', of('deposit', { Line: [dl('40', 'x')], TotalAmt: 90 })],
    ['a Transfer with no to-account', 'transfer', of('transfer', { ToAccountRef: undefined })],
    ['a Deposit line with no detail', 'deposit', of('deposit', { Line: [{ Amount: 5 }] })],
    ['a Deposit with no lines', 'deposit', of('deposit', { Line: [] })],
    ['a CashBack with no amount', 'deposit', of('deposit', { CashBack: { AccountRef: { value: '37' } } })],
    ['a CashBack with no account', 'deposit', of('deposit', { CashBack: { Amount: 10 } })],
  ])('%s', async (_name, kind, stored) => {
    expect(await reverseCreate(given(kind, stored))).toEqual(FORK);
  });
});

describe('outside a row, by the hook alone', () => {
  it.each<[string, Kind, Rec, Prefs]>([
    ['a Credit on a cash Purchase', 'cash', of('cash', { Credit: true }), HOME],
    ['a payment type of none of the three', 'cash', of('cash', { PaymentType: 'Other' }), HOME],
    ['a card Purchase with no lines', 'card', of('card', { Line: [] }), HOME],
    ['a card Purchase with no account', 'card', of('card', { AccountRef: undefined }), HOME],
    ['a payee with no type', 'card', of('card', { EntityRef: { value: '5101' } }), HOME],
    ['a journal Entity that is no object', 'journalentry', of('journalentry', { Line: [{ ...jl('Debit', '77', 5), JournalEntryLineDetail: { PostingType: 'Debit', AccountRef: { value: '77' }, Entity: 'x' } }] }), HOME],
    ['a deposit Entity with no id', 'deposit', of('deposit', { Line: [dl('40', 5, { Entity: { type: 'Customer' } })] }), HOME],
    ['a multi-currency company with no home currency', 'cash', of('cash'), { ...MULTI, homeCurrency: null }],
    ['a multi-currency record with no currency', 'deposit', of('deposit', { CurrencyRef: undefined }), MULTI],
    ['a journal line of another kind than a journal or description line', 'journalentry', of('journalentry', { Line: [{ DetailType: 'TaxLineDetail', Amount: 5 }] }), HOME],
    ['a second line amount in a fraction of a cent', 'card', of('card', { Line: [el('77', 42), el('84', 20.005)], TotalAmt: 62.005 }), HOME],
    ['a cash Purchase with no paying account', 'cash', of('cash', { AccountRef: undefined }), HOME],
    ['a payee with a type and no id', 'card', of('card', { EntityRef: { type: 'Vendor' } }), HOME],
    ['a payee that is no object', 'cash', of('cash', { EntityRef: 'x' }), HOME],
    ['a card line since marked billable', 'card', of('card', { Line: [el('77', 42), el('84', 20, { CustomerRef: { value: '5201' }, BillableStatus: 'Billable' })] }), HOME],
    ['a Credit line already billed', 'credit', of('credit', { Line: [el('77', 42, { CustomerRef: { value: '5201' }, BillableStatus: 'HasBeenBilled' })] }), HOME],
    ['a Journal Entry with tax on its header', 'journalentry', of('journalentry', { TxnTaxDetail: { TotalTax: 5 } }), HOME],
    ['a Journal Entry with a tax line on its header', 'journalentry', of('journalentry', { TxnTaxDetail: { TaxLine: [{ Amount: 0 }] } }), HOME],
    ['a journal line since marked billable', 'journalentry', of('journalentry', { Line: [...(ORIGINALS.journalentry.stored.Line as Rec[]), { ...jl('Debit', '84', 0), JournalEntryLineDetail: { PostingType: 'Debit', AccountRef: { value: '84' }, BillableStatus: 'Billable' } }] }), HOME],
    ['a journal line already billed', 'journalentry', of('journalentry', { Line: [...(ORIGINALS.journalentry.stored.Line as Rec[]), { ...jl('Debit', '84', 0), JournalEntryLineDetail: { PostingType: 'Debit', AccountRef: { value: '84' }, BillableStatus: 'HasBeenBilled' } }] }), HOME],
    ['a line amount in a fraction of a cent', 'card', of('card', { Line: [el('77', 42.005), el('84', 20)], TotalAmt: 62.005 }), HOME],
    ['a CashBack in a fraction of a cent', 'deposit', of('deposit', { CashBack: { AccountRef: { value: '37' }, Amount: '10.001' }, TotalAmt: 89.999 }), HOME],
    ['a Transfer amount in a fraction of a cent', 'transfer', of('transfer', { Amount: 300.001 }), HOME],
    ['a card total other than its lines', 'card', of('card', { TotalAmt: 70 }), HOME],
    ['a card total not held', 'card', of('card', { TotalAmt: undefined }), HOME],
    ['a cash total other than its lines', 'cash', of('cash', { TotalAmt: 70 }), HOME],
    ['a deposit total other than its lines less cash back', 'deposit', of('deposit', { TotalAmt: 100 }), HOME],
  ])('%s', async (_name, kind, stored, prefs) => {
    expect(await reverseCreate(given(kind, stored, { prefs }))).toEqual(NARROWED);
  });
  it.each(['90', '91', '92'])('a customer on expense account %s (DJ6, by type or classification)', async (account) => {
    expect(await reverseCreate(given('deposit', of('deposit', { Line: [dl(account, 5, { Entity: { value: '5201', type: 'Customer' } })] })))).toEqual(NARROWED);
  });
  it.each<[string, Kind, Rec, Prefs]>([
    ['a cash line account', 'cash', of('cash', { Line: [el('77', 5), el('98', 5)] }), HOME],
    ['a deposit account a customer names', 'deposit', of('deposit', { Line: [dl('98', 5, { Entity: { value: '5201', type: 'Customer' } })] }), HOME],
    ['a transfer account', 'transfer', of('transfer', { FromAccountRef: { value: '98' } }), MULTI],
  ])('%s read with no AccountType is judged by no guard, and refuses (L-SEC-2)', async (_name, kind, stored, prefs) => {
    ACCOUNTS['98'] = { Id: '98', Classification: 'Asset', CurrencyRef: { value: 'USD' } };
    try {
      expect(await reverseCreate(given(kind, stored, { prefs }))).toEqual(NARROWED);
    } finally {
      delete ACCOUNTS['98'];
    }
  });
  it('a description-only journal line posts nothing, and the entry goes without it', async () => {
    const lines = [...(ORIGINALS.journalentry.stored.Line as Rec[]), { Id: '9', DetailType: 'DescriptionOnly', Description: 'a note', DescriptionLineDetail: {} }];
    const answer: any = await reverseCreate(given('journalentry', of('journalentry', { Line: lines })));
    expect(answer.ok).toBe(true);
    expect(answer.fields.Line.map((line: any) => line.DetailType)).toEqual(['JournalEntryLineDetail', 'JournalEntryLineDetail', 'JournalEntryLineDetail']);
  });
  it.each([['TaxCodeRef', { value: 'TAX' }], ['TaxAmount', 1], ['TaxApplicableOn', 'Sales'], ['TaxInclusiveAmt', 1]])('a journal line holding %s (D10)', async (part, value) => {
    const taxed = { ...jl('Debit', '84', 0), JournalEntryLineDetail: { PostingType: 'Debit', AccountRef: { value: '84' }, [part]: value } };
    expect(await reverseCreate(given('journalentry', of('journalentry', { Line: [...(ORIGINALS.journalentry.stored.Line as Rec[]), taxed] })))).toEqual(NARROWED);
  });
  it('a linked Bill answers its own steps: the type is judged before the link (decision steps 1, 3)', async () => {
    expect(await reverseCreate(given('Bill', { Id: '6202', TxnDate: '2026-12-01', TotalAmt: 20, Balance: 0, LinkedTxn: [{ TxnId: '1', TxnType: 'BillPaymentCheck' }] }))).toEqual({ ok: false, reason: 'write:no-reversal', detail: { case: 'bill' } });
  });
  it('a journal line marked NotBillable goes', async () => {
    const line = { ...jl('Debit', '84', 0), JournalEntryLineDetail: { PostingType: 'Debit', AccountRef: { value: '84' }, BillableStatus: 'NotBillable' } };
    expect((await reverseCreate(given('journalentry', of('journalentry', { Line: [...(ORIGINALS.journalentry.stored.Line as Rec[]), line] })))).ok).toBe(true);
  });
  it('a Journal Entry whose tax detail holds nothing, and a card line marked NotBillable, go', async () => {
    expect((await reverseCreate(given('journalentry', of('journalentry', { TxnTaxDetail: { TotalTax: 0 } })))).ok).toBe(true);
    expect((await reverseCreate(given('card', of('card', { Line: [el('77', 62, { CustomerRef: { value: '5201' }, BillableStatus: 'NotBillable' })] })))).ok).toBe(true);
  });
  it('a vendor on an expense account is no billable line, and goes', async () => {
    expect((await reverseCreate(given('deposit', of('deposit', { Line: [dl('77', 5, { Entity: { value: '5101', type: 'VENDOR' } })] })))).ok).toBe(true);
  });
});

describe('an account it reads', () => {
  it.each<[string, Kind, Rec, string]>([
    ['a cash line account', 'cash', of('cash', { Line: [el('77', 5), el('99', 5)] }), '99'],
    ['a deposit line account a customer names', 'deposit', of('deposit', { Line: [dl('99', 5, { Entity: { value: '5201', type: 'Customer' } })] }), '99'],
    ['a transfer account', 'transfer', of('transfer', { ToAccountRef: { value: '99' } }), '99'],
  ])('%s gone: write:not-found; failing: its own reason', async (_name, kind, stored, id) => {
    const prefs = kind === 'transfer' ? MULTI : HOME;
    expect(await reverseCreate(given(kind, stored, { prefs }))).toEqual({ ok: false, reason: 'write:not-found', detail: {} });
    ACCOUNTS[id] = { Id: id, AccountType: 'Expense' };
    try {
      expect(await reverseCreate(given(kind, stored, { prefs, readById: books([id]) }))).toEqual({ ok: false, reason: 'http-500' });
    } finally {
      delete ACCOUNTS[id];
    }
  });
  it('a transfer in a company of one currency reads no account', async () => {
    const readById = books();
    expect((await reverseCreate(given('transfer', of('transfer'), { readById }))).ok).toBe(true);
    expect(readById.asked).toEqual([]);
  });
});

describe('a negative amount posts the other side', () => {
  const sides = (answer: any): string[] => answer.fields.Line.map((line: any) => `${line.JournalEntryLineDetail.PostingType} ${line.JournalEntryLineDetail.AccountRef.value} ${line.Amount}`);
  it('a journal line', async () => {
    expect(sides(await reverseCreate(given('journalentry', of('journalentry', { Line: [jl('Debit', '77', 30), jl('Debit', '84', -10), jl('Credit', '35', 20)] }))))).toEqual(['Credit 77 30', 'Debit 84 10', 'Debit 35 20']);
  });
  it('a cash line', async () => {
    expect(sides(await reverseCreate(given('cash', of('cash', { Line: [el('77', 50), el('84', -20)] }))))).toEqual(['Credit 77 50', 'Debit 84 20', 'Debit 35 30']);
  });
  it('a deposit line, and a deposit that is all cash back', async () => {
    expect(sides(await reverseCreate(given('deposit', of('deposit', { Line: [dl('40', 30), dl('84', -10)], CashBack: { AccountRef: { value: '37' }, Amount: '40' } }))))).toEqual([
      'Debit 40 30',
      'Credit 84 10',
      'Credit 37 40',
      'Debit 35 20',
    ]);
  });
});

describe('spec review 4', () => {
  it.each([['VendorCredit', 'vendorcredit'], ['BillPayment', 'billpayment']])('a linked %s answers its own steps (S25)', async (entity, kase) => {
    const stored = { Id: '6202', TxnDate: '2026-12-01', TotalAmt: 20, Balance: 0, LinkedTxn: [{ TxnId: '1', TxnType: 'Bill' }] };
    expect(await reverseCreate(given(entity, stored))).toEqual({ ok: false, reason: 'write:no-reversal', detail: { case: kase } });
  });
  it('a description-only journal line holding a tax code goes (D9, S27)', async () => {
    const note = { Id: '9', DetailType: 'DescriptionOnly', Description: 'a note', DescriptionLineDetail: { TaxCodeRef: { value: 'TAX' } } };
    const answer: any = await reverseCreate(given('journalentry', of('journalentry', { Line: [...(ORIGINALS.journalentry.stored.Line as Rec[]), note] })));
    expect(answer.ok).toBe(true);
    expect(answer.fields.Line).toHaveLength(3);
  });
});

describe('arms the fixtures miss', () => {
  it('a deposit line whose Entity is no object is outside the row (DK5)', async () => {
    const line = { Id: '1', DetailType: 'DepositLineDetail', ...dl('40', 90, { Entity: 'Fixture Vendor' }) };
    expect(await reverseCreate(given('deposit', of('deposit', { Line: [line], CashBack: undefined, TotalAmt: 90 })))).toMatchObject({ ok: false, reason: 'write:no-reversal', detail: { case: 'narrowed' } });
  });
  it('a CashBack that is no object is a shape QuickBooks would not store', async () => {
    expect(await reverseCreate(given('deposit', of('deposit', { CashBack: 10, TotalAmt: 90 })))).toMatchObject({ ok: false, reason: 'fork-error' });
  });
});

describe('task review 1', () => {
  it('a linked record holding a fraction of a cent answers linked: the link is judged before the cents (decision steps 3, 4)', async () => {
    const stored = of('card', { Line: [el('77', 42.005), el('84', 20)], TotalAmt: 62.005, LinkedTxn: [{ TxnId: '1', TxnType: 'Bill' }] });
    expect(await reverseCreate(given('card', stored))).toEqual({ ok: false, reason: 'write:no-reversal', detail: { case: 'linked' } });
  });
  it('a journal line in a fraction of a cent is outside the row (D5)', async () => {
    expect(await reverseCreate(given('journalentry', of('journalentry', { Line: [jl('Debit', '77', 30.005), jl('Credit', '35', 30.005)] })))).toEqual(NARROWED);
  });
  it.each([148589521.64, 999999999.99, 12345678901.23])('a whole-cent amount of %s is reversed, not read as a fraction of a cent (D5)', async (amount) => {
    const answer: any = await reverseCreate(given('journalentry', of('journalentry', { Line: [jl('Debit', '77', amount), jl('Credit', '35', amount)] })));
    expect(answer.ok).toBe(true);
    expect(answer.fields.Line.map((line: any) => line.Amount)).toEqual([amount, amount]);
  });
  it('the note names the stored Id as it is held (decision step 6)', async () => {
    const answer: any = await reverseCreate(given('journalentry', of('journalentry', { Id: '06402' })));
    expect(answer.fields.PrivateNote).toMatch(/^Reverses JournalEntry 06402 \(Stacksbot, /);
  });
});
