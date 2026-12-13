// Sanctuary Computer (quickbooks-mcp-446): an update's body in each form, contract 1.4 §24 (design §6.2 step 7).
import { describe, it, expect } from '@jest/globals';
import { updateBody } from '../../../../src/write/general/compare/form.js';
import { CLEAR, type Changes, type UpdateForm } from '../../../../src/write/general/compare/record.js';

const customer = () => ({
  Id: '5201',
  SyncToken: '4',
  MetaData: { CreateTime: '2026-11-10T09:00:00-08:00' },
  domain: 'QBO',
  sparse: false,
  DisplayName: 'Fixture Customer',
  GivenName: 'Ann',
  SalesTermRef: { value: '3', name: 'Net 30' },
  BillAddr: { Id: '9', Line1: '1 Main St', City: 'New York' },
});
const entry = () => ({
  Id: '6401',
  SyncToken: '2',
  sparse: false,
  TxnDate: '2026-11-10',
  Line: [
    { Id: '0', Amount: 100, JournalEntryLineDetail: { PostingType: 'Debit', AccountRef: { value: '84', name: 'Software' } } },
    { Id: '1', Amount: 100, JournalEntryLineDetail: { PostingType: 'Credit', AccountRef: { value: '35', name: 'Checking' } } },
  ],
});
const build = (changes: Changes, form: UpdateForm, fetched: Record<string, unknown> = customer()) => updateBody({ fetched, changes, form });
const bodyOf = (changes: Changes, form: UpdateForm, fetched?: Record<string, unknown>) => {
  const built = build(changes, form, fetched);
  return built.ok ? built.body : built.reason;
};

describe('446: the sparse form', () => {
  it('sends Id, SyncToken, sparse true and the changed field, nothing else', () => {
    expect(bodyOf({ GivenName: 'Bea' }, 'sparse')).toStrictEqual({ Id: '5201', SyncToken: '4', sparse: true, GivenName: 'Bea' });
  });

  it('sends the whole Line when Line changes, the lines that stay as they were included', () => {
    const [kept, moved] = entry().Line;
    const Line = [kept, { ...moved, Amount: 90 }, { Amount: 10, JournalEntryLineDetail: { PostingType: 'Credit', AccountRef: { value: '37' } } }];
    expect(bodyOf({ Line }, 'sparse', entry())).toStrictEqual({ Id: '6401', SyncToken: '2', sparse: true, Line });
  });
});

describe('446: the full-record form', () => {
  it('sends the whole fetched record, what no tool sends included, with the field replaced and sparse false', () => {
    expect(bodyOf({ GivenName: 'Bea' }, 'full-record', { ...customer(), sparse: true })).toStrictEqual({ ...customer(), GivenName: 'Bea' });
  });

  it('adds a field the fetched record lacks', () => {
    expect(bodyOf({ Notes: 'n' }, 'full-record')).toStrictEqual({ ...customer(), Notes: 'n' });
  });

  it('replaces an object field whole: a part the change leaves out is gone', () => {
    expect(bodyOf({ BillAddr: { Line1: '2 Main St' } }, 'full-record')).toStrictEqual({ ...customer(), BillAddr: { Line1: '2 Main St' } });
  });

  it.each<[string, UpdateForm, Changes, string[], Record<string, unknown>]>([
    ['a full-record entity', 'full-record', { GivenName: CLEAR }, ['GivenName'], {}],
    ['a sparse entity', 'sparse', { GivenName: CLEAR }, ['GivenName'], {}],
    ['a sparse entity, another field changed beside it', 'sparse', { GivenName: CLEAR, DisplayName: 'New' }, ['GivenName'], { DisplayName: 'New' }],
    ['two fields at once', 'sparse', { GivenName: CLEAR, BillAddr: CLEAR }, ['GivenName', 'BillAddr'], {}],
  ])('a clearing update of %s is the whole record without the field', (_case, form, changes, gone, more) => {
    const left = Object.fromEntries(Object.entries({ ...customer(), ...more }).filter(([key]) => !gone.includes(key)));
    expect(bodyOf(changes, form)).toStrictEqual({ ...left, sparse: false });
  });
});

