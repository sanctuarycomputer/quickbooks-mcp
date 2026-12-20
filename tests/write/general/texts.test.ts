// Sanctuary Computer (quickbooks-mcp-433): the general results against contract 1.4's fixtures (docs/contracts/quickbooks.md §23 in
// Stacksbot). An error's header block is always its fixture's, byte for byte. Its free text is too, unless the fixture names a value of its
// own call: those are in HEADER_ONLY (spec D4).
// Changed by Sanctuary Computer (quickbooks-mcp-444): the undo's texts, against qbo_undo_write's fixtures in the same two groups (444 A2.12).
import { describe, expect, it } from '@jest/globals';
import { readdirSync, readFileSync } from 'fs';
import { generalChange, generalError, type GeneralChange } from '../../../src/write/general/texts.js';
import type { Head } from '../../../src/write/results.js';
import { fakePath } from '../../helpers/server.js';

const DIR = 'general/tool-results/qbo_write';
type Result = { content: { type: 'text'; text: string }[]; isError?: boolean };
const result = (file: string, dir = DIR): Result => JSON.parse(readFileSync(fakePath(`${dir}/${file}.json`), 'utf8')) as Result;

/** Each fixture's case of its reason; the whole text is compared. */
const WHOLE: Record<string, string> = {
  'vendor-create-disabled': '',
  'purchase-create-disabled': '',
  'deposit-create-disabled': '',
  'class-create-sweep': '',
  'bill-create-sweep': '',
  'account-create-cap': '',
  'billpayment-create-cap': '',
  'purchase-update-stale': 'before-send',
  'account-update-stale': 'after-send',
  'item-create-receipt-failed': '',
  'journalentry-create-receipt-failed': '',
  'receipt-failed-appended': 'appended',
  'query-limit': '',
  'item-update-failed': '',
  'transfer-create-failed': '',
  'transfer-update-diff': '',
  unknown: '',
  'unknown-id-mismatch': 'id-mismatch',
  'closed-after-send': 'after-send',
};
/** Each fixture's case, and the field its rule names; only the header block is compared. */
const HEADER_ONLY: Record<string, [string, string?]> = {
  'class-update-not-found': [''],
  'billpayment-update-not-found': [''],
  'customer-create-stacks-synced': ['company-name'],
  'vendorcredit-create-stacks-synced': ['vendor-credit'],
  'vendorcredit-update-stacks-synced': ['vendor-credit'],
  'journalentry-update-noop': [''],
  'purchase-create-size': ['after'],
  'account-update-account-type': ['changed', 'AccountType'],
  'item-update-item-accounts': ['changed', 'ExpenseAccountRef'],
  'purchase-update-line': ['detail', 'AccountBasedExpenseLineDetail.TaxCodeRef'],
  'vendor-update-masked': ['masked', 'TaxIdentifier'],
  'vendor-update-inactive': ['not-made'],
  'customer-update-read-settled-inactive': ['not-made'],
  'customer-update-already-undone': [''],
  'deposit-update-already-undone': [''],
  'bill-update-closed': ['before-send'],
  entity: ['entity'],
  field: ['field', 'void'],
};

/** A fixture's header block, read back into what `generalError` is given. */
function parts(file: string, dir = DIR): { reason: string; head: Partial<Head>; block: string } {
  const block = result(file, dir).content[0].text.split('\n\n')[0];
  const { reason, ...head } = Object.fromEntries(block.split('\n').map((line) => [line.slice(0, line.indexOf(': ')), line.slice(line.indexOf(': ') + 2)]));
  return { reason, head: head as Partial<Head>, block };
}

