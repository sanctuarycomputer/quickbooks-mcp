// Sanctuary Computer (quickbooks-mcp-435): what Stacks holds, the close date and the line parts, on the real money entities, contract 1.4 §24 (docs/contracts/quickbooks.md in
// Stacksbot), through the started server.
import { describe, expect, it, jest } from '@jest/globals';
import { writeRig } from '../../../write-rig.js';
import { CLOSE_DATE, moneyWorld, RECEIVABLE, resultOf, textOf } from './rig.js';

jest.setTimeout(30000);
const rig = writeRig();

type World = ReturnType<typeof moneyWorld>['g'];
type Case = { name: string; record?: Record<string, unknown>; set?: (g: World) => void; reason: string; text: string };
const expense = (detail: Record<string, unknown>) => ({ Id: '1', DetailType: 'AccountBasedExpenseLineDetail', Amount: 42, AccountBasedExpenseLineDetail: { AccountRef: { value: '77' }, ...detail } });
const journal = (PostingType: string, value: string) => ({ DetailType: 'JournalEntryLineDetail', Amount: 50, JournalEntryLineDetail: { PostingType, AccountRef: { value } } });
const deposit = (value: string, detail: Record<string, unknown> = {}) => ({ Amount: 75, DepositLineDetail: { AccountRef: { value }, ...detail } });
/** Journal lines a replacement gives, and the stored ones naming `type` as the first line's payee (quickbooks-mcp-520). */
const journalLines = [journal('Debit', '77'), journal('Credit', '35')];
const payeeOf = (type: string) => (g: World): void =>
  g.edit('JournalEntry', { Line: [{ Id: '0', ...journal('Debit', '77'), JournalEntryLineDetail: { PostingType: 'Debit', AccountRef: { value: '77' }, Entity: { EntityRef: { value: '55' }, Type: type } } }, { Id: '1', ...journal('Credit', '35') }] });
const receivable = (g: World): void => void (g.books['account/32'] = RECEIVABLE);
const RECEIVES = 'A line or the record posts to accounts receivable, which Stacks syncs; nothing was sent.';
const loses = (field: string): string => `The stored lines carry ${field}, which a replacement would lose; nothing was sent.`;

const CASES: [string, Case][] = [
  ["a Bill numbered as Stacks' own", { name: 'bill-create', record: { DocNumber: 'Stacks_123' }, reason: 'write:stacks-synced', text: 'Stacks made this bill, or would take it for its own (DocNumber Stacks_…); nothing was sent.' }],
  ['a Bill Payment of a Stacks bill', { name: 'billpayment-create', set: (g) => g.edit('Bill', { DocNumber: 'Stacks_1' }), reason: 'write:stacks-synced', text: 'A linked bill is one Stacks made; nothing was sent.' }],
  ['a Journal Entry line on accounts receivable', { name: 'journalentry-create', record: { Line: [journal('Debit', '32'), journal('Credit', '35')] }, set: receivable, reason: 'write:stacks-synced', text: RECEIVES }],
  ['a Deposit line on accounts receivable', { name: 'deposit-create', record: { Line: [deposit('32')] }, set: receivable, reason: 'write:stacks-synced', text: RECEIVES }],
  ['a date on the close date', { name: 'purchase-create', record: { TxnDate: CLOSE_DATE }, reason: 'write:closed', text: "The record's date is on or before the company's close date; nothing was sent." }],
  [
    'new lines over a Deposit line with a payer',
    {
      name: 'deposit-update',
      record: { Line: [deposit('40')] },
      set: (g) => g.edit('Deposit', { Line: [{ Id: '1', ...deposit('40', { Entity: { value: '5201', type: 'CUSTOMER' } }) }] }),
      reason: 'write:line-parts',
      text: loses('DepositLineDetail.Entity'),
    },
  ],
  [
    'new lines over a Purchase line with a tax code',
    { name: 'purchase-update-line', set: (g) => g.edit('Purchase', { Line: [expense({ TaxCodeRef: { value: 'NON' } })] }), reason: 'write:line-parts', text: loses('AccountBasedExpenseLineDetail.TaxCodeRef') },
  ],
  [
    'new lines over a billable Purchase line',
    { name: 'purchase-update-line', set: (g) => g.edit('Purchase', { Line: [expense({ BillableStatus: 'Billable' })] }), reason: 'write:line-parts', text: loses('AccountBasedExpenseLineDetail.BillableStatus') },
  ],
  [
    'new lines over a Journal Entry line whose payee is an Employee (quickbooks-mcp-520)',
    { name: 'journalentry-update', record: { Line: journalLines }, set: payeeOf('Employee'), reason: 'write:line-parts', text: loses('JournalEntryLineDetail.Entity') },
  ],
];

describe('refused with nothing sent (C3.1)', () => {
  it.each(CASES)('%s', async (_name, { name, record, set, reason, text }) => {
    const { g, call, bodies } = moneyWorld(rig, name, record);
    set?.(g);
    const result = await call();
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(`reason: ${reason}\n\n${text}`);
    expect([bodies(), g.intents()]).toEqual([[], []]);
  });
});

it('new lines over a Purchase line that is only not billable are sent (C3.1)', async () => {
  const { g, call, bodies } = moneyWorld(rig, 'purchase-update-line');
  g.edit('Purchase', { Line: [expense({ BillableStatus: 'NotBillable' })] });
  expect(resultOf(await call())).toBe('sent');
  expect(bodies()).toHaveLength(1);
});

it('new lines over a Journal Entry line whose payee is a Vendor are sent (quickbooks-mcp-520)', async () => {
  const { g, call, bodies } = moneyWorld(rig, 'journalentry-update', { Line: journalLines });
  payeeOf('Vendor')(g);
  expect(resultOf(await call())).toBe('sent');
  expect(bodies()).toHaveLength(1);
});

// quickbooks-mcp-536 (520 final-1 FA3): the other payee the strict journal line names.
it('new lines over a Journal Entry line whose payee is a Customer are sent', async () => {
  const { g, call, bodies } = moneyWorld(rig, 'journalentry-update', { Line: journalLines });
  payeeOf('Customer')(g);
  expect(resultOf(await call())).toBe('sent');
  expect(bodies()).toHaveLength(1);
});

// quickbooks-mcp-536 (520 final-1b FB2): an update that gives no Line keeps the stored lines, the Employee payee with them.
// QuickBooks answers the stored lines as they are, so the fake's answer holds the edited ones too.
it('an update giving no Line over a Journal Entry line whose payee is an Employee is sent', async () => {
  const { g, call, bodies } = moneyWorld(rig, 'journalentry-update');
  payeeOf('Employee')(g);
  g.stores({ Line: (g.books['journalentry/6401'] as { JournalEntry: { Line: unknown } }).JournalEntry.Line });
  expect(resultOf(await call())).toBe('sent');
  expect(bodies()).toEqual([expect.not.objectContaining({ Line: expect.anything() })]);
});
