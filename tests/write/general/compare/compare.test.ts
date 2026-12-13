// Sanctuary Computer (quickbooks-mcp-446): the compare of the stored record with the expected one, contract 1.4 §24
// "General compare" (design §6.2 step 10). The rows are this file's own, in the contract's shape; each case is decided by one rule.
import { describe, it, expect } from '@jest/globals';
import { compareStored, type CompareRow, type Sent } from '../../../../src/write/general/compare/compare.js';
import { CLEAR, type Changes } from '../../../../src/write/general/compare/record.js';

type Json = Record<string, unknown>;
const SAME = { same: true };
const diff = (...fields: string[]) => ({ same: false, fields });

/** A list record's row: one entry per thing a case needs, each path in one column only. */
const LIST: CompareRow = {
  derived: ['BillAddr.Id', 'Id', 'MetaData', 'SubAccount', 'SyncToken', 'sparse'],
  filled: ['Active', 'BillAddr', 'CurrencyRef', 'PrintOnCheckName'],
  moves: ['Balance', 'DisplayName'],
};
const NAMED: CompareRow = { ...LIST, moves: ['Name'] };
const MONEY: CompareRow = {
  derived: ['Id', 'Line.Detail.TaxCodeRef', 'Line.Id', 'SyncToken', 'sparse'],
  filled: ['EntityRef', 'Line.LineNum', 'TxnDate'],
  moves: ['TotalAmt'],
};
const vendor = (): Json => ({
  Id: '5101',
  SyncToken: '2',
  sparse: false,
  MetaData: { LastUpdatedTime: 'a' },
  DisplayName: 'Fixture Vendor',
  CompanyName: 'Fixture Co',
  PrintOnCheckName: 'Fixture Vendor',
  Balance: 10,
  Active: true,
  TermRef: { value: '3' },
  BillAddr: { Id: '9', Line1: '1 Main St' },
});
const entry = (): Json => ({
  Id: '6401',
  SyncToken: '2',
  sparse: false,
  TxnDate: '2026-11-10',
  TotalAmt: 100,
  Line: [
    { Id: '0', LineNum: 1, Amount: 100, Detail: { PostingType: 'Debit', AccountRef: { value: '84', name: 'Software' }, Entity: { EntityRef: { value: '5101', name: 'V' }, Type: 'Vendor' } } },
    { Id: '1', LineNum: 2, Amount: 100, Detail: { PostingType: 'Credit', AccountRef: { value: '35', name: 'Checking' } } },
  ],
});
const create = (body: Json, stored: unknown, row = LIST, op: 'create' | 'reverse' = 'create') => compareStored({ op, body }, stored, row);
const UPDATES = ['update', 'inactivate', 'restore'] as const;
type UpdateOp = (typeof UPDATES)[number];
/** An update of `fetched` whose stored copy is the fetched one with `moved` over it. */
const update = (changes: Changes, moved: Json, { row = LIST, op = 'update' as UpdateOp, fetched = vendor() } = {}) =>
  compareStored({ op, fetched, changes } as Sent, { ...fetched, ...moved }, row);
const without = (record: Json, key: string): Json => Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));

