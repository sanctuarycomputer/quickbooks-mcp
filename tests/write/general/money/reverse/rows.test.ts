// Sanctuary Computer (quickbooks-mcp-436): each money create undone by its one reversing record, contract 1.4 §27 Reversals, through the
// started server: what is sent cancels every posting of the record as it stands now, line by line.
import { describe, expect, it, jest } from '@jest/globals';
import type { Rec } from '../../../../../src/write/general/rules/index.js';
import { writeRig } from '../../../write-rig.js';
import { keyOf, undoFixture } from '../../settle/undo-rig.js';
import { DATE, flip, KINDS, ORIGINALS, postings, resultOf, reversing, sorted } from './rig.js';

jest.setTimeout(30000);
const rig = writeRig();

describe('each type, reversed (contract 1.4 §27 Reversals)', () => {
  it.each(KINDS)('%s: the fixture answer, and every posting reversed', async (kind) => {
    const u = reversing(rig, kind);
    expect(await u.undo()).toEqual(undoFixture(ORIGINALS[kind].fixture));
    // Each line's account, amount and side: the reversal posts exactly the opposite of the record.
    expect(sorted(postings(u.entity(), u.body()))).toEqual(sorted(flip(postings(ORIGINALS[kind].entity, u.record))));
  });

  it.each(KINDS)("%s: dated the original's TxnDate, its note naming the type, Id and receipt; a reverse intent of the reversing entity", async (kind) => {
    const u = reversing(rig, kind);
    const answer = await u.undo();
    // The intent first: the ledger records it whatever it answers, so a wrong one is seen here, not as the refusal it brings.
    expect(u.g.intents()).toMatchObject([{ entity: u.entity(), op: 'reverse', id: null, sync_token: null, undo_of: keyOf(u.attempt) }]);
    expect(resultOf(answer)).toBe('sent');
    const { TxnDate, PrivateNote } = u.body();
    expect([TxnDate, PrivateNote]).toEqual([DATE, `Reverses ${ORIGINALS[kind].entity} ${ORIGINALS[kind].id} (Stacksbot, ${keyOf(u.attempt)})`]);
  });

  it('a Cash Purchase is reversed as a Check is: the fixture answer, every posting reversed', async () => {
    const u = reversing(rig, 'cash', { PaymentType: 'Cash' });
    expect(await u.undo()).toEqual(undoFixture(ORIGINALS.cash.fixture));
    expect(sorted(postings('JournalEntry', u.body()))).toEqual(sorted(flip(postings('Purchase', u.record))));
  });

  it('a record edited since its create is reversed as it stands now, not as its receipt says (DB9)', async () => {
    const made = ORIGINALS.journalentry.stored.Line;
    const edited = { SyncToken: '3', Line: [{ Id: '0', DetailType: 'JournalEntryLineDetail', Amount: 70, JournalEntryLineDetail: { PostingType: 'Credit', AccountRef: { value: '84' } } }, { Id: '1', DetailType: 'JournalEntryLineDetail', Amount: 70, JournalEntryLineDetail: { PostingType: 'Debit', AccountRef: { value: '37' } } }] };
    const u = reversing(rig, 'journalentry', edited, {}, { TxnDate: DATE, Line: made });
    expect(resultOf(await u.undo())).toBe('sent');
    expect(sorted(postings('JournalEntry', u.body()))).toEqual(sorted([{ account: '84', side: 'Debit', cents: 7000 }, { account: '37', side: 'Credit', cents: 7000 }]));
  });
});

/** Customer 5201 and a Vendor of the same id (ids overlap across types, design §7): a payee sent as the wrong type names the other one. */
const twins = (u: ReturnType<typeof reversing>) => {
  u.g.books['vendor/5201'] = { Vendor: { Id: '5201', SyncToken: '0', DisplayName: 'Twin Vendor' } };
  return u;
};
const CUSTOMER_REF = { value: '5201', name: 'Fixture Customer' };

