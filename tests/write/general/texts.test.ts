// Sanctuary Computer (quickbooks-mcp-433): the general results against contract 1.4's fixtures (docs/contracts/quickbooks.md §23 in
// Stacksbot). An error's header block is always its fixture's, byte for byte. Its free text is too, unless the fixture names a value of its
// own call: those are in HEADER_ONLY (spec D4).
import { describe, expect, it } from '@jest/globals';
import { readdirSync, readFileSync } from 'fs';
import { generalChange, generalError, type GeneralChange } from '../../../src/write/general/texts.js';
import type { Head } from '../../../src/write/results.js';
import { fakePath } from '../../helpers/server.js';

const DIR = 'general/tool-results/qbo_write';
type Result = { content: { type: 'text'; text: string }[]; isError?: boolean };
const result = (file: string): Result => JSON.parse(readFileSync(fakePath(`${DIR}/${file}.json`), 'utf8')) as Result;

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
function parts(file: string): { reason: string; head: Partial<Head>; block: string } {
  const block = result(file).content[0].text.split('\n\n')[0];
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

describe('generalChange', () => {
  it.each(['vendor-create-sent', 'sent-diff', 'sent-recorded-none'])('%s is its fixture, byte for byte', (file) => {
    const { recorded, ...item } = JSON.parse(result(file).content[0].text) as GeneralChange & { recorded: 'notion' | 'none' };
    // The keys come in General change result's order whatever order the item has, and no other key goes out.
    const shuffled = { extra: 'x', ...Object.fromEntries(Object.entries(item).reverse()) } as unknown as GeneralChange;
    expect(generalChange(shuffled, { recorded })).toEqual(result(file));
  });
});