describe('446: the derived column', () => {
  it('a create: a derived field the body lacks is allowed, an object whole', () => {
    expect(create({ CompanyName: 'c' }, { CompanyName: 'c', Id: '1', SyncToken: '0', MetaData: { CreateTime: 'x' } })).toStrictEqual(SAME);
  });

  it('an update: a derived field may change, appear or go', () => {
    expect(update({ CompanyName: 'c' }, { CompanyName: 'c', SyncToken: '3', MetaData: { LastUpdatedTime: 'b' }, SubAccount: true })).toStrictEqual(SAME);
    expect(compareStored({ op: 'update', fetched: vendor(), changes: { CompanyName: 'c' } }, without({ ...vendor(), CompanyName: 'c' }, 'MetaData'), LIST)).toStrictEqual(SAME);
  });

  it('a derived path inside a field: in one the write sent without it, and in one it left alone', () => {
    expect(create({ BillAddr: { Line1: 'x' } }, { BillAddr: { Line1: 'x', Id: '9' } })).toStrictEqual(SAME);
    expect(update({ BillAddr: { Line1: 'x' } }, { BillAddr: { Line1: 'x', Id: '10' } })).toStrictEqual(SAME);
    expect(update({ CompanyName: 'c' }, { CompanyName: 'c', BillAddr: { Id: '10', Line1: '1 Main St' } })).toStrictEqual(SAME);
  });

  it('a derived path in every line', () => {
    const Line = [{ Amount: 1, Detail: { a: 1 } }, { Amount: 2, Detail: { a: 2 } }];
    const stored = Line.map((line, i) => ({ ...line, Id: String(i), Detail: { ...line.Detail, TaxCodeRef: { value: 'NON' } } }));
    expect(create({ Line }, { Line: stored }, MONEY)).toStrictEqual(SAME);
  });

  it("a key with a dot in it is no path, so it can't pass for one", () => {
    expect(create({ CompanyName: 'c' }, { CompanyName: 'c', 'BillAddr.Id': 'x' })).toStrictEqual(diff('BillAddr.Id'));
  });
});

describe('446: the filled column', () => {
  it('a create: a filled field the body lacks is allowed', () => {
    expect(create({ DisplayName: 'x' }, { DisplayName: 'x', PrintOnCheckName: 'x', Active: true, BillAddr: { Line1: 'y', City: 'z' } })).toStrictEqual(SAME);
    expect(create({ Amount: 1 }, { Amount: 1, TxnDate: '2026-12-11' }, MONEY, 'reverse')).toStrictEqual(SAME);
  });

  it("CurrencyRef on a list create (DJ5): filled when the create doesn't send it, compared when it does", () => {
    const stored = { DisplayName: 'x', CurrencyRef: { value: 'USD', name: 'United States Dollar' } };
    expect(create({ DisplayName: 'x' }, stored)).toStrictEqual(SAME);
    expect(create({ DisplayName: 'x', CurrencyRef: { value: 'EUR' } }, stored)).toStrictEqual(diff('CurrencyRef.value'));
  });

  it.each(UPDATES)('an %s: an unsent filled field must equal its stored value', (op) => {
    expect(update({ CompanyName: 'c' }, { CompanyName: 'c', PrintOnCheckName: 'Other' }, { op })).toStrictEqual(diff('PrintOnCheckName'));
  });

  it("an update: an unsent filled field can't appear or go", () => {
    expect(update({ CompanyName: 'c' }, { CompanyName: 'c', CurrencyRef: { value: 'USD' } })).toStrictEqual(diff('CurrencyRef'));
    expect(compareStored({ op: 'update', fetched: vendor(), changes: { CompanyName: 'c' } }, without({ ...vendor(), CompanyName: 'c' }, 'Active'), LIST)).toStrictEqual(diff('Active'));
  });

  it("an entry matches a whole path, never a nested path's last key, in a field's child and inside a line (FA2)", () => {
    expect(update({ CompanyName: 'n' }, { CompanyName: 'n', Other: { Id: '2' } }, { fetched: { ...vendor(), Other: { Id: '1' } } })).toStrictEqual(diff('Other.Id'));
    const lines = (entry().Line as Json[]).map((l) => ({ ...l, Detail: { ...(l.Detail as Json), Id: '9' } }));
    expect(update({ TxnDate: 'x' }, { TxnDate: 'x', Line: lines }, { row: MONEY, fetched: entry() })).toStrictEqual(diff('Line.Detail.Id'));
  });

  it('an entry covers itself only: a part QuickBooks adds under a sent field is named', () => {
    expect(create({ BillAddr: { Line1: 'x' } }, { BillAddr: { Line1: 'x', City: 'y' } })).toStrictEqual(diff('BillAddr.City'));
  });

  it('inside a field the write sent, a filled path it left out is allowed, on an update too; inside one it left alone it is not', () => {
    const Line = [{ Amount: 5 }, { Amount: 5 }];
    const stored = [{ Amount: 5, LineNum: 1 }, { Amount: 5, LineNum: 2 }];
    expect(create({ Line }, { Line: stored }, MONEY)).toStrictEqual(SAME);
    expect(update({ Line }, { Line: stored }, { row: MONEY, fetched: entry() })).toStrictEqual(SAME);
    const renumbered = (entry().Line as Json[]).map((line) => ({ ...line, LineNum: 7 }));
    expect(update({ TxnDate: '2026-11-11' }, { TxnDate: '2026-11-11', Line: renumbered }, { row: MONEY, fetched: entry() })).toStrictEqual(diff('Line.LineNum'));
  });
});

