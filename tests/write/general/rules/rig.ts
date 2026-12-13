// Sanctuary Computer (quickbooks-mcp-442): the tables' rig. A case goes through every judge, so "refused by exactly one" is checked each
// time, and a refused case carries its clean twin: the same write without the refused part, which every judge lets through.
import { expect } from '@jest/globals';
import { GENERAL_RULES } from '../../../../src/write/general/rules/index.js';
import { afterWrite, own } from '../../../../src/write/general/rules/record.js';
import type { GeneralWrite, Judge, LineKeys, MapRead, Reads, Rec } from '../../../../src/write/general/rules/types.js';
import type { RuleAnswer } from '../../../../src/write/rules.js';

export type { GeneralWrite, MapRead, Reads, Rec };

export interface Refusal {
  judge: string;
  reason: string;
  case: string;
}
interface Given {
  write: GeneralWrite;
  reads?: Partial<Reads>;
}
/** Without `refused`, every judge lets the write through. */
export type Case = { name: string } & Given & ({ refused: Refusal; clean: Given } | { refused?: undefined; clean?: undefined });

/** One judge's answer about a read: taken away (`drop`), or holding something that names no record. */
export interface Lookup extends Given {
  name: string;
  judge: string;
  reason: string;
  drop?: keyof Reads | [MapRead, string];
  detail: Record<string, string>;
}

// The strict lines of contract 1.4's entities.json, as `LineKeys`.
const EXPENSE = ['DetailType', 'Amount', 'AccountBasedExpenseLineDetail', 'ItemBasedExpenseLineDetail', 'Description', 'LineNum'];
const LINE_KEYS: Record<string, LineKeys> = {
  Purchase: {
    line: EXPENSE,
    detail: { AccountBasedExpenseLineDetail: ['AccountRef', 'ClassRef', 'CustomerRef'], ItemBasedExpenseLineDetail: ['ItemRef', 'CustomerRef', 'ClassRef', 'Qty', 'UnitPrice'] },
  },
  Bill: {
    line: EXPENSE,
    detail: { AccountBasedExpenseLineDetail: ['AccountRef', 'ClassRef', 'CustomerRef'], ItemBasedExpenseLineDetail: ['ItemRef', 'CustomerRef', 'Qty', 'UnitPrice'] },
  },
  BillPayment: { line: ['Amount', 'LinkedTxn'], detail: { LinkedTxn: ['TxnId', 'TxnType', 'TxnLineId'] } },
  JournalEntry: {
    line: ['JournalEntryLineDetail', 'DetailType', 'Amount', 'Description', 'LineNum'],
    detail: { JournalEntryLineDetail: ['PostingType', 'AccountRef', 'Entity', 'ClassRef', 'DepartmentRef'] },
  },
  Deposit: { line: ['Amount', 'DepositLineDetail', 'Description'], detail: { DepositLineDetail: ['AccountRef'] } },
  VendorCredit: { line: ['Amount', 'AccountBasedExpenseLineDetail', 'Description'], detail: { AccountBasedExpenseLineDetail: ['AccountRef', 'ClassRef', 'CustomerRef'] } },
};

const account = (Id: string, AccountType: string, AccountSubType?: string): [string, Rec] => [Id, { Id, AccountType, ...(AccountSubType ? { AccountSubType } : {}) }];
const bill = (Id: string, over: Rec): [string, Rec] => [Id, { Id, Balance: 100, ...over }];

