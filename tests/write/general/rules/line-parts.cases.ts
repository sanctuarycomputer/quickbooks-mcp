// Sanctuary Computer (quickbooks-mcp-442): the parts of a stored line, and the size bound (spec A2.6, A2.7, A1.5 for lineKeys).
import { create, deposited, expense, journal, pays, stored, update, type Case, type Lookup, type Rec } from './rig.js';

const by = (judge: string, reason: string) => (name: string) => ({ judge, reason, case: name });
const parts = by('judgeLineParts', 'write:line-parts');
const size = by('judgeSize', 'write:size');

const note = { PrivateNote: 'x' };

/** An update giving `Line` over a stored record whose lines are `odd`; its clean twin is the same update over `plain`. */
const overLines = (what: string, entity: string, odd: Rec[], plain: Rec[], found: string): Case => ({
  name: `line-parts: ${what}`,
  write: update(entity, stored(entity, { Line: odd }), { Line: plain }),
  refused: parts(found),
  clean: { write: update(entity, stored(entity, { Line: plain }), { Line: plain }) },
});

const linked = (extra: Rec): Rec => ({ Amount: 100, LinkedTxn: [{ TxnId: '902', TxnType: 'Bill' }, { TxnId: '901', TxnType: 'Bill', ...extra }] });
const payment = [pays(100, ['Bill', '902'], ['Bill', '901'])];

const ODD: [string, string, Rec[], Rec[], string][] = [
  ['a Deposit line with Entity', 'Deposit', [deposited('77', { Entity: { value: '201', type: 'Customer' } })], [deposited('77')], 'detail'],
  ['a Deposit line with PaymentMethodRef', 'Deposit', [deposited('77', { PaymentMethodRef: { value: '1' } })], [deposited('77')], 'detail'],
  ['a Deposit line with CheckNum', 'Deposit', [deposited('77', { CheckNum: '101' })], [deposited('77')], 'detail'],
  ['an expense line with TaxCodeRef', 'Purchase', [expense('77', {}, { TaxCodeRef: { value: '5' } })], [expense('77')], 'detail'],
  ['an expense line Billable', 'Bill', [expense('77', {}, { BillableStatus: 'Billable' })], [expense('77')], 'detail'],
  ['an expense line HasBeenBilled', 'Bill', [expense('77', {}, { BillableStatus: 'HasBeenBilled' })], [expense('77')], 'detail'],
  ['a journal line with TaxCodeRef', 'JournalEntry', [journal('77', { TaxCodeRef: { value: '5' } }), journal('10', { PostingType: 'Credit' })], [journal('77'), journal('10', { PostingType: 'Credit' })], 'detail'],
  ['a journal line Billable', 'JournalEntry', [journal('77', { BillableStatus: 'Billable' }), journal('10', { PostingType: 'Credit' })], [journal('77'), journal('10', { PostingType: 'Credit' })], 'detail'],
  ['an unknown line key', 'Purchase', [expense('77', { ProjectRef: { value: '5' } })], [expense('77')], 'line'],
  ['an unknown key in the second LinkedTxn of a Bill Payment line', 'BillPayment', [linked({ TxnDate: '2026-12-01' })], payment, 'detail'],
  ['an unknown key in a LinkedTxn given as one object', 'BillPayment', [{ Amount: 100, LinkedTxn: { TxnId: '902', TxnType: 'Bill', TxnDate: '2026-12-01' } }], [pays(100, ['Bill', '902'])], 'detail'],
  ['an unknown line key on the second stored line', 'Purchase', [expense('77'), expense('77', { Id: '2', ProjectRef: { value: '5' } })], [expense('77'), expense('77', { Id: '2' })], 'line'],
];

