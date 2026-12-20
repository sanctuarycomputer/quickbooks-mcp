// Sanctuary Computer (quickbooks-mcp-586): what a reversal can't carry from where it is held is refused `narrowed`, never dropped unsaid
// (contract 1.4 §27 Reversals, *Read strictly*): a project or custom fields on the record, a line, or an object either holds; a `ClassRef`,
// `DepartmentRef` or `CustomerRef`, with an id or none, where its row doesn't carry it from; and a record in another currency than the home
// one, or with the home one not known, with no rate (537 FA3).
import { describe, expect, it, jest } from '@jest/globals';
import type { ById, Prefs } from '../../../../../src/write/general/family.js';
import type { UndoGiven } from '../../../../../src/write/general/path.js';
import type { Rec } from '../../../../../src/write/general/rules/index.js';
import { reverseCreate } from '../../../../../src/write/general/money/reverse/index.js';
import { writeRig } from '../../../write-rig.js';
import { attemptOf, textOf, undoFixture } from '../../settle/undo-rig.js';
import { KINDS, ORIGINALS, reversing, totalled, type Kind } from './rig.js';

jest.setTimeout(30000);

const HOME: Prefs = { multiCurrency: false, homeCurrency: 'USD', bookCloseDate: '2026-10-31' };
const MULTI: Prefs = { ...HOME, multiCurrency: true };
const TYPES: Record<string, string> = { '35': 'Bank', '36': 'Credit Card', '37': 'Bank', '40': 'Income', '77': 'Expense', '84': 'Expense' };
/** Accounts by id, each in the home currency; any other is missing. */
const readById = (async (_path: string, id: string) =>
  TYPES[id] === undefined ? { kind: 'missing' } : { kind: 'found', record: { Id: id, AccountType: TYPES[id], CurrencyRef: { value: 'USD' } } }) as ById;
const ask = (entity: string, stored: Rec, prefs: Prefs = HOME): ReturnType<typeof reverseCreate> =>
  reverseCreate({ attempt: attemptOf({ entity, op: 'create', after: {}, id_after: String(stored.Id), sync_token_after: '0' }) as any, op: 'reverse', stored, prefs, readById } as UndoGiven);
const hook = (kind: Kind, over: Rec, prefs: Prefs = HOME) => ask(ORIGINALS[kind].entity, totalled(ORIGINALS[kind].entity, ORIGINALS[kind].stored, over), prefs);
const no = (kase: string): Rec => ({ ok: false, reason: 'write:no-reversal', detail: { case: kase } });
const NARROWED = no('narrowed');

/** The details a row reads, and two kinds no row reads off these lines (spec-1 S1): a reference in one is carried from nowhere. */
const DETAILS = ['JournalEntryLineDetail', 'AccountBasedExpenseLineDetail', 'DepositLineDetail', 'ItemBasedExpenseLineDetail', 'SalesItemLineDetail'];
/** The detail each row reads off a line. */
const READS: Record<Kind, string> = {
  journalentry: 'JournalEntryLineDetail',
  card: 'AccountBasedExpenseLineDetail',
  credit: 'AccountBasedExpenseLineDetail',
  cash: 'AccountBasedExpenseLineDetail',
  transfer: '',
  deposit: 'DepositLineDetail',
};
const LINED: Kind[] = ['journalentry', 'card', 'credit', 'cash', 'deposit'];
const REFS = ['ClassRef', 'DepartmentRef', 'CustomerRef'];
const linesOf = (kind: Kind): any[] => ORIGINALS[kind].stored.Line as any[];
/** The original's lines, the last one's own parts and the parts of one of its details as given: so a check of the first line alone misses it. */
const lastLine = (kind: Kind, line: Rec, detail: Rec = {}, where: string = READS[kind]): Rec => {
  const lines = linesOf(kind);
  const last = lines[lines.length - 1];
  return { Line: [...lines.slice(0, -1), { ...last, ...line, [where]: { ...last[where], ...detail } }], TotalAmt: ORIGINALS[kind].stored.TotalAmt };
};
/** An id no original holds already (the rig's first lines hold class 12), so a carried one is seen in the reversal as this one. */
const ID = { value: '13', name: 'Fixture' };