describe('generalError', () => {
  it('every error fixture is in exactly one group', () => {
    const errors = readdirSync(fakePath(DIR))
      .map((name) => name.replace(/\.json$/, ''))
      .filter((file) => result(file).isError === true);
    expect([...Object.keys(WHOLE), ...Object.keys(HEADER_ONLY)].sort()).toEqual(errors.sort());
  });

  it.each(Object.entries(WHOLE))('%s is its fixture, byte for byte', (file, kase) => {
    const { reason, head } = parts(file);
    expect(generalError(reason, kase, head, head.code === undefined ? {} : { code: head.code })).toEqual(result(file));
  });

  it.each(Object.entries(HEADER_ONLY))("%s has its fixture's header block", (file, [kase, field]) => {
    const { reason, head, block } = parts(file);
    const answer = generalError(reason, kase, head, field === undefined ? {} : { field }) as Result;
    const [got, free] = answer.content[0].text.split('\n\n');
    expect(answer.isError).toBe(true);
    expect(got).toBe(block);
    expect(free).toMatch(/nothing was sent\.$/);
    if (field !== undefined) expect(free).toContain(field);
  });

  const free = (...args: Parameters<typeof generalError>): string => (generalError(...args) as Result).content[0].text.split('\n\n')[1];
  it.each([
    ['write:receipt-failed', 'pending', "The receipt command couldn't list pending writes; nothing was sent."],
    ['write:size', 'receipt', 'The receipt would be too large for the ledger to list; nothing was sent.'],
    ['write:not-found', 'linked', "A linked transaction isn't one of its type; nothing was sent."],
    ['fork-error', '', 'The server failed before it could read QuickBooks.'],
  ])("%s %j has 433's own text", (reason, kase, text) => {
    expect(free(reason, kase, {})).toBe(text);
  });

  it("a case with no text of its own takes its reason's, one an object inherits included", () => {
    const base = free('write:stacks-synced', '', {});
    expect(base).toMatch(/nothing was sent\.$/);
    expect(free('write:stacks-synced', 'unread', {})).toBe(base);
    expect(free('write:stacks-synced', 'constructor', {})).toBe(base);
  });

  it.each<[string, string[]]>([
    ['write:closed', ['unreadable']],
    ['write:inactive', ['create', 'not-made']],
    [
      'write:stacks-synced',
      // Every case 442's holds answer but `unread`, which the path never lets stand.
      ['reference', 'missing', 'not-made', 'invoiced', 'token', 'company-name', 'services', 'number', 'numbered', 'routed', 'vendor-billed', 'linked', 'link-type', 'linked-bill', 'doc-number', 'private-note', 'receivable', 'bad-debt', 'vendor-credit', 'payable', 'payable-unnamed', 'overpaid'],
    ],
  ])('%s says each of its cases in its own words', (reason, kases) => {
    const all = ['', ...kases].map((kase) => free(reason, kase, {}));
    expect(new Set(all).size).toBe(all.length);
    for (const text of all) expect(text).toMatch(/nothing was sent\.$/);
  });

  it('a reason with no text, or a text whose slot is not given, throws', () => {
    expect(() => generalError('write:nonesuch', '', {})).toThrow(new TypeError('texts: no text for write:nonesuch'));
    expect(() => generalError('toString', '', {})).toThrow(new TypeError('texts: no text for toString'));
    expect(() => generalError('write:closed', 'after-send', {})).toThrow(new TypeError('texts: write:closed after-send needs code'));
    expect(() => generalError('write:masked', 'masked', {}, { code: '1' })).toThrow(new TypeError('texts: write:masked masked needs field'));
  });
});