describe('446: a field set to its current value is dropped', () => {
  it.each<[string, Changes]>([
    ['a value', { GivenName: 'Ann' }],
    ['an object, its keys in another order', { BillAddr: { City: 'New York', Line1: '1 Main St', Id: '9' } }],
    ['a reference with its name', { SalesTermRef: { value: '3', name: 'Net 30' } }],
    ['a reference without its name', { SalesTermRef: { value: '3' } }],
    ['a reference with another name (d-20261213-005330319-supervisor)', { SalesTermRef: { value: '3', name: 'net 30' } }],
    ['a cleared field that is not there', { Notes: CLEAR }],
    ['an undefined value', { GivenName: undefined }],
    ['nothing given', {}],
  ])('%s: noop in both forms', (_case, changes) => {
    for (const form of ['sparse', 'full-record'] as const) expect(build(changes, form)).toStrictEqual({ ok: false, reason: 'noop' });
  });

  it.each<[string, Record<string, unknown>]>([['without its name', {}], ['with another name', { name: 'other' }]])('a reference %s inside a line: noop', (_case, name) => {
    const Line = entry().Line.map((line) => ({ ...line, JournalEntryLineDetail: { ...line.JournalEntryLineDetail, AccountRef: { value: line.JournalEntryLineDetail.AccountRef.value, ...name } } }));
    expect(bodyOf({ Line }, 'sparse', entry())).toBe('noop');
  });

  it("lines sent as the tools send them, with no Id, are a change even when nothing else differs (D6)", () => {
    const Line = entry().Line.map(({ Id: _id, ...line }) => line);
    expect(bodyOf({ Line }, 'sparse', entry())).toStrictEqual({ Id: '6401', SyncToken: '2', sparse: true, Line });
  });

  it.each<[string, Changes]>([
    ['a reference to another value', { SalesTermRef: { value: '4' } }],
    ['an object missing a part', { BillAddr: { Id: '9', Line1: '1 Main St' } }],
    ['an object with another part', { BillAddr: { Id: '9', Line1: '1 Main St', Country: 'New York' } }],
    ['an object with one part more', { BillAddr: { Id: '9', Line1: '1 Main St', City: 'New York', Country: 'US' } }],
    ['a reference with one part more', { SalesTermRef: { value: '3', type: 'x' } }],
    ['an object without a name that is no reference', { Other: { value: '3' } }],
    ['a reference whose value is no string', { NumberRef: { value: 3 } }],
    ['a reference with no value and another name', { BareRef: { name: 'y' } }],
    ['another name under a key that only holds Ref', { RefNumber: { value: '3', name: 'y' } }],
    ['another name in a list under a …Ref key, whose items are no references', { LinkedRef: [{ value: '3', name: 'y' }] }],
    ['a value of another type', { SalesTermRef: '3' }],
    ['a list one item shorter', { Tags: ['a'] }],
    ['a list in another order', { Tags: ['b', 'a'] }],
  ])('%s is a change', (_case, changes) => {
    const fetched = { ...customer(), Other: { value: '3', name: 'x' }, NumberRef: { value: 3, name: 'x' }, BareRef: { name: 'x' }, RefNumber: { value: '3', name: 'x' }, LinkedRef: [{ value: '3', name: 'x' }], Tags: ['a', 'b'] };
    expect(bodyOf(changes, 'sparse', fetched)).toStrictEqual({ Id: '5201', SyncToken: '4', sparse: true, ...changes });
  });

  it('only the fields that change are sent and answered as the changes', () => {
    const built = build({ GivenName: 'Ann', DisplayName: 'New', Notes: CLEAR }, 'sparse');
    expect(built).toStrictEqual({ ok: true, body: { Id: '5201', SyncToken: '4', sparse: true, DisplayName: 'New' }, changes: { DisplayName: 'New' } });
  });

  it("a key named as one of Object's own methods is read as a field", () => {
    expect(build({ toString: CLEAR }, 'sparse')).toStrictEqual({ ok: false, reason: 'noop' });
  });
});

describe('446: the full-record body for no change (GK7)', () => {
  it.each<[string, UpdateForm]>([['a full-record entity', 'full-record'], ['a sparse entity', 'sparse']])('%s: the whole record, sparse false, when asked', (_case, form) => {
    const asked = updateBody({ fetched: { ...customer(), sparse: true }, changes: { GivenName: 'Ann' }, form, unchanged: 'full-record' });
    expect(asked).toStrictEqual({ ok: true, body: customer(), changes: {} });
  });

  it('asked with a change, the change is sent in its form', () => {
    const asked = updateBody({ fetched: customer(), changes: { GivenName: 'Bea' }, form: 'sparse', unchanged: 'full-record' });
    expect(asked).toStrictEqual({ ok: true, body: { Id: '5201', SyncToken: '4', sparse: true, GivenName: 'Bea' }, changes: { GivenName: 'Bea' } });
  });
});

it('446: nothing given is changed in place', () => {
  const [fetched, changes] = [customer(), { GivenName: CLEAR, DisplayName: 'New' }];
  build(changes, 'full-record', fetched);
  expect([fetched, changes]).toStrictEqual([customer(), { GivenName: CLEAR, DisplayName: 'New' }]);
});