describe('each carried payee keeps the type the stored record gives it (GJ10)', () => {
  it("a Journal Entry line's Customer", async () => {
    const lines = ORIGINALS.journalentry.stored.Line as any[];
    const customer = { ...lines[2], JournalEntryLineDetail: { ...lines[2].JournalEntryLineDetail, Entity: { Type: 'Customer', EntityRef: CUSTOMER_REF } } };
    const u = twins(reversing(rig, 'journalentry', { Line: [lines[0], lines[1], customer] }));
    expect(resultOf(await u.undo())).toBe('sent');
    expect((u.body() as any).Line[2].JournalEntryLineDetail.Entity).toEqual({ Type: 'Customer', EntityRef: CUSTOMER_REF });
  });
  it.each(['card', 'credit'] as const)("a %s Purchase's Customer payee", async (kind) => {
    const u = twins(reversing(rig, kind, { EntityRef: { ...CUSTOMER_REF, type: 'Customer' } }));
    expect(resultOf(await u.undo())).toBe('sent');
    expect((u.body() as any).EntityRef).toEqual({ ...CUSTOMER_REF, type: 'Customer' });
  });
  it("a cash Purchase's Customer payee, on the paying line", async () => {
    const u = twins(reversing(rig, 'cash', { EntityRef: { ...CUSTOMER_REF, type: 'Customer' } }));
    expect(resultOf(await u.undo())).toBe('sent');
    expect((u.body() as any).Line[2].JournalEntryLineDetail.Entity).toEqual({ Type: 'Customer', EntityRef: CUSTOMER_REF });
  });
  it("a Deposit line's customer, stored in capitals, against a vendor of the same id", async () => {
    const u = twins(reversing(rig, 'deposit'));
    expect(resultOf(await u.undo())).toBe('sent');
    expect((u.body() as any).Line[0].JournalEntryLineDetail.Entity).toEqual({ Type: 'Customer', EntityRef: CUSTOMER_REF });
  });
});