/**
 * Where each row carries a reference from, and what it answers for one there, written apart from the code: the record's `DepartmentRef` on a
 * Purchase or Deposit; a journal line's class and department; a Purchase line's class and customer (a check's customer answers
 * `customer-line`); a deposit line's class. Every other place answers `narrowed`.
 */
function expected(kind: Kind, place: string, ref: string): Rec {
  const carried: Record<Kind, string[]> = {
    journalentry: ['detail ClassRef', 'detail DepartmentRef'],
    card: ['record DepartmentRef', 'detail ClassRef', 'detail CustomerRef'],
    credit: ['record DepartmentRef', 'detail ClassRef', 'detail CustomerRef'],
    cash: ['record DepartmentRef', 'detail ClassRef', 'detail CustomerRef'],
    transfer: [],
    deposit: ['record DepartmentRef', 'detail ClassRef'],
  };
  if (!carried[kind].includes(`${place} ${ref}`)) return NARROWED;
  return kind === 'cash' && ref === 'CustomerRef' ? no('customer-line') : { ok: true };
}
type Place = [string, string, Kind, string, Rec];
const PLACES: Place[] = [
  ...KINDS.flatMap((kind) => REFS.map((ref): Place => [`the ${kind} record's ${ref}`, 'record', kind, ref, { [ref]: ID }])),
  ...LINED.flatMap((kind) => REFS.map((ref): Place => [`a ${kind} line's own ${ref}`, 'line', kind, ref, lastLine(kind, { [ref]: ID })])),
  ...LINED.flatMap((kind) =>
    DETAILS.flatMap((where) => REFS.map((ref): Place => [`a ${kind} line's ${where}.${ref}`, where === READS[kind] ? 'detail' : 'other detail', kind, ref, lastLine(kind, {}, { [ref]: ID }, where)])),
  ),
];