/** Every read a judge may need, for a record Stacksbot made, with no close date. */
export const allReads = (entity: string, over: Partial<Reads> = {}): Reads => ({
  accountingInfoPrefs: {},
  today: '2026-12-11',
  created: { created: true, settled_by: null },
  ...(own(LINE_KEYS, entity) === undefined ? {} : { lineKeys: LINE_KEYS[entity] }),
  accounts: new Map<string, Rec | null>([
    account('10', 'Bank'),
    account('20', 'Credit Card'),
    account('32', 'Accounts Receivable'),
    account('33', 'Accounts Payable'),
    account('38', 'Expense', 'BadDebts'),
    account('77', 'Expense'),
    ['99', null],
  ]),
  linkedBills: new Map<string, Rec | null>([
    bill('901', { Balance: 10 }),
    bill('902', {}),
    bill('903', { DocNumber: 'Stacks_12' }),
    bill('904', { PrivateNote: 'garden3d invoice 7' }),
    bill('905', { Balance: 'x' }),
    ['906', null],
  ]),
  // 55 has an open Stacks bill, 56 a paid one, 57 none, 58 one whose balance isn't known.
  stacksBills: new Map([
    ['55', [{ Id: '903', Balance: 40 }]],
    ['56', [{ Id: '903', Balance: 0 }]],
    ['57', []],
    ['58', [{ Id: '903' }]],
  ]),
  recentStacksBills: [],
  customers: [],
  invoices: [],
  ...over,
});

/** An expense line, as a Purchase, a Bill and a VendorCredit carry it. */
export const expense = (accountId: string, over: Rec = {}, detail: Rec = {}): Rec => ({
  Id: '1',
  Amount: 100,
  DetailType: 'AccountBasedExpenseLineDetail',
  AccountBasedExpenseLineDetail: { AccountRef: { value: accountId }, ...detail },
  ...over,
});
export const journal = (accountId: string, detail: Rec = {}): Rec => ({
  Id: '1',
  Amount: 100,
  DetailType: 'JournalEntryLineDetail',
  JournalEntryLineDetail: { PostingType: 'Debit', AccountRef: { value: accountId }, ...detail },
});
export const deposited = (accountId: string, detail: Rec = {}): Rec => ({
  Id: '1',
  Amount: 100,
  DetailType: 'DepositLineDetail',
  DepositLineDetail: { AccountRef: { value: accountId }, ...detail },
});
/** A Bill Payment's line, linking each `[type, id]`. */
export const pays = (Amount: unknown, ...links: [string, string][]): Rec => ({ Amount, LinkedTxn: links.map(([TxnType, TxnId]) => ({ TxnId, TxnType })) });

const STORED: Record<string, () => Rec> = {
  Vendor: () => ({ Id: '57', DisplayName: 'Paper Mill', Active: true, Balance: 0 }),
  Customer: () => ({ Id: '201', DisplayName: 'Acme Studio', CompanyName: 'Acme Studio', Active: true, Balance: 0 }),
  Account: () => ({ Id: '77', Name: 'Software', AccountType: 'Expense', AccountSubType: 'OfficeExpenses', Classification: 'Expense', Active: true, CurrentBalance: 0 }),
  Class: () => ({ Id: '12', Name: 'Studio', Active: true }),
  Item: () => ({
    Id: '301',
    Name: 'Design',
    FullyQualifiedName: 'Design',
    Type: 'Service',
    Active: true,
    IncomeAccountRef: { value: '40' },
    ExpenseAccountRef: { value: '77' },
    AssetAccountRef: { value: '41' },
  }),
  Purchase: () => ({ Id: '601', TxnDate: '2026-12-01', PaymentType: 'Cash', AccountRef: { value: '10' }, EntityRef: { value: '57', type: 'Vendor' }, Line: [expense('77')] }),
  Bill: () => ({ Id: '701', TxnDate: '2026-12-01', VendorRef: { value: '57' }, DocNumber: 'A-1', Line: [expense('77')] }),
  BillPayment: () => ({ Id: '801', TxnDate: '2026-12-01', VendorRef: { value: '57' }, PayType: 'Check', CheckPayment: { BankAccountRef: { value: '10' } }, TotalAmt: 100, Line: [pays(100, ['Bill', '902'])] }),
  JournalEntry: () => ({ Id: '501', TxnDate: '2026-12-01', Line: [journal('77'), journal('10', { PostingType: 'Credit' })] }),
  Transfer: () => ({ Id: '401', TxnDate: '2026-12-01', Amount: 100, FromAccountRef: { value: '10' }, ToAccountRef: { value: '20' } }),
  Deposit: () => ({ Id: '451', TxnDate: '2026-12-01', DepositToAccountRef: { value: '10' }, Line: [deposited('77')] }),
  VendorCredit: () => ({ Id: '671', TxnDate: '2026-12-01', VendorRef: { value: '57' }, Line: [expense('77')] }),
};
/** A stored record no rule holds, with these fields over it (`undefined` takes one out). */
export const stored = (entity: string, over: Rec = {}): Rec => Object.fromEntries(Object.entries({ ...STORED[entity](), ...over }).filter(([, value]) => value !== undefined));