describe("446: a reference's name", () => {
  it('is filled wherever a sent reference omits it: on a create, on an update, in a line, two levels down', () => {
    expect(create({ TermRef: { value: '3' } }, { TermRef: { value: '3', name: 'Net 30' } })).toStrictEqual(SAME);
    expect(update({ TermRef: { value: '4' } }, { TermRef: { value: '4', name: 'Net 60' } })).toStrictEqual(SAME);
    const sent = [{ Detail: { AccountRef: { value: '1' }, Entity: { EntityRef: { value: '5' }, Type: 'Vendor' } } }];
    const stored = [{ Detail: { AccountRef: { value: '1', name: 'a' }, Entity: { EntityRef: { value: '5', name: 'b' }, Type: 'Vendor' } } }];
    expect(create({ Line: sent }, { Line: stored }, MONEY)).toStrictEqual(SAME);
  });

  // d-20261213-005330319-supervisor: the value says which record it is; the name is QuickBooks' own.
  it('is never compared when the write sent it beside a value, at the top level and in a line; its value and type always are', () => {
    const [sent, stored] = [{ value: '3', name: 'net 30', type: 'Vendor' }, { value: '3', name: 'Net 30', type: 'Vendor' }];
    const line = (EntityRef: Json) => ({ Line: [{ Detail: { Entity: { EntityRef } } }] });
    for (const op of UPDATES) {
      expect(update({ TermRef: sent }, { TermRef: stored }, { op })).toStrictEqual(SAME);
      expect(update(line(sent), line(stored), { op, row: MONEY, fetched: entry() })).toStrictEqual(SAME);
    }
    expect(create({ TermRef: sent }, { TermRef: { value: '3', type: 'Vendor' } })).toStrictEqual(SAME);
    expect(create(line(sent), line(stored), MONEY)).toStrictEqual(SAME);
    expect(create({ TermRef: sent }, { TermRef: { ...stored, value: '4' } })).toStrictEqual(diff('TermRef.value'));
    expect(create({ TermRef: sent }, { TermRef: { ...stored, type: 'Customer' } })).toStrictEqual(diff('TermRef.type'));
    expect(create(line(sent), line({ ...stored, value: '4' }), MONEY)).toStrictEqual(diff('Line.Detail.Entity.EntityRef.value'));
    expect(create(line(sent), line({ ...stored, type: 'Customer' }), MONEY)).toStrictEqual(diff('Line.Detail.Entity.EntityRef.type'));
  });

  it('is compared in a sent reference with no value, at the top level and in a line', () => {
    expect(create({ TermRef: { name: 'a' } }, { TermRef: { name: 'b' } })).toStrictEqual(diff('TermRef.name'));
    // What was sent says whether it is a reference, not what came back (T3-1).
    expect(create({ TermRef: { name: 'a' } }, { TermRef: { value: '3', name: 'b' } })).toStrictEqual(diff('TermRef.name', 'TermRef.value'));
    const line = (name: string) => ({ Line: [{ Detail: { AccountRef: { name } } }] });
    expect(create(line('a'), line('b'), MONEY)).toStrictEqual(diff('Line.Detail.AccountRef.name'));
  });

  it("is compared in a list's items, which are no references, as updateBody counts them (FA3, FB3)", () => {
    const linked = (name: string) => ({ LinkedRef: [{ value: '3', name }] });
    expect(create(linked('a'), linked('b'))).toStrictEqual(diff('LinkedRef.name'));
    expect(update(linked('a'), linked('b'))).toStrictEqual(diff('LinkedRef.name'));
  });

  it('is named in a reference the update left alone', () => {
    expect(update({ CompanyName: 'c' }, { CompanyName: 'c', TermRef: { value: '3', name: 'Net 30' } })).toStrictEqual(diff('TermRef.name'));
  });

  it('is named under an object that is no reference', () => {
    expect(create({ Other: { value: '3' } }, { Other: { value: '3', name: 'x' } })).toStrictEqual(diff('Other.name'));
    expect(create({ TermRef: { other: '3' } }, { TermRef: { other: '3', name: 'x' } })).toStrictEqual(diff('TermRef.name'));
  });
});