describe('a reference with an id is carried, or narrowed where its row cannot carry it, never dropped (537 spec-1 F5)', () => {
  it.each<[string, Kind, Rec]>([
    ['a journal header ClassRef', 'journalentry', { ClassRef: ID }],
    ['a journal header DepartmentRef', 'journalentry', { DepartmentRef: ID }],
    ['a journal line CustomerRef', 'journalentry', lastLine('journalentry', {}, { CustomerRef: ID })],
    ['a deposit line CustomerRef', 'deposit', lastLine('deposit', {}, { CustomerRef: ID })],
    ['a deposit line DepartmentRef', 'deposit', lastLine('deposit', {}, { DepartmentRef: ID })],
    ['a card line DepartmentRef', 'card', lastLine('card', {}, { DepartmentRef: ID })],
    ['a check line DepartmentRef', 'cash', lastLine('cash', {}, { DepartmentRef: ID })],
    ['a Transfer DepartmentRef', 'transfer', { DepartmentRef: ID }],
    ['a Transfer ClassRef', 'transfer', { ClassRef: ID }],
    ['a card header ClassRef', 'card', { ClassRef: ID }],
    ['a deposit header CustomerRef', 'deposit', { CustomerRef: ID }],
    ['a deposit CashBack ClassRef', 'deposit', { CashBack: { ...(ORIGINALS.deposit.stored.CashBack as Rec), ClassRef: ID } }],
    ['a deposit CashBack DepartmentRef', 'deposit', { CashBack: { ...(ORIGINALS.deposit.stored.CashBack as Rec), DepartmentRef: ID } }],
    // task-2 T2-2: with an id or none.
    ['a deposit CashBack ClassRef with no id', 'deposit', { CashBack: { ...(ORIGINALS.deposit.stored.CashBack as Rec), ClassRef: {} } }],
    ['a journal line SalesItemLineDetail ClassRef', 'journalentry', lastLine('journalentry', {}, { ClassRef: ID }, 'SalesItemLineDetail')],
    ['a deposit line ItemBasedExpenseLineDetail ClassRef', 'deposit', lastLine('deposit', {}, { ClassRef: ID }, 'ItemBasedExpenseLineDetail')],
    // spec-2 S7: an object inside a list the line holds, past its first (task-2 T2-3).
    ['a journal line reference in an object inside a list', 'journalentry', lastLine('journalentry', { SalesItemLineDetail: [{}, { ClassRef: ID }] })],
  ])('%s: narrowed', async (_name, kind, over) => {
    expect(await hook(kind, over)).toEqual(NARROWED);
  });
  it.each(PLACES)('%s: as its row carries it', async (_name, place, kind, ref, over) => {
    expect(await hook(kind, over)).toMatchObject(expected(kind, place, ref));
  });
  it.each(PLACES.filter(([, place, kind, ref]) => expected(kind, place, ref).ok === true))('%s: in the reversal, by its id', async (_name, place, kind, ref, over) => {
    const answer: any = await hook(kind, over);
    expect(answer).toMatchObject({ ok: true });
    const lines: any[] = answer.fields.Line;
    if (kind === 'card' || kind === 'credit') {
      const held = place === 'record' ? answer.fields[ref] : lines[lines.length - 1].AccountBasedExpenseLineDetail[ref];
      expect(held).toEqual({ value: '13' });
    } else {
      // A journal: the record's department on every line; a line's own on the line it reverses.
      const holding = lines.filter((line) => line.JournalEntryLineDetail[ref]?.value === '13');
      expect(holding.length).toBeGreaterThanOrEqual(place === 'record' ? lines.length : 1);
    }
  });
  it('a description-only journal line posts nothing: a reference with an id on it refuses nothing', async () => {
    const note = { Id: '9', DetailType: 'DescriptionOnly', Description: 'a note', ClassRef: ID, CustomerRef: ID, DescriptionLineDetail: { ClassRef: ID } };
    expect(await hook('journalentry', { Line: [...linesOf('journalentry'), note] })).toMatchObject({ ok: true });
  });
  it.each(PLACES.filter(([, place]) => place !== 'detail'))('%s held as null is none: it goes', async (_name, place, kind, ref) => {
    const over = place === 'record' ? { [ref]: null } : place === 'line' ? lastLine(kind, { [ref]: null }) : lastLine(kind, {}, { [ref]: null }, DETAILS.find((d) => d !== READS[kind]));
    expect(await hook(kind, over)).toMatchObject({ ok: true });
  });
});

describe('a project or custom fields on the record are narrowed (537 spec-1 F4)', () => {
  it.each(KINDS.flatMap((kind): [string, Kind, Rec][] => [
    [`a project on the ${kind} record`, kind, { ProjectRef: { value: '900' } }],
    [`custom fields on the ${kind} record`, kind, { CustomExtensions: [{ AssociatedValues: [{ Key: '1', Value: 'x' }] }] }],
    [`custom fields of the ${kind} record held as no list`, kind, { CustomExtensions: {} }],
  ]))('%s', async (_name, kind, over) => {
    expect(await hook(kind, over)).toEqual(NARROWED);
  });
  it.each(KINDS)('the %s record with ProjectRef null and an empty list of custom fields holds none: it goes', async (kind) => {
    expect(await hook(kind, { ProjectRef: null, CustomExtensions: [] })).toMatchObject({ ok: true });
    expect(await hook(kind, { CustomExtensions: null })).toMatchObject({ ok: true });
  });
});

describe('a project or custom fields in an object the record or a line holds are narrowed (spec-2 S6)', () => {
  const PROJECT = { ProjectRef: { value: '900' } };
  const CUSTOM = { CustomExtensions: [{ AssociatedValues: [{ Key: '1', Value: 'x' }] }] };
  it.each<[string, Kind, Rec]>([
    ['a project in a deposit CashBack', 'deposit', { CashBack: { ...(ORIGINALS.deposit.stored.CashBack as Rec), ...PROJECT } }],
    ['custom fields in a journal line SalesItemLineDetail', 'journalentry', lastLine('journalentry', {}, CUSTOM, 'SalesItemLineDetail')],
    ['a project in a deposit line ItemBasedExpenseLineDetail', 'deposit', lastLine('deposit', {}, PROJECT, 'ItemBasedExpenseLineDetail')],
  ])('%s', async (_name, kind, over) => {
    expect(await hook(kind, over)).toEqual(NARROWED);
  });
  it('a CashBack whose project is null and whose list of custom fields is empty holds none: it goes', async () => {
    expect(await hook('deposit', { CashBack: { ...(ORIGINALS.deposit.stored.CashBack as Rec), ProjectRef: null, CustomExtensions: [] } })).toMatchObject({ ok: true });
  });
});