const LINE_PARTS: Case[] = [
  ...ODD.map(([what, entity, odd, plain, found]) => overLines(what, entity, odd, plain, found)),
  ...ODD.map(([what, entity, odd]): Case => ({ name: `line-parts: ${what}, under an update giving no Line, passes`, write: update(entity, stored(entity, { Line: odd }), note) })),
  {
    name: 'line-parts: NotBillable, Id, LineNum and DetailType beside the strict keys pass',
    write: update('Bill', stored('Bill', { Line: [expense('77', { LineNum: 1 }, { BillableStatus: 'NotBillable' })] }), { Line: [expense('77')] }),
  },
  {
    name: 'line-parts: a Deposit line with LineNum, which its strict line lacks, passes',
    write: update('Deposit', stored('Deposit', { Line: [{ ...deposited('77'), LineNum: 1 }] }), { Line: [deposited('77')] }),
  },
  // Plan P4: one object stands for a list of it.
  {
    name: 'line-parts: an unknown line key on a stored Line that is one object',
    write: update('Purchase', stored('Purchase', { Line: expense('77', { ProjectRef: { value: '5' } }) }), { Line: [expense('77')] }),
    refused: parts('line'),
    clean: { write: update('Purchase', stored('Purchase', { Line: expense('77') }), { Line: [expense('77')] }) },
  },
  {
    name: 'line-parts: a journal line NotBillable passes',
    write: update('JournalEntry', stored('JournalEntry', { Line: [journal('77', { BillableStatus: 'NotBillable' }), journal('10', { PostingType: 'Credit' })] }), { Line: [journal('77'), journal('10', { PostingType: 'Credit' })] }),
  },
  {
    name: 'line-parts: stored lines that are no objects, and a detail that is no object, pass',
    write: update('Purchase', stored('Purchase', { Line: [expense('77'), 'x', null, { ...expense('77'), Id: '2', AccountBasedExpenseLineDetail: 'x' }] }), { Line: [expense('77')] }),
  },
  { name: 'line-parts: a Class update giving Line, with no stored lines, passes with no lineKeys', write: update('Class', stored('Class'), { Line: [] }) },
  { name: 'line-parts: a create giving Line passes', write: create('Purchase', { TxnDate: '2026-12-05', Line: [expense('77', { ProjectRef: { value: '5' } })] }) },
];

const many = (n: number): Rec[] => Array.from({ length: n }, (_, i) => expense('77', { Id: String(i + 1) }));

const SIZE: Case[] = [
  {
    name: 'size: 101 lines after',
    write: update('Purchase', stored('Purchase'), { Line: many(101) }),
    refused: size('after'),
    clean: { write: update('Purchase', stored('Purchase'), { Line: many(100) }) },
  },
  {
    name: 'size: 101 lines on a create',
    write: create('Purchase', { TxnDate: '2026-12-05', Line: many(101) }),
    refused: size('after'),
    clean: { write: create('Purchase', { TxnDate: '2026-12-05', Line: many(100) }) },
  },
  {
    name: 'size: 101 lines fetched, under an update giving 100',
    write: update('Purchase', stored('Purchase', { Line: many(101) }), { Line: many(100) }),
    refused: size('fetched'),
    clean: { write: update('Purchase', stored('Purchase', { Line: many(100) }), { Line: many(100) }) },
  },
  {
    name: 'size: 101 lines fetched, under an update giving no Line, are 101 after',
    write: update('Purchase', stored('Purchase', { Line: many(101) }), note),
    refused: size('after'),
    clean: { write: update('Purchase', stored('Purchase', { Line: many(100) }), note) },
  },
];

export const CASES: Case[] = [...LINE_PARTS, ...SIZE];

/** The judge alone, its whole answer: which key it names. */
export const DETAILS: Lookup[] = [
  ...(
    [
      ['Deposit', [deposited('77', { CheckNum: '101' })], { case: 'detail', field: 'DepositLineDetail.CheckNum' }],
      ['Bill', [expense('77', {}, { BillableStatus: 'Billable' })], { case: 'detail', field: 'AccountBasedExpenseLineDetail.BillableStatus' }],
      ['Purchase', [expense('77', { ProjectRef: { value: '5' } })], { case: 'line', field: 'ProjectRef' }],
      ['BillPayment', [linked({ TxnDate: '2026-12-01' })], { case: 'detail', field: 'LinkedTxn.TxnDate' }],
    ] as [string, Rec[], Record<string, string>][]
  ).map(([entity, odd, detail]): Lookup => ({
    name: `line-parts: ${detail.field} names its key`,
    judge: 'judgeLineParts',
    reason: 'write:line-parts',
    write: update(entity, stored(entity, { Line: odd }), { Line: [] }),
    detail,
  })),
  { name: 'size: after', judge: 'judgeSize', reason: 'write:size', write: update('Purchase', stored('Purchase'), { Line: many(101) }), detail: { case: 'after' } },
];

export const LOOKUPS: Lookup[] = [
  {
    name: 'line-parts: no lineKeys for stored lines under a Line',
    judge: 'judgeLineParts',
    reason: 'write:line-parts',
    write: update('Purchase', stored('Purchase'), { Line: [expense('77')] }),
    drop: 'lineKeys',
    detail: { case: 'unread', read: 'lineKeys' },
  },
];