describe('446: the moves column', () => {
  it.each(UPDATES)('an unsent moves field may differ on an %s', (op) => {
    expect(update({ CompanyName: 'c' }, { CompanyName: 'c', Balance: 12 }, { op })).toStrictEqual(SAME);
  });

  it('a restore of a changed amount settles sent: its total moves with it (GK2)', () => {
    const Line = [{ Amount: 90 }, { Amount: 90 }];
    expect(update({ Line }, { Line, TotalAmt: 90 }, { row: MONEY, op: 'restore', fetched: entry() })).toStrictEqual(SAME);
  });

  it.each(['create', 'reverse'] as const)('a %s moves nothing', (op) => {
    expect(create({ CompanyName: 'c' }, { CompanyName: 'c', Balance: 12 }, LIST, op)).toStrictEqual(diff('Balance'));
  });

  describe.each<[string, CompareRow]>([['DisplayName', LIST], ['Name', NAMED]])("a list record's %s", (name, row) => {
    const fetched = () => ({ ...without(vendor(), 'DisplayName'), [name]: 'Fixture' });

    it.each(UPDATES)("moves by ' (deleted)' on an %s setting Active false (GJ6, GL4)", (op) => {
      expect(update({ Active: false }, { Active: false, [name]: 'Fixture (deleted)' }, { row, op, fetched: fetched() })).toStrictEqual(SAME);
    });

    it.each<[string, unknown]>([['another suffix', 'Fixture (deleted 1)'], ['another name', 'Other (deleted)'], ['no name', null]])('by nothing else: %s', (_case, moved) => {
      expect(update({ Active: false }, { Active: false, [name]: moved }, { row, fetched: fetched() })).toStrictEqual(diff(name));
    });

    it.each<[string, Changes]>([['setting Active true', { Active: true }], ['leaving Active alone', { CompanyName: 'c' }]])("not by ' (deleted)' on an update %s", (_case, changes) => {
      expect(update(changes, { ...changes, [name]: 'Fixture (deleted)' }, { row, fetched: { ...fetched(), Active: false } })).toStrictEqual(diff(name));
    });

    it("not on a create, which sent Active false", () => {
      expect(create({ Active: false, [name]: 'Fixture' }, { Active: false, [name]: 'Fixture (deleted)' }, row)).toStrictEqual(diff(name));
    });

    it('nor from no name at all', () => {
      expect(update({ Active: false }, { Active: false, [name]: 'undefined (deleted)' }, { row, fetched: without(fetched(), name) })).toStrictEqual(diff(name));
    });

    // d-20261213-000731024-supervisor: QuickBooks adds the suffix to a name sent in the same write too.
    it.each(UPDATES)("sent beside Active false on an %s, it may be stored as sent or with ' (deleted)' added, and no other way", (op) => {
      const stored = (as: string) => update({ Active: false, [name]: 'New' }, { Active: false, [name]: as }, { row, op, fetched: fetched() });
      expect(stored('New')).toStrictEqual(SAME);
      expect(stored('New (deleted)')).toStrictEqual(SAME);
      for (const wrong of ['New (deleted 1)', 'New(deleted)', 'New (deleted) (deleted)', 'Fixture (deleted)', 'Fixture']) expect([wrong, stored(wrong)]).toStrictEqual([wrong, diff(name)]);
    });

    it.each<[string, Changes]>([['setting Active true', { Active: true }], ['leaving Active alone', {}]])("sent on an update %s, it can't gain the suffix", (_case, more) => {
      const changes = { ...more, [name]: 'New' };
      expect(update(changes, { ...changes, [name]: 'New (deleted)' }, { row, fetched: { ...fetched(), Active: false } })).toStrictEqual(diff(name));
    });
  });

  it('a sent moves field that is no name takes no suffix', () => {
    expect(update({ Active: false, Balance: 'b' }, { Active: false, Balance: 'b (deleted)' })).toStrictEqual(diff('Balance'));
  });

  it("a row without the name in its moves doesn't let it move", () => {
    expect(update({ Active: false }, { Active: false, DisplayName: 'Fixture Vendor (deleted)' }, { row: NAMED })).toStrictEqual(diff('DisplayName'));
  });
});

