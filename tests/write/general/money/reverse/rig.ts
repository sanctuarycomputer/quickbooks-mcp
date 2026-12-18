// Sanctuary Computer (quickbooks-mcp-436): the money creates a reversal undoes, as QuickBooks holds them now, each undone through the started
// server by `qbo_undo_write` with the money family's own `UNDO_CREATE`. Ids, keys and fixtures are contract 1.4's (General fixture values).
import type { GeneralFamilies } from '../../../../../src/write/general/family.js';
import { REAL_FAMILIES } from '../../../../../src/write/general/registry.js';
import type { Rec } from '../../../../../src/write/general/rules/index.js';
import type { Rig } from '../../../write-rig.js';
import type { GeneralScript } from '../../receipt-rig.js';
import { attemptOf, textOf } from '../../settle/undo-rig.js';
import { shipped, undoTool } from '../../undo/tool-rig.js';

export const CLOSE_DATE = '2026-10-31';
export const DATE = '2026-12-01';
const USD = { value: 'USD', name: 'United States Dollar' };
const VENDOR = { value: '5101', name: 'Fixture Vendor', type: 'Vendor' };
const expense = (account: string, amount: number, detail: Rec = {}): Rec => ({
  Id: String(amount),
  LineNum: 1,
  DetailType: 'AccountBasedExpenseLineDetail',
  Amount: amount,
  Description: `line ${amount}`,
  AccountBasedExpenseLineDetail: { AccountRef: { value: account, name: `Account ${account}` }, BillableStatus: 'NotBillable', TaxCodeRef: { value: 'NON' }, ...detail },
});
const journal = (side: string, account: string, amount: number, detail: Rec = {}): Rec => ({
  Id: String(amount),
  DetailType: 'JournalEntryLineDetail',
  Amount: amount,
  JournalEntryLineDetail: { PostingType: side, AccountRef: { value: account, name: `Account ${account}` }, ...detail },
});
const deposited = (account: string, amount: number, detail: Rec = {}): Rec => ({ Id: String(amount), LineNum: 1, DetailType: 'DepositLineDetail', Amount: amount, DepositLineDetail: { AccountRef: { value: account }, ...detail } });

export type Kind = 'journalentry' | 'card' | 'credit' | 'cash' | 'transfer' | 'deposit';
type Original = { entity: string; id: string; n: number; next: string; made: string; fixture: string; stored: Rec };
/** Each original, made by Stacksbot and stored with QuickBooks' own parts, and its reversal's receipt, Id and fixture. */
export const ORIGINALS: Record<Kind, Original> = {
  journalentry: {
    entity: 'JournalEntry',
    id: '6402',
    n: 1,
    next: 'quickbooks-write:garden3d:g:journalentry:new:0:2',
    made: '6403',
    fixture: 'reverse-journalentry-sent',
    stored: {
      Id: '6402',
      SyncToken: '0',
      TxnDate: DATE,
      CurrencyRef: USD,
      TotalAmt: 80,
      Line: [
        journal('Debit', '77', 50, { ClassRef: { value: '12' } }),
        journal('Debit', '84', 30),
        journal('Credit', '35', 80, { Entity: { Type: 'Vendor', EntityRef: { value: '5101', name: 'Fixture Vendor' } } }),
      ],
    },
  },
  card: {
    entity: 'Purchase',
    id: '6102',
    n: 1,
    next: 'quickbooks-write:garden3d:g:purchase:new:0:7',
    made: '6103',
    fixture: 'reverse-purchase-card-sent',
    stored: { Id: '6102', SyncToken: '0', TxnDate: DATE, PaymentType: 'CreditCard', AccountRef: { value: '36' }, EntityRef: VENDOR, CurrencyRef: USD, TotalAmt: 62, Line: [expense('77', 42, { ClassRef: { value: '12' } }), expense('84', 20)] },
  },
  credit: {
    entity: 'Purchase',
    id: '6102',
    n: 2,
    next: 'quickbooks-write:garden3d:g:purchase:new:0:8',
    made: '6104',
    fixture: 'reverse-purchase-credit-sent',
    stored: { Id: '6102', SyncToken: '0', TxnDate: DATE, PaymentType: 'CreditCard', Credit: true, AccountRef: { value: '36' }, EntityRef: VENDOR, CurrencyRef: USD, TotalAmt: 42, Line: [expense('77', 42)] },
  },
  cash: {
    entity: 'Purchase',
    id: '6102',
    n: 3,
    next: 'quickbooks-write:garden3d:g:journalentry:new:0:3',
    made: '6404',
    fixture: 'reverse-purchase-cash-sent',
    stored: { Id: '6102', SyncToken: '0', TxnDate: DATE, PaymentType: 'Check', AccountRef: { value: '35' }, EntityRef: VENDOR, CurrencyRef: USD, TotalAmt: 62, Line: [expense('77', 42, { ClassRef: { value: '12' } }), expense('84', 20)] },
  },
  transfer: {
    entity: 'Transfer',
    id: '6502',
    n: 1,
    next: 'quickbooks-write:garden3d:g:transfer:new:0:2',
    made: '6503',
    fixture: 'reverse-transfer-sent',
    stored: { Id: '6502', SyncToken: '0', TxnDate: DATE, FromAccountRef: { value: '35' }, ToAccountRef: { value: '37' }, Amount: 300, CurrencyRef: USD },
  },
  deposit: {
    entity: 'Deposit',
    id: '6602',
    n: 1,
    next: 'quickbooks-write:garden3d:g:journalentry:new:0:4',
    made: '6405',
    fixture: 'reverse-deposit-sent',
    stored: {
      Id: '6602',
      SyncToken: '0',
      TxnDate: DATE,
      DepositToAccountRef: { value: '35' },
      CurrencyRef: USD,
      TotalAmt: 90,
      Line: [deposited('40', 75, { Entity: { value: '5201', name: 'Fixture Customer', type: 'CUSTOMER' }, ClassRef: { value: '12' } }), deposited('40', 25)],
      CashBack: { AccountRef: { value: '37' }, Amount: 10 },
    },
  },
};
export const KINDS = Object.keys(ORIGINALS) as Kind[];