const SPARSE = ['Customer', 'JournalEntry', 'Transfer'];
const formOf = (entity: string): GeneralWrite['form'] => (SPARSE.includes(entity) ? 'sparse' : 'full-record');

/** A create of these fields, no more: a money record's date and accounts are the case's to give. */
export const create = (entity: string, fields: Rec): GeneralWrite => ({ entity, op: 'create', fields, form: formOf(entity), after: afterWrite(null, fields, []), fetched: null });
/** A create of a whole record no rule holds, with these fields over it. */
export const createWhole = (entity: string, over: Rec = {}): GeneralWrite => {
  const fields = stored(entity, { Id: undefined, Active: undefined, Balance: undefined, CurrentBalance: undefined, ...over });
  return create(entity, fields);
};
export const reverse = (entity: string, fields: Rec): GeneralWrite => ({ ...create(entity, fields), op: 'reverse' });
export const update = (entity: string, fetched: Rec, fields: Rec, options: { op?: string; form?: GeneralWrite['form']; clears?: string[] } = {}): GeneralWrite => ({
  entity,
  op: options.op ?? 'update',
  fields,
  form: options.form ?? formOf(entity),
  after: afterWrite(fetched, fields, options.clears ?? []),
  fetched,
});

function freeze(value: unknown): void {
  if (typeof value !== 'object' || value === null) return;
  Object.freeze(value);
  for (const part of value instanceof Map ? value.values() : Object.values(value)) freeze(part);
}
const keysOf = (reads: Reads): unknown[] => Object.values(reads).map((read) => (read instanceof Map ? [...read.keys()] : null));

/** A judge's answer, a throw taken as one, so a judge that throws fails its case on an assertion and not as a crash. */
function answerOf(judge: Judge, write: GeneralWrite, reads: Reads): RuleAnswer {
  try {
    return judge(write, reads);
  } catch (error) {
    return { reason: 'threw', detail: { case: String(error) } };
  }
}

/** Every judge's refusal of the write. The write and the reads are frozen: a judge that changed one would throw, and fail as `threw`. */
export function refusals({ write, reads }: Given): Refusal[] {
  const all = allReads(write.entity, reads);
  freeze(write);
  freeze(all);
  const before = keysOf(all);
  const found = GENERAL_RULES.flatMap(({ name, judge }) => {
    const answer = answerOf(judge, write, all);
    return answer === null ? [] : [{ judge: name, reason: answer.reason, case: answer.detail.case }];
  });
  expect(keysOf(all)).toEqual(before);
  return found;
}

export function check(c: Case): void {
  expect(refusals(c)).toEqual(c.refused === undefined ? [] : [c.refused]);
  if (c.clean !== undefined) expect(refusals(c.clean)).toEqual([]);
}

/** The lookup's reads with its read, or the one id, taken out. */
export function lookupReads({ write, reads, drop }: Lookup): Reads {
  const all = allReads(write.entity, reads);
  if (typeof drop === 'string') return Object.fromEntries(Object.entries(all).filter(([key]) => key !== drop));
  if (drop === undefined) return all;
  return { ...all, [drop[0]]: new Map<string, unknown>([...(all[drop[0]] ?? [])].filter(([id]) => id !== drop[1])) };
}

export function checkLookup(l: Lookup): void {
  const judge = GENERAL_RULES.find(({ name }) => name === l.judge)?.judge;
  expect(judge === undefined ? undefined : answerOf(judge, l.write, lookupReads(l))).toEqual({ reason: l.reason, detail: l.detail });
}