describe('446: a field the write sent is always compared', () => {
  it.each<[string, Json, Json, string]>([
    ['a derived field', { SubAccount: true }, { SubAccount: false }, 'SubAccount'],
    ['a derived path inside a sent field', { BillAddr: { Id: '1', Line1: 'x' } }, { BillAddr: { Id: '2', Line1: 'x' } }, 'BillAddr.Id'],
    ['a filled field, PrintOnCheckName (DK3)', { PrintOnCheckName: 'a' }, { PrintOnCheckName: 'b' }, 'PrintOnCheckName'],
    ['a moves field', { Balance: 1 }, { Balance: 2 }, 'Balance'],
    ['a field in no column', { CompanyName: 'a' }, { CompanyName: 'b' }, 'CompanyName'],
    ['a value of another type', { CompanyName: '1' }, { CompanyName: 1 }, 'CompanyName'],
  ])('%s, on a create and on an update', (_case, sent, stored, name) => {
    expect(create(sent, stored)).toStrictEqual(diff(name));
    expect(update(sent, stored)).toStrictEqual(diff(name));
  });

  it("a Purchase's EntityRef.type and a journal line's Entity.Type (DK3)", () => {
    const payee = (type: string) => ({ EntityRef: { value: '5', name: 'n', type } });
    expect(create(payee('Vendor'), payee('Customer'), MONEY)).toStrictEqual(diff('EntityRef.type'));
    const line = (Type: string) => ({ Line: [{ Detail: { Entity: { EntityRef: { value: '5', name: 'n' }, Type } } }] });
    expect(create(line('Vendor'), line('Customer'), MONEY)).toStrictEqual(diff('Line.Detail.Entity.Type'));
  });

  it('a sent list whose own path is in a column', () => {
    expect(create({ LinkedTxn: ['1'] }, { LinkedTxn: ['2'] }, { ...MONEY, derived: ['LinkedTxn'] })).toStrictEqual(diff('LinkedTxn'));
  });

  it('a sent field the stored record lacks', () => {
    expect(create({ PrintOnCheckName: 'a', SubAccount: true }, {})).toStrictEqual(diff('PrintOnCheckName', 'SubAccount'));
  });

  it("a sent path the stored record lacks, in a field's child and inside a line (FA1)", () => {
    expect(create({ Other: { Line1: '1', City: 'c' } }, { Other: { Line1: '1' } })).toStrictEqual(diff('Other.City'));
    expect(update({ Other: { Line1: '1', City: 'c' } }, { Other: { Line1: '1' } })).toStrictEqual(diff('Other.City'));
    const line = (amount: boolean) => ({ Line: [{ ...(amount ? { Amount: 5 } : {}), Detail: { PostingType: 'Debit' } }] });
    expect(create(line(true), line(false), MONEY)).toStrictEqual(diff('Line.Amount'));
    expect(update(line(true), line(false), { row: MONEY, fetched: entry() })).toStrictEqual(diff('Line.Amount'));
  });

  it('a cleared field: gone is right; kept, or filled again, is not', () => {
    expect(compareStored({ op: 'restore', fetched: vendor(), changes: { PrintOnCheckName: CLEAR } }, without(vendor(), 'PrintOnCheckName'), LIST)).toStrictEqual(SAME);
    expect(update({ PrintOnCheckName: CLEAR }, {})).toStrictEqual(diff('PrintOnCheckName'));
    expect(update({ MetaData: CLEAR }, {})).toStrictEqual(diff('MetaData'));
  });
});