/**
 * `stored` with its `TotalAmt` what QuickBooks would hold for its lines (a Purchase's lines' sum; a Deposit's less `CashBack`) when `over`
 * changes the lines or cash back and names no total: so a case pins its own guard, never the total's.
 */
export function totalled(entity: string, stored: Rec, over: Rec): Rec {
  const merged: any = { ...stored, ...over };
  if ('TotalAmt' in over || !('Line' in over || 'CashBack' in over) || (entity !== 'Purchase' && entity !== 'Deposit')) return merged;
  const lines = ((merged.Line ?? []) as any[]).reduce((sum, line) => sum + Math.round(Number(line.Amount) * 100), 0);
  const back = entity === 'Deposit' && merged.CashBack !== undefined ? Math.round(Number(merged.CashBack.Amount) * 100) : 0;
  return { ...merged, TotalAmt: (lines - back) / 100 };
}

/** The families as they ship, the money family's undo of a create its own export, reached through the registry. */
export const families = (): GeneralFamilies => shipped({ money: REAL_FAMILIES.money.undoCreate });

/** The undo of `kind`'s create (its receipt's `after` as given), its original as `over` changes it; the reversal stored by QuickBooks with its contract Id. */
export function reversing(rig: Rig, kind: Kind, over: Rec = {}, script: GeneralScript = {}, after: Rec = { TxnDate: DATE }) {
  const { entity, id, n, next, made, stored } = ORIGINALS[kind];
  const attempt = attemptOf({ entity, op: 'create', n, after, id_after: id, sync_token_after: '0' });
  const u = undoTool(rig, attempt, next, script, families());
  const record = totalled(entity, stored, over);
  u.g.books[`${entity.toLowerCase()}/${id}`] = { [entity]: record };
  u.g.stores({ Id: made });
  return { ...u, attempt, record, entity: () => (kind === 'cash' || kind === 'deposit' ? 'JournalEntry' : entity) };
}

/** An undo's result as one word, `sent` or the like, or a refusal's first line (`reason: …`): an expect on it fails as itself, never a parse. */
export const resultOf = (result: Parameters<typeof textOf>[0]): string => {
  const text = textOf(result);
  return text.startsWith('{') ? String(JSON.parse(text).result) : text.split('\n')[0];
};

/** One posting to the books: an account, a side, an amount in cents. */
export type Posting = { account: string; side: 'Debit' | 'Credit'; cents: number };
const cents = (amount: unknown): number => Math.round(Number(amount) * 100);
const other = (side: 'Debit' | 'Credit'): 'Debit' | 'Credit' => (side === 'Debit' ? 'Credit' : 'Debit');
/**
 * What a record posts, read as an accountant would and written apart from the code under test: an expense line debits its account and the
 * paying account is credited, `Credit: true` the other way round; a deposit line credits its account, `CashBack` and the deposit account are
 * debited; a transfer credits its from-account. A negative amount posts the other side.
 */
export function postings(entity: string, record: any): Posting[] {
  const post = (account: string, side: 'Debit' | 'Credit', amount: unknown): Posting => {
    const value = cents(amount);
    return { account, side: value < 0 ? other(side) : side, cents: Math.abs(value) };
  };
  const lines = (record.Line ?? []) as any[];
  if (entity === 'JournalEntry') return lines.map((line) => post(line.JournalEntryLineDetail.AccountRef.value, line.JournalEntryLineDetail.PostingType, line.Amount));
  if (entity === 'Transfer') return [post(record.FromAccountRef.value, 'Credit', record.Amount), post(record.ToAccountRef.value, 'Debit', record.Amount)];
  if (entity === 'Purchase') {
    const side = record.Credit === true ? 'Credit' : 'Debit';
    const total = lines.reduce((sum, line) => sum + cents(line.Amount), 0) / 100;
    return [...lines.map((line) => post(line.AccountBasedExpenseLineDetail.AccountRef.value, side, line.Amount)), post(record.AccountRef.value, other(side), total)];
  }
  // Deposit.
  const back = record.CashBack === undefined ? 0 : cents(record.CashBack.Amount);
  const total = (lines.reduce((sum, line) => sum + cents(line.Amount), 0) - back) / 100;
  return [
    ...lines.map((line) => post(line.DepositLineDetail.AccountRef.value, 'Credit', line.Amount)),
    ...(record.CashBack === undefined ? [] : [post(record.CashBack.AccountRef.value, 'Debit', record.CashBack.Amount)]),
    post(record.DepositToAccountRef.value, 'Debit', total),
  ];
}
/** Postings in one order, for comparing two lists as sets. */
export const sorted = (list: Posting[]): Posting[] => [...list].sort((a, b) => `${a.account} ${a.side} ${a.cents}`.localeCompare(`${b.account} ${b.side} ${b.cents}`));
export const flip = (list: Posting[]): Posting[] => list.map((posting) => ({ ...posting, side: other(posting.side) }));