describe('the undo entry\'s texts (444 A2.12)', () => {
  const UNDO = 'general/tool-results/qbo_undo_write';
  /** Each fixture's case of its reason; the whole text is compared. */
  const UNDO_WHOLE: Record<string, string> = {
    'already-undone': 'undo',
    busy: '',
    'changed-since': '',
    'confirm-id': '',
    'no-reversal-bill': 'bill',
    'no-reversal-billpayment': 'billpayment',
    'no-reversal-customer-line': 'customer-line',
    'no-reversal-linked': 'linked',
    'no-reversal-narrowed': 'narrowed',
    'no-reversal-restore-payee': 'restore-payee',
    'no-reversal-vendorcredit': 'vendorcredit',
    'not-sent': '',
    'undo-of-undo': '',
    unknown: 'undo',
  };
  /**
   * Only the header block is compared: one names a value of its own call, and the balance's says "account" where the server's one text
   * serves every entity the rule covers (433's).
   */
  const UNDO_HEADER_ONLY: Record<string, string> = { 'inactivate-account-balance': '', 'read-settled-stacks-synced': '' };

  it('every error fixture is in exactly one group', () => {
    const errors = readdirSync(fakePath(UNDO))
      .map((name) => name.replace(/\.json$/, ''))
      .filter((file) => result(file, UNDO).isError === true);
    expect([...Object.keys(UNDO_WHOLE), ...Object.keys(UNDO_HEADER_ONLY)].sort()).toEqual(errors.sort());
  });

  it.each(Object.entries(UNDO_WHOLE))('%s is its fixture, byte for byte', (file, kase) => {
    const { reason, head } = parts(file, UNDO);
    expect(generalError(reason, kase, head)).toEqual(result(file, UNDO));
  });

  it.each(Object.entries(UNDO_HEADER_ONLY))("%s has its fixture's header block", (file, kase) => {
    const { reason, head, block } = parts(file, UNDO);
    const answer = generalError(reason, kase, head) as Result;
    expect([answer.isError, answer.content[0].text.split('\n\n')[0]]).toEqual([true, block]);
  });

  it.each([
    ['write:no-reversal', '', "Stacksbot can't reverse this record; nothing was sent."],
    ['write:changed-since', 'reversal', 'The record changed in QuickBooks while its reversal was being prepared; nothing was sent.'],
  ])('%s %j, which no fixture shows, has its own text', (reason, kase, text) => {
    expect((generalError(reason, kase, {}) as Result).content[0].text.split('\n\n')[1]).toBe(text);
  });

  // 530: the narrowed steps give a reason for each case 436's reversal rows answer `narrowed` (436 spec D5, D8-D12), inside the
  // parenthesis that lists the "Only when" reasons.
  it.each([
    ['D5, an amount in a fraction of a cent', 'an amount in a fraction of a cent'],
    ["D5, a stored total other than the lines' sum", 'a total other than what its lines post'],
    ['D8, an account read with no AccountType', 'an account with no type'],
    ['D9, a journal line of a kind the row does not read', "another kind of line its row doesn't read"],
    ['D10, a tax part on a journal entry', 'a tax part on a journal entry'],
    ['D11, a card line whose BillableStatus is held', 'a line marked billable or billed'],
    ['D12, a journal line whose BillableStatus is held', 'a line marked billable or billed'],
    ['a Purchase with no account, no lines or a payment type with no row', 'a purchase with no account, no lines or a payment type with no row'],
    // quickbooks-mcp-586.
    ['a project or custom fields on the record', 'a project or custom field on the record or a line'],
    ['a reference with an id where its row cannot carry it', "a class, location or customer with an id where its reversal can't carry it"],
    ['a record in another currency with no rate', 'a record in another currency with no exchange rate'],
  ])('narrowed names %s', (_kase, words) => {
    const text = (generalError('write:no-reversal', 'narrowed', {}) as Result).content[0].text;
    const reasons = /"Only when" \(([^)]*)\)\. In QuickBooks/.exec(text)?.[1] ?? '';
    expect(reasons).toContain(words);
  });

  // Changed by Sanctuary Computer (quickbooks-mcp-537), 530 final-1 FA1: the whole text, every reason in its place and the steps, said here
  // apart from texts.ts, its fixture and the manifest, so an edit that moves those three together is seen.
  // Changed by Sanctuary Computer (quickbooks-mcp-586): the three reasons it adds, in their places.
  it('narrowed is these reasons, in this order, then the by-hand steps (537)', () => {
    const REASONS = [
      "an item-based line or another kind of line its row doesn't read",
      'a currency other than the home one',
      'a line on Accounts Payable or Receivable',
      'a customer on an expense account',
      "a payee that isn't a vendor or customer",
      'an amount in a fraction of a cent or a total other than what its lines post',
      'an account with no type',
      'a tax part on a journal entry',
      'a line marked billable or billed',
      'a class, location or customer with no id',
      "an amount that can't be read in cents",
      'a transfer or cash back below zero',
      "an exchange rate that isn't a number",
      'a currency with no code or none in a multi-currency company',
      "a credit or adjusting mark that isn't true or false",
      'a project or custom field on the record or a line',
      'a record with too many lines to reverse in one write',
      "a class, location or customer with an id where its reversal can't carry it",
      'a record in another currency with no exchange rate',
      'or a purchase with no account, no lines or a payment type with no row',
    ];
    const text = (generalError('write:no-reversal', 'narrowed', {}) as Result).content[0].text;
    const [, opening, reasons, steps] = /^([^(]*)\(([^)]*)\)(.*)$/s.exec(text) ?? [];
    expect(opening).toBe(`reason: write:no-reversal\n\nStacksbot can't reverse this record: it is outside its Reversals row's "Only when" `);
    expect(reasons.split(/, (?=(?:an?|or) )/)).toEqual(REASONS);
    expect(steps).toBe('. In QuickBooks, enter the reversing record by hand from the record as it stands.');
  });

  it("qbo_write's texts of the same reasons are unchanged", () => {
    expect((generalError('write:unknown', '', {}) as Result).content[0].text).toBe(result('unknown').content[0].text.replace(/\nreceipt: [^\n]*/, ''));
    expect((generalError('write:already-undone', '', {}) as Result).content[0].text).toBe("reason: write:already-undone\n\nAn undo of this record's create stands; nothing was sent.");
  });
});

describe('generalChange', () => {
  it.each(['vendor-create-sent', 'sent-diff', 'sent-recorded-none'])('%s is its fixture, byte for byte', (file) => {
    const { recorded, ...item } = JSON.parse(result(file).content[0].text) as GeneralChange & { recorded: 'notion' | 'none' };
    // The keys come in General change result's order whatever order the item has, and no other key goes out.
    const shuffled = { extra: 'x', ...Object.fromEntries(Object.entries(item).reverse()) } as unknown as GeneralChange;
    expect(generalChange(shuffled, { recorded })).toEqual(result(file));
  });
});