describe('what each row carries (design §7)', () => {
  const lineDetails = (body: any): Rec[] => body.Line.map((line: any) => line.JournalEntryLineDetail);
  const JOURNAL = ORIGINALS.journalentry.stored.Line as any[];
  it("a Journal Entry: each line's account, Entity with the stored Type, class and department; the currency and rate as stored", async () => {
    const departed = { ...JOURNAL[2], JournalEntryLineDetail: { ...JOURNAL[2].JournalEntryLineDetail, DepartmentRef: { value: '3' } } };
    const u = reversing(rig, 'journalentry', { ExchangeRate: 1.25, Line: [JOURNAL[0], JOURNAL[1], departed] });
    expect(resultOf(await u.undo())).toBe('sent');
    const body: any = u.body();
    expect(lineDetails(body)).toEqual([
      { PostingType: 'Credit', AccountRef: { value: '77' }, ClassRef: { value: '12' } },
      { PostingType: 'Credit', AccountRef: { value: '84' } },
      { PostingType: 'Debit', AccountRef: { value: '35' }, Entity: { Type: 'Vendor', EntityRef: { value: '5101', name: 'Fixture Vendor' } }, DepartmentRef: { value: '3' } },
    ]);
    expect([body.CurrencyRef, body.ExchangeRate]).toEqual([{ value: 'USD' }, 1.25]);
  });
  it('a Journal Entry with no rate and no Adjustment sends neither', async () => {
    const u = reversing(rig, 'journalentry');
    expect(resultOf(await u.undo())).toBe('sent');
    expect(Object.keys(u.body()).filter((name) => name === 'ExchangeRate' || name === 'Adjustment')).toEqual([]);
  });
  it('an adjusting Journal Entry is reversed by an adjusting one', async () => {
    const u = reversing(rig, 'journalentry', { Adjustment: true });
    expect(resultOf(await u.undo())).toBe('sent');
    expect((u.body() as any).Adjustment).toBe(true);
  });
  // A company of more than one currency, the original in euros: what is sent is the original's currency and rate, never the home one.
  const MULTI = { Preferences: { AccountingInfoPrefs: { BookCloseDate: '2026-10-31' }, CurrencyPrefs: { MultiCurrencyEnabled: true, HomeCurrency: { value: 'USD' } } } };
  it.each(['journalentry', 'card', 'credit'] as const)('a %s in a foreign currency: its currency and rate as stored', async (kind) => {
    const u = reversing(rig, kind, { CurrencyRef: { value: 'EUR', name: 'Euro' }, ExchangeRate: 1.1 });
    u.g.books.preferences = MULTI;
    expect(resultOf(await u.undo())).toBe('sent');
    const body: any = u.body();
    expect([body.CurrencyRef, body.ExchangeRate]).toEqual([{ value: 'EUR' }, 1.1]);
  });
  it.each([
    ['card', true],
    ['credit', undefined],
  ] as const)('a %s Purchase: the account, lines and payee, its department, currency and rate; Credit %s', async (kind, credit) => {
    const u = reversing(rig, kind, { DepartmentRef: { value: '3' }, ExchangeRate: 1.25, PaymentMethodRef: { value: '9' }, DocNumber: 'D1' });
    expect(resultOf(await u.undo())).toBe('sent');
    const body: any = u.body();
    expect(body.Credit).toBe(credit);
    expect([body.PaymentType, body.AccountRef, body.EntityRef, body.DepartmentRef, body.CurrencyRef, body.ExchangeRate]).toEqual(['CreditCard', { value: '36' }, { value: '5101', name: 'Fixture Vendor', type: 'Vendor' }, { value: '3' }, { value: 'USD' }, 1.25]);
    // Neither what the row doesn't name nor QuickBooks' own line parts.
    expect([body.PaymentMethodRef, body.DocNumber]).toEqual([undefined, undefined]);
    expect(body.Line[0]).toEqual({ DetailType: 'AccountBasedExpenseLineDetail', Amount: 42, Description: 'line 42', AccountBasedExpenseLineDetail: { AccountRef: { value: '77' }, ...(kind === 'card' ? { ClassRef: { value: '12' } } : {}) } });
  });
  it.each(['card', 'credit'] as const)('a %s Purchase with no payee goes with none (spec D3)', async (kind) => {
    const u = reversing(rig, kind, { EntityRef: undefined });
    expect(resultOf(await u.undo())).toBe('sent');
    expect(Object.keys(u.body())).not.toContain('EntityRef');
  });
  it('a cash Purchase with no payee goes, its paying line naming none (spec D3)', async () => {
    const u = reversing(rig, 'cash', { EntityRef: undefined });
    expect(resultOf(await u.undo())).toBe('sent');
    expect((u.body() as any).Line[2].JournalEntryLineDetail).toEqual({ PostingType: 'Debit', AccountRef: { value: '35' } });
  });
  it("a card line's customer is carried with its account and class", async () => {
    const lines = ORIGINALS.card.stored.Line as any[];
    const billed = { ...lines[1], AccountBasedExpenseLineDetail: { ...lines[1].AccountBasedExpenseLineDetail, CustomerRef: CUSTOMER_REF } };
    const u = reversing(rig, 'card', { Line: [lines[0], billed] });
    expect(resultOf(await u.undo())).toBe('sent');
    expect((u.body() as any).Line[1].AccountBasedExpenseLineDetail).toEqual({ AccountRef: { value: '84' }, CustomerRef: { value: '5201' } });
  });
  it("cash or check: each expense line's account, amount and class with the header's department, no Entity; the paying line names the payee", async () => {
    const u = reversing(rig, 'cash', { DepartmentRef: { value: '3' } });
    expect(resultOf(await u.undo())).toBe('sent');
    expect(lineDetails(u.body())).toEqual([
      { PostingType: 'Credit', AccountRef: { value: '77' }, ClassRef: { value: '12' }, DepartmentRef: { value: '3' } },
      { PostingType: 'Credit', AccountRef: { value: '84' }, DepartmentRef: { value: '3' } },
      { PostingType: 'Debit', AccountRef: { value: '35' }, Entity: { Type: 'Vendor', EntityRef: { value: '5101', name: 'Fixture Vendor' } }, DepartmentRef: { value: '3' } },
    ]);
  });
  it("a Deposit: each line's Entity with its stored type (GJ10) and class, CashBack's line, the header's department", async () => {
    const u = reversing(rig, 'deposit', { DepartmentRef: { value: '3' } });
    expect(resultOf(await u.undo())).toBe('sent');
    expect(lineDetails(u.body())).toEqual([
      { PostingType: 'Debit', AccountRef: { value: '40' }, Entity: { Type: 'Customer', EntityRef: { value: '5201', name: 'Fixture Customer' } }, ClassRef: { value: '12' }, DepartmentRef: { value: '3' } },
      { PostingType: 'Debit', AccountRef: { value: '40' }, DepartmentRef: { value: '3' } },
      { PostingType: 'Credit', AccountRef: { value: '37' }, DepartmentRef: { value: '3' } },
      { PostingType: 'Credit', AccountRef: { value: '35' }, DepartmentRef: { value: '3' } },
    ]);
  });
  it('a Transfer: its accounts swapped, its amount', async () => {
    const u = reversing(rig, 'transfer');
    expect(resultOf(await u.undo())).toBe('sent');
    const { FromAccountRef, ToAccountRef, Amount } = u.body();
    expect([FromAccountRef, ToAccountRef, Amount]).toEqual([{ value: '37' }, { value: '35' }, 300]);
  });
});