describe('446: anything else is named', () => {
  it('an unsent field in no column that changes, appears or goes', () => {
    expect(update({ Active: false }, { Active: false, CompanyName: 'Other' })).toStrictEqual(diff('CompanyName'));
    expect(update({ Active: false }, { Active: false, Notes: 'n' })).toStrictEqual(diff('Notes'));
    expect(compareStored({ op: 'update', fetched: vendor(), changes: { Active: false } }, without({ ...vendor(), Active: false }, 'CompanyName'), LIST)).toStrictEqual(diff('CompanyName'));
    expect(create({ CompanyName: 'c' }, { CompanyName: 'c', Notes: 'n' })).toStrictEqual(diff('Notes'));
  });

  it('lines added, dropped, or in another order', () => {
    const Line = [{ Amount: 1 }, { Amount: 2 }];
    expect(create({ Line }, { Line: [...Line, { Amount: 3 }] }, MONEY)).toStrictEqual(diff('Line'));
    expect(create({ Line }, { Line: [Line[0]] }, MONEY)).toStrictEqual(diff('Line'));
    expect(create({ Line }, { Line: [Line[1], Line[0]] }, MONEY)).toStrictEqual(diff('Line.Amount'));
  });

  it.each<[string, unknown, unknown]>([['an object for a list', [1], { 0: 1 }], ['a list for an object', { 0: 1 }, [1]], ['a value for an object', { a: 1 }, 1], ['null for an object', { a: 1 }, null]])('%s', (_case, sent, stored) => {
    expect(create({ CompanyName: sent }, { CompanyName: stored })).toStrictEqual(diff('CompanyName'));
  });

  it.each<[string, unknown]>([['null', null], ['undefined', undefined], ['a string', 'x'], ['a list', [{ CompanyName: 'c' }]]])('a stored copy that is %s holds nothing', (_case, stored) => {
    expect(create({ CompanyName: 'c' }, stored)).toStrictEqual(diff('CompanyName'));
  });

  it("a stored key named as one of Object's own methods", () => {
    expect(create({ CompanyName: 'c' }, { CompanyName: 'c', toString: 'x' })).toStrictEqual(diff('toString'));
    expect(create({ toString: 'x' }, {})).toStrictEqual(diff('toString'));
  });

  it('every difference once, sorted by code unit', () => {
    const Line = [{ Amount: 1 }, { Amount: 2 }];
    expect(create({ Line, b: 1, B: 1 }, { Line: [{ Amount: 3 }, { Amount: 4 }], b: 2, B: 2 }, MONEY)).toStrictEqual(diff('B', 'Line.Amount', 'b'));
  });
});

it('446: an undefined value is no change: the field keeps its fetched value, or is filled', () => {
  expect(update({ CompanyName: undefined }, {})).toStrictEqual(SAME);
  expect(update({ CompanyName: undefined }, { CompanyName: 'Other' })).toStrictEqual(diff('CompanyName'));
  expect(create({ DisplayName: 'x', Active: undefined }, { DisplayName: 'x', Active: true })).toStrictEqual(SAME);
});

// d-20261213-001751241-supervisor: settling an unanswered update compares only the intent's `fields`, from its `before` and `after`.
it("446: settles on a record cut down to an intent's fields, a field absent from after given as CLEAR", () => {
  const before = { Line: entry().Line, TermRef: { value: '3', name: 'Net 30' }, PrivateNote: 'n' };
  const after = { Line: [{ Amount: 5, Detail: { AccountRef: { value: '35' } } }], TermRef: { value: '4' } };
  const landed = { Line: [{ Id: '2', LineNum: 1, Amount: 5, Detail: { AccountRef: { value: '35', name: 'Checking' } } }], TermRef: { value: '4', name: 'Net 60' } };
  const settle = (stored: Json) => compareStored({ op: 'update', fetched: before, changes: { ...after, PrivateNote: CLEAR } }, stored, MONEY);
  expect(settle(landed)).toStrictEqual(SAME);
  expect(settle({ ...landed, PrivateNote: 'n' })).toStrictEqual(diff('PrivateNote'));
  expect(settle(before)).toStrictEqual(diff('Line', 'PrivateNote', 'TermRef.value'));
});
