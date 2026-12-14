// Sanctuary Computer (quickbooks-mcp-442): the judges' shared helpers, each by itself (plan P1, P3, P4).
import { describe, it, expect } from '@jest/globals';
import { afterWrite, byId, changed, isMoney, listOf, look, made, own, records, refKey, refuse, setsInactive, text, unread } from '../../../../src/write/general/rules/record.js';
import type { GeneralWrite, Rec } from '../../../../src/write/general/rules/types.js';

const write = (fields: Rec, fetched: Rec | null, clears: string[] = []): GeneralWrite => ({
  entity: 'Item',
  op: fetched === null ? 'create' : 'update',
  fields,
  form: 'sparse',
  after: afterWrite(fetched, fields, clears),
  fetched,
});

describe('the judges\' helpers (442)', () => {
  it('refuse and unread answer a reason with its detail', () => {
    expect(refuse('write:size', { case: 'after' })).toEqual({ reason: 'write:size', detail: { case: 'after' } });
    expect(unread('write:closed', 'today')).toEqual({ reason: 'write:closed', detail: { case: 'unread', read: 'today' } });
    expect(unread('write:closed', 'accounts', ['1', '2'])).toEqual({ reason: 'write:closed', detail: { case: 'unread', read: 'accounts', ids: '1,2' } });
  });

  it.each<[unknown, string]>([
    [undefined, ''],
    [null, ''],
    ['', ''],
    ['a', 'a'],
    [0, '0'],
    [false, 'false'],
  ])('text of %p is %p', (value, expected) => expect(text(value)).toBe(expected));

  it.each<[unknown, string]>([
    [{ value: '32' }, '32'],
    [{ value: '00032', name: 'x' }, '32'],
    [{ value: '0' }, '0'],
    [{ value: '000' }, '0'],
    [{}, ''],
    [{ value: null }, ''],
    [undefined, ''],
  ])('refKey of %p is %p', (ref, expected) => expect(refKey(ref)).toBe(expected));

  it('listOf reads a list, one object, and nothing else', () => {
    expect(listOf([{ a: 1 }, null, 'x', { b: 2 }])).toEqual([{ a: 1 }, { b: 2 }]);
    expect(listOf({ a: 1 })).toEqual([{ a: 1 }]);
    expect(listOf('x')).toEqual([]);
    expect(listOf(undefined)).toEqual([]);
  });

  describe('look', () => {
    const accounts = new Map<string, Rec | null>([['32', { Id: '32' }], ['40', null]]);
    const ask = (refs: unknown[], held: typeof accounts | undefined = accounts) => look({ accounts: held }, 'accounts', 'write:x', refs);
    it('answers null when every id is held, by its digits without leading zeros', () => {
      expect(ask([{ value: '32' }, { value: '032' }])).toBeNull();
    });
    it('answers null for no refs, with a map or none', () => {
      expect(ask([])).toBeNull();
      expect(look({}, 'accounts', 'write:x', [])).toBeNull();
    });
    it.each([[{}], [{ value: 'x1' }], [{ value: '' }], [{ value: 32 }], [{ value: '1'.repeat(21) }], [undefined], ['32']])('a reference that is no id, %p, refuses first', (ref) => {
      expect(ask([{ value: '99' }, { value: '40' }, ref])).toEqual({ reason: 'write:x', detail: { case: 'reference' } });
    });
    it('an id QuickBooks doesn\'t have refuses before any is asked for', () => {
      expect(ask([{ value: '99' }, { value: '40' }])).toEqual({ reason: 'write:x', detail: { case: 'missing' } });
    });
    it('asks for every id not held, each once', () => {
      expect(ask([{ value: '99' }, { value: '32' }, { value: '098' }, { value: '099' }])).toEqual({ reason: 'write:x', detail: { case: 'unread', read: 'accounts', ids: '99,98' } });
    });
    it('an absent map holds no id', () => {
      expect(look({}, 'accounts', 'write:x', [{ value: '32' }])).toEqual({ reason: 'write:x', detail: { case: 'unread', read: 'accounts', ids: '32' } });
    });
  });

  describe('changed', () => {
    it.each<[string, Rec, Rec, string[], boolean]>([
      ['another text', { Name: 'b' }, { Name: 'a' }, [], true],
      ['the same text', { Name: 'a' }, { Name: 'a' }, [], false],
      ['not given', { Sku: 'x' }, { Name: 'a' }, [], false],
      ['given over an absent one', { Name: 'a' }, {}, [], true],
      ['empty over an absent one', { Name: '' }, {}, [], false],
      ['null over an absent one', { Name: null }, {}, [], false],
      ['cleared', {}, { Name: 'a' }, ['Name'], true],
      ['another reference', { Name: { value: '2' } }, { Name: { value: '1' } }, [], true],
      ['the same reference by its digits', { Name: { value: '01' } }, { Name: { value: '1', name: 'x' } }, [], false],
      ['a reference with no value over a stored one', { Name: {} }, { Name: { value: '1' } }, [], true],
      ['a reference cleared', {}, { Name: { value: '1' } }, ['Name'], true],
      ['true over an absent flag', { Name: true }, {}, [], true],
      ['false over an absent flag', { Name: false }, {}, [], false],
      ['false over true', { Name: false }, { Name: true }, [], true],
    ])('%s', (_name, fields, fetched, clears, expected) => expect(changed(write(fields, fetched, clears), 'Name')).toBe(expected));
    it('a create changes nothing', () => expect(changed(write({ Name: 'a' }, null), 'Name')).toBe(false));
  });

  it('setsInactive is a given Active of false, and nothing else', () => {
    expect(setsInactive(write({ Active: false }, {}))).toBe(true);
    expect(setsInactive(write({ Active: true }, {}))).toBe(false);
    expect(setsInactive(write({}, { Active: false }))).toBe(false);
  });

  it('made reads the created answer, and confirmed only opens one settled by a read', () => {
    expect(made({})).toBeUndefined();
    expect(made({ confirmed: true })).toBeUndefined();
    expect(made({ created: { created: true, settled_by: null } })).toBe(true);
    expect(made({ created: { created: true, settled_by: 'read' } })).toBe(false);
    expect(made({ created: { created: true, settled_by: 'read' }, confirmed: false })).toBe(false);
    expect(made({ created: { created: true, settled_by: 'read' }, confirmed: true })).toBe(true);
    expect(made({ created: { created: false, settled_by: null } })).toBe(false);
    expect(made({ created: { created: false, settled_by: null }, confirmed: true })).toBe(false);
  });

  it('isMoney names the seven money records', () => {
    const all = ['Vendor', 'Customer', 'Account', 'Class', 'Item', 'Purchase', 'Bill', 'BillPayment', 'JournalEntry', 'Transfer', 'Deposit', 'VendorCredit', 'Invoice'];
    expect(all.filter(isMoney)).toEqual(['Purchase', 'Bill', 'BillPayment', 'JournalEntry', 'Transfer', 'Deposit', 'VendorCredit']);
  });

  it('records are the one after, then the stored one if any', () => {
    expect(records(write({ a: 1 }, { b: 2 }))).toEqual([{ a: 1, b: 2 }, { b: 2 }]);
    expect(records(write({ a: 1 }, null))).toEqual([{ a: 1 }]);
  });

  it('afterWrite lays the fields over the stored record and takes the cleared keys out, changing neither', () => {
    const [stored, fields] = [Object.freeze({ a: 1, b: 2, c: 3 }), Object.freeze({ b: 9, d: 4 })];
    expect(afterWrite(stored, fields, ['c', 'zz'])).toEqual({ a: 1, b: 9, d: 4 });
    expect(stored).toEqual({ a: 1, b: 2, c: 3 });
    expect(afterWrite(null, fields, [])).toEqual({ b: 9, d: 4 });
  });

  it('byId holds each id asked for, by its digits without leading zeros, null where no record has it', () => {
    const [a, b] = [{ Id: '32' }, { Id: '044' }];
    expect([...byId(['032', '44', '9'], [a, b, { Id: '7' }])]).toEqual([['32', a], ['44', b], ['9', null]]);
  });

  it('own reads a table\'s own entries only, never what every object inherits', () => {
    const table: Record<string, number> = { a: 1 };
    expect(own(table, 'a')).toBe(1);
    for (const key of ['b', 'constructor', 'toString', '__proto__', 'hasOwnProperty']) expect(own(table, key)).toBeUndefined();
  });
});