describe('review focus', () => {
  const account = (amount: number) => ({ Id: String(amount), LineNum: 1, DetailType: 'AccountBasedExpenseLineDetail', Amount: amount, AccountBasedExpenseLineDetail: { AccountRef: { value: '77' } } });
  const jline = (side: string, account: string, amount: number) => ({ Id: `${side}${amount}`, DetailType: 'JournalEntryLineDetail', Amount: amount, JournalEntryLineDetail: { PostingType: side, AccountRef: { value: account } } });

  it('lines of 0.1 and 0.2 against a total of 0.3 are reversed, added in cents (review focus 1)', async () => {
    const u = reversing(rig, 'card', { Line: [account(0.1), account(0.2)], TotalAmt: 0.3 });
    expect(resultOf(await u.undo())).toBe('sent');
    expect((u.body() as any).Line.map((line: any) => line.Amount)).toEqual([0.1, 0.2]);
  });

  it('a large amount is sent to the cent, both sides (review focus 2)', async () => {
    const u = reversing(rig, 'journalentry', { Line: [jline('Debit', '77', 98765432.1), jline('Credit', '35', 98765432.1)] });
    expect(resultOf(await u.undo())).toBe('sent');
    const sent = sorted(postings('JournalEntry', u.body()));
    expect(sent).toEqual(sorted(flip(postings('JournalEntry', u.record))));
    expect(sent.map((posting) => posting.cents)).toEqual([9876543210, 9876543210]);
  });

  it('a payee made inactive since is named all the same: the hook reads no Active (review focus 3)', async () => {
    const u = reversing(rig, 'journalentry');
    u.g.books['vendor/5101'] = { Vendor: { Id: '5101', SyncToken: '2', DisplayName: 'Fixture Vendor', Active: false, Balance: 0 } } as any;
    expect(resultOf(await u.undo())).toBe('sent');
    expect((u.body() as any).Line[2].JournalEntryLineDetail.Entity.EntityRef.value).toBe('5101');
  });

  it('two lines on one account and side are reversed as two lines (review focus 4)', async () => {
    const u = reversing(rig, 'journalentry', { Line: [jline('Debit', '77', 30), jline('Debit', '77', 20), jline('Credit', '35', 50)] });
    expect(resultOf(await u.undo())).toBe('sent');
    const lines = (u.body() as any).Line.map((line: any) => [line.JournalEntryLineDetail.AccountRef.value, line.JournalEntryLineDetail.PostingType, line.Amount]);
    expect(lines).toEqual([['77', 'Credit', 30], ['77', 'Credit', 20], ['35', 'Debit', 50]]);
  });

  it("the original's own note isn't carried (review focus 5)", async () => {
    const u = reversing(rig, 'journalentry', { PrivateNote: 'paid by card' });
    expect(resultOf(await u.undo())).toBe('sent');
    expect(u.body().PrivateNote).toBe(`Reverses JournalEntry 6402 (Stacksbot, ${keyOf(u.attempt)})`);
  });
});

describe('arms the fixtures miss', () => {
  const MULTI = { Preferences: { AccountingInfoPrefs: { BookCloseDate: '2026-10-31' }, CurrencyPrefs: { MultiCurrencyEnabled: true, HomeCurrency: { value: 'USD' } } } };

  it('a Transfer between two home-currency accounts in a multi-currency company is reversed', async () => {
    const u = reversing(rig, 'transfer');
    u.g.books.preferences = MULTI;
    for (const id of ['35', '37']) u.g.books[`account/${id}`] = { Account: { Id: id, SyncToken: '0', AccountType: 'Bank', AccountSubType: 'Checking', CurrencyRef: { value: 'USD' } } };
    expect(resultOf(await u.undo())).toBe('sent');
    const { FromAccountRef, ToAccountRef, Amount } = u.body();
    expect([FromAccountRef, ToAccountRef, Amount]).toEqual([{ value: '37' }, { value: '35' }, 300]);
  });

  it('a Deposit with no CashBack: every posting reversed, no cash back line', async () => {
    const u = reversing(rig, 'deposit', { CashBack: undefined });
    expect(resultOf(await u.undo())).toBe('sent');
    expect(sorted(postings('JournalEntry', u.body()))).toEqual(sorted(flip(postings('Deposit', u.record))));
    expect((u.body() as any).Line.map((line: any) => line.JournalEntryLineDetail.AccountRef.value)).not.toContain('37');
  });

  it('a Journal Entry holding no currency sends none', async () => {
    const u = reversing(rig, 'journalentry', { CurrencyRef: undefined });
    expect(resultOf(await u.undo())).toBe('sent');
    expect(u.body()).not.toHaveProperty('CurrencyRef');
  });
});