describe('a record in another currency with no rate is narrowed, never left to QuickBooks to pick (537 FA3)', () => {
  const EUR = { value: 'EUR', name: 'Euro' };
  const UNKNOWN: Prefs = { ...MULTI, homeCurrency: null };
  it.each(['journalentry', 'card', 'credit'] as Kind[])('a multi-currency %s in euros, its rate left out or null', async (kind) => {
    expect(await hook(kind, { CurrencyRef: EUR }, MULTI)).toEqual(NARROWED);
    expect(await hook(kind, { CurrencyRef: EUR, ExchangeRate: null }, MULTI)).toEqual(NARROWED);
  });
  it.each(['journalentry', 'card', 'credit'] as Kind[])('a multi-currency %s in euros with its rate goes, the rate sent', async (kind) => {
    expect(await hook(kind, { CurrencyRef: EUR, ExchangeRate: 1.1 }, MULTI)).toMatchObject({ ok: true, fields: { CurrencyRef: { value: 'EUR' }, ExchangeRate: 1.1 } });
  });
  it.each(['journalentry', 'card', 'credit'] as Kind[])('a multi-currency %s in the home currency with no rate goes', async (kind) => {
    const answer: any = await hook(kind, { ExchangeRate: undefined }, MULTI);
    expect(answer).toMatchObject({ ok: true, fields: { CurrencyRef: { value: 'USD' } } });
    expect(answer.fields.ExchangeRate).toBeUndefined();
  });
  it.each(['journalentry', 'card', 'credit'] as Kind[])('a %s in euros with no rate, in a company of one currency, goes as today', async (kind) => {
    expect(await hook(kind, { CurrencyRef: EUR }, HOME)).toMatchObject({ ok: true, fields: { CurrencyRef: { value: 'EUR' } } });
  });
  it.each(['journalentry', 'card'] as Kind[])('a multi-currency %s whose home currency is not known: no rate is narrowed, a rate goes', async (kind) => {
    expect(await hook(kind, {}, UNKNOWN)).toEqual(NARROWED);
    expect(await hook(kind, { ExchangeRate: 1 }, UNKNOWN)).toMatchObject({ ok: true });
  });
});

describe('the order: linked first, then what it cannot carry, before the row', () => {
  it('a linked record holding a reference it cannot carry answers linked', async () => {
    expect(await hook('card', { ClassRef: ID, LinkedTxn: [{ TxnId: '1', TxnType: 'ReimburseCharge' }] })).toEqual(no('linked'));
  });
  it('a reference it cannot carry is judged before a customer line, an account gone and a malformed line', async () => {
    const customer = lastLine('cash', {}, { CustomerRef: ID });
    expect(await hook('cash', { ...customer, ClassRef: ID })).toEqual(NARROWED);
    expect(await hook('cash', { ...lastLine('cash', {}, { AccountRef: { value: '999' } }), ProjectRef: { value: '900' } })).toEqual(NARROWED);
    expect(await hook('deposit', { DepositToAccountRef: undefined, CustomerRef: ID })).toEqual(NARROWED);
  });
});

describe('through the started server', () => {
  const rig = writeRig();
  const STEPS = textOf(undoFixture('no-reversal-narrowed'));
  it.each<[string, Kind, Rec]>([
    ['a journal header ClassRef', 'journalentry', { ClassRef: ID }],
    ['a project on the card record', 'card', { ProjectRef: { value: '900' } }],
  ])('%s: the by-hand steps, and nothing asked to be sent', async (_name, kind, over) => {
    const u = reversing(rig, kind, over);
    expect(textOf(await u.undo())).toBe(STEPS);
    expect(rig.posts()).toEqual([]);
    expect(u.g.intents()).toEqual([]);
  });
});
