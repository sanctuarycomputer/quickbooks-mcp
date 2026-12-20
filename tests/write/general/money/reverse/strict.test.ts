// Sanctuary Computer (quickbooks-mcp-537): the reversal reads its original strictly (contract 1.4 §27 Reversals, *Read strictly*): a part
// a row can't read or carry is refused `narrowed`, never dropped or guessed. The hook alone, then through the started server; and the
// orders and arms 436's finals found no case for.
import { describe, expect, it, jest } from '@jest/globals';
import type { ById, Prefs } from '../../../../../src/write/general/family.js';
import type { UndoGiven } from '../../../../../src/write/general/path.js';
import type { Rec } from '../../../../../src/write/general/rules/index.js';
import { reverseCreate } from '../../../../../src/write/general/money/reverse/index.js';
import { writeRig } from '../../../write-rig.js';
import { attemptOf, textOf, undoFixture } from '../../settle/undo-rig.js';
import { KINDS, ORIGINALS, postings, flip, resultOf, reversing, sorted, totalled, type Kind } from './rig.js';

jest.setTimeout(30000);

const HOME: Prefs = { multiCurrency: false, homeCurrency: 'USD', bookCloseDate: '2026-10-31' };
const MULTI: Prefs = { ...HOME, multiCurrency: true };
const TYPES: Record<string, string> = { '35': 'Bank', '36': 'Credit Card', '37': 'Bank', '40': 'Income', '77': 'Expense', '84': 'Expense' };
/** Accounts by id; any other is missing. */
const readById = (async (_path: string, id: string) =>
  TYPES[id] === undefined ? { kind: 'missing' } : { kind: 'found', record: { Id: id, AccountType: TYPES[id], CurrencyRef: { value: 'USD' } } }) as ById;
const ask = (entity: string, stored: Rec, prefs: Prefs = HOME): ReturnType<typeof reverseCreate> =>
  reverseCreate({ attempt: attemptOf({ entity, op: 'create', after: {}, id_after: String(stored.Id), sync_token_after: '0' }) as any, op: 'reverse', stored, prefs, readById } as UndoGiven);
const hook = (kind: Kind, over: Rec, prefs: Prefs = HOME) => ask(ORIGINALS[kind].entity, totalled(ORIGINALS[kind].entity, ORIGINALS[kind].stored, over), prefs);
const no = (kase: string): Rec => ({ ok: false, reason: 'write:no-reversal', detail: { case: kase } });
const NARROWED = no('narrowed');
const FORK = { ok: false, reason: 'fork-error', detail: {} };

const DETAIL: Record<Kind, string> = {
  journalentry: 'JournalEntryLineDetail',
  card: 'AccountBasedExpenseLineDetail',
  credit: 'AccountBasedExpenseLineDetail',
  cash: 'AccountBasedExpenseLineDetail',
  transfer: '',
  deposit: 'DepositLineDetail',
};
const linesOf = (kind: Kind): any[] => ORIGINALS[kind].stored.Line as any[];
/** The original's lines, the last one's own parts and its detail's as given: so a check of the first line alone misses it. */
const lastLine = (kind: Kind, line: Rec, detail: Rec = {}): Rec => {
  const lines = linesOf(kind);
  const last = lines[lines.length - 1];
  return { Line: [...lines.slice(0, -1), { ...last, ...line, [DETAIL[kind]]: { ...last[DETAIL[kind]], ...detail } }], TotalAmt: ORIGINALS[kind].stored.TotalAmt };
};
const LINED: Kind[] = ['journalentry', 'card', 'credit', 'cash', 'deposit'];
const REFS = ['ClassRef', 'DepartmentRef', 'CustomerRef'];
const IDLESS: [string, unknown][] = [
  ['a name alone', { name: 'Fixture' }],
  ['a value that is no id', { value: 'abc' }],
  ['no object', '12'],
];

describe('a held reference with no id is narrowed, never dropped (436 FA1, FB6)', () => {
  const places: [string, Kind, (ref: unknown) => Rec][] = [
    ...LINED.map((kind): [string, Kind, (ref: unknown) => Rec] => [`a ${kind} line's ClassRef`, kind, (ClassRef) => lastLine(kind, {}, { ClassRef })]),
    ["a journalentry line's DepartmentRef", 'journalentry', (DepartmentRef) => lastLine('journalentry', {}, { DepartmentRef })],
    ...(['card', 'credit', 'cash', 'deposit'] as Kind[]).map((kind): [string, Kind, (ref: unknown) => Rec] => [`a ${kind}'s DepartmentRef`, kind, (DepartmentRef) => ({ DepartmentRef })]),
    ...(['card', 'credit', 'cash'] as Kind[]).map((kind): [string, Kind, (ref: unknown) => Rec] => [`a ${kind} line's CustomerRef`, kind, (CustomerRef) => lastLine(kind, {}, { CustomerRef })]),
    // On the record, for every row, and on the line itself rather than its detail: no row carries a reference from these, so only the
    // strict read stands between it and a silent drop (task-2 review T2-1).
    ...KINDS.flatMap((kind) => REFS.filter((ref) => ref !== 'DepartmentRef' || kind === 'journalentry' || kind === 'transfer').map((ref): [string, Kind, (ref: unknown) => Rec] => [`the ${kind} record's ${ref}`, kind, (held) => ({ [ref]: held })])),
    ...LINED.flatMap((kind) => REFS.map((ref): [string, Kind, (ref: unknown) => Rec] => [`a ${kind} line's own ${ref}`, kind, (held) => lastLine(kind, { [ref]: held })])),
  ];
  it.each(places.flatMap(([place, kind, over]) => IDLESS.map(([shape, ref]): [string, string, Kind, Rec] => [place, shape, kind, over(ref)])))('%s, %s', async (_place, _shape, kind, over) => {
    expect(await hook(kind, over)).toEqual(NARROWED);
  });
  it.each(places)('%s held as null is none: it goes', async (_place, kind, over) => {
    expect(await hook(kind, over(null))).toMatchObject({ ok: true });
  });
});

describe('a mark, a rate or a currency it cannot read is narrowed (436 FB6, FB7)', () => {
  it.each<[string, Kind, Rec]>([
    ['a card Credit held as text', 'card', { Credit: 'true' }],
    ['a card Credit held as a number', 'card', { Credit: 1 }],
    ['a check Credit held as text', 'cash', { Credit: 'false' }],
    ['a journal Adjustment held as text', 'journalentry', { Adjustment: 'true' }],
    ['a journal rate held as text', 'journalentry', { ExchangeRate: '1.1' }],
    ['a card rate held as text', 'card', { ExchangeRate: '1.1' }],
    ['a credit rate held as an object', 'credit', { ExchangeRate: {} }],
    ['a journal currency with no code', 'journalentry', { CurrencyRef: { name: 'Euro' } }],
    ['a card currency with an empty code', 'card', { CurrencyRef: { value: '' } }],
    ['a journal currency held as text', 'journalentry', { CurrencyRef: 'USD' }],
    ['a card Credit held as an object', 'card', { Credit: {} }],
    ['a journal Adjustment held as a list', 'journalentry', { Adjustment: [] }],
    ['a journal rate held as true', 'journalentry', { ExchangeRate: true }],
  ])('%s', async (_name, kind, over) => {
    expect(await hook(kind, over)).toEqual(NARROWED);
  });
  it.each<[string, Kind, Rec]>([
    ['Credit: false', 'card', { Credit: false }],
    ['Credit: null', 'card', { Credit: null }],
    ['Adjustment: false', 'journalentry', { Adjustment: false }],
    ['Adjustment: null', 'journalentry', { Adjustment: null }],
    ['ExchangeRate: null', 'journalentry', { ExchangeRate: null }],
    ['CurrencyRef: null, in a company of one currency', 'journalentry', { CurrencyRef: null }],
  ])('%s is read, or none: it goes', async (_name, kind, over) => {
    expect(await hook(kind, over)).toMatchObject({ ok: true });
  });
  it.each(['journalentry', 'card', 'credit'] as Kind[])('a multi-currency %s with no currency, left out or null', async (kind) => {
    expect(await hook(kind, { CurrencyRef: undefined }, MULTI)).toEqual(NARROWED);
    expect(await hook(kind, { CurrencyRef: null }, MULTI)).toEqual(NARROWED);
    expect(await hook(kind, {}, MULTI)).toMatchObject({ ok: true, fields: { CurrencyRef: { value: 'USD' } } });
  });
});

describe('a project or a custom field on a line is narrowed (436 FB1)', () => {
  const PROJECT = { ProjectRef: { value: '900' } };
  const CUSTOM = { CustomExtensions: [{ AssociatedValues: [{ Key: '1', Value: 'x' }] }] };
  it.each(LINED.flatMap((kind): [string, Kind, Rec][] => [
    [`a project on a ${kind} line`, kind, lastLine(kind, PROJECT)],
    [`a project in a ${kind} line's detail`, kind, lastLine(kind, {}, PROJECT)],
    [`a custom field on a ${kind} line`, kind, lastLine(kind, CUSTOM)],
    [`a custom field in a ${kind} line's detail`, kind, lastLine(kind, {}, CUSTOM)],
    [`custom fields of a ${kind} line held as no list`, kind, lastLine(kind, { CustomExtensions: {} })],
  ]))('%s', async (_name, kind, over) => {
    expect(await hook(kind, over)).toEqual(NARROWED);
  });
  it.each(LINED)('a %s line whose list of custom fields is empty, or null, holds none: it goes', async (kind) => {
    expect(await hook(kind, lastLine(kind, { CustomExtensions: [], ProjectRef: null }))).toMatchObject({ ok: true });
    expect(await hook(kind, lastLine(kind, { CustomExtensions: null }))).toMatchObject({ ok: true });
  });
});

describe('an amount that is no number is narrowed (436 FA6)', () => {
  const NONE: [string, unknown][] = [['a hex text', '0x10'], ['a decimal text', '20'], ['null', null], ['left out', undefined], ['past every cent', 1e300]];
  // Each text spells the line's own amount, so the total still holds and the text alone refuses.
  const texts = (kind: Kind): [string, unknown][] => {
    const own = Number((ORIGINALS[kind].stored.Line as Rec[]).slice(-1)[0].Amount);
    return [['a hex text', `0x${own.toString(16)}`], ['a decimal text', String(own)]];
  };
  it.each(LINED.flatMap((kind) => [...texts(kind), ...NONE.slice(2)].map(([shape, Amount]): [string, string, Kind, Rec] => [kind, shape, kind, lastLine(kind, { Amount })])))('a %s line, %s', async (_kind, _shape, kind, over) => {
    expect(await hook(kind, over)).toEqual(NARROWED);
  });
  it.each<[string, unknown]>([...NONE, ['below zero', -300]])("a Transfer's, %s", async (_shape, Amount) => {
    expect(await hook('transfer', { Amount })).toEqual(NARROWED);
  });
  it('a Transfer of zero is no amount below zero: it goes', async () => {
    expect(await hook('transfer', { Amount: 0 })).toMatchObject({ ok: true, fields: { Amount: 0 } });
  });
  // The total is as the text would post, so the text alone refuses.
  const back = (Amount: unknown, TotalAmt: number): Rec => ({ CashBack: { AccountRef: { value: '37' }, Amount }, TotalAmt });
  it.each<[string, unknown, number?]>([
    ['a hex text', '0xa'],
    ['an exponent', '1e1'],
    ['a sign', '+10'],
    ['spaces', ' 10 '],
    ['no digit before the point', '.5', 99.5],
    ['no digit after it', '10.'],
    ['a second line', '10\n'],
    ['left out', undefined],
    ['null', null],
  ])("a CashBack's, %s", async (_shape, Amount, total = 90) => {
    expect(await hook('deposit', back(Amount, total))).toEqual(NARROWED);
  });
  it.each<[string, unknown]>([['a number', -10], ['a text', '-10']])("a CashBack's below zero, %s, its total as it would post", async (_shape, Amount) => {
    expect(await hook('deposit', back(Amount, 110))).toEqual(NARROWED);
  });
  it.each<[string, unknown, number]>([
    ['a number', 10, 10],
    ['whole digits', '10', 10],
    ['two places', '10.00', 10],
    ['zero', 0, 0],
  ])("a CashBack's as %s is read (contract 1.4 types it a text)", async (_shape, Amount, cash) => {
    const answer: any = await hook('deposit', back(Amount, 100 - cash));
    expect(answer.ok).toBe(true);
    expect(answer.fields.Line[2]).toMatchObject({ Amount: cash, JournalEntryLineDetail: { PostingType: 'Credit', AccountRef: { value: '37' } } });
  });
  it.each(['card', 'cash', 'deposit'] as Kind[])('a %s total held as text is no total', async (kind) => {
    expect(await hook(kind, { TotalAmt: String(ORIGINALS[kind].stored.TotalAmt) })).toEqual(NARROWED);
  });
  it('a Journal Entry tax total held as text is no zero', async () => {
    expect(await hook('journalentry', { TxnTaxDetail: { TotalTax: '0' } })).toEqual(NARROWED);
  });
});

describe('what still answers as it did (ruling 1 Q3)', () => {
  it('a description-only journal line posts nothing: what it lacks or holds refuses nothing', async () => {
    const note = { Id: '9', DetailType: 'DescriptionOnly', ProjectRef: { value: '900' }, CustomExtensions: [{}], JournalEntryLineDetail: { ClassRef: { name: 'x' }, DepartmentRef: {}, Entity: {} } };
    const answer: any = await hook('journalentry', { Line: [...linesOf('journalentry'), note] });
    expect(answer.ok).toBe(true);
    expect(answer.fields.Line).toHaveLength(3);
  });
  // No other row reads a line's DetailType: a line so marked that holds its account posts, so it is read as any line is.
  it.each((['card', 'credit', 'cash', 'deposit'] as Kind[]).flatMap((kind): [string, Kind, Rec, Rec][] => [
    [`a ${kind} line marked description-only, its class with no id`, kind, {}, { ClassRef: { name: 'x' } }],
    [`a ${kind} line marked description-only, with a project`, kind, { ProjectRef: { value: '900' } }, {}],
  ]))('%s: narrowed', async (_name, kind, line, detail) => {
    const DetailType = 'DescriptionOnly';
    expect(await hook(kind, lastLine(kind, { DetailType }))).toMatchObject({ ok: true });
    expect(await hook(kind, lastLine(kind, { ...line, DetailType }, detail))).toEqual(NARROWED);
  });
  it.each<[string, Kind, Rec]>([
    ['a journal line with no account, its amount no number', 'journalentry', lastLine('journalentry', { Amount: 'x' }, { AccountRef: undefined })],
    ['a journal line of neither side, its amount left out', 'journalentry', lastLine('journalentry', { Amount: undefined }, { PostingType: 'debit' })],
    ['a deposit line with no account, its amount no number', 'deposit', lastLine('deposit', { Amount: 'x' }, { AccountRef: undefined })],
    ['a CashBack with no account, its amount no number', 'deposit', { CashBack: { Amount: 'x' } }],
    ['a Transfer with no to-account, its amount no number', 'transfer', { ToAccountRef: {}, Amount: 'x' }],
    ['a journal line with no account', 'journalentry', lastLine('journalentry', {}, { AccountRef: { name: 'x' } })],
    ['a journal line of neither side', 'journalentry', lastLine('journalentry', {}, { PostingType: 'debit' })],
    ['a deposit line with no account', 'deposit', lastLine('deposit', {}, { AccountRef: {} })],
    ['a deposit with no account', 'deposit', { DepositToAccountRef: { name: 'x' } }],
    ['a CashBack with no account', 'deposit', { CashBack: { Amount: 10 } }],
    ['a Transfer with no from-account', 'transfer', { FromAccountRef: {} }],
    ['a Transfer with no to-account', 'transfer', { ToAccountRef: {} }],
  ])('%s is fork-error', async (_name, kind, over) => {
    expect(await hook(kind, over)).toEqual(FORK);
  });
});

describe('a reversal of more than 100 lines is narrowed, never write:size (436 FB5)', () => {
  /** `count` lines of `kind`, balanced and totalled, with `over` on top. */
  const grown = (kind: Kind, count: number, over: Rec = {}): Rec => {
    const line = (n: number): Rec => {
      if (kind === 'deposit') return { Id: String(n), Amount: 1, DepositLineDetail: { AccountRef: { value: '40' } } };
      if (kind === 'journalentry') return { Id: String(n), DetailType: 'JournalEntryLineDetail', Amount: 1, JournalEntryLineDetail: { PostingType: n % 2 ? 'Debit' : 'Credit', AccountRef: { value: '77' } } };
      return { Id: String(n), DetailType: 'AccountBasedExpenseLineDetail', Amount: 1, AccountBasedExpenseLineDetail: { AccountRef: { value: '77' } } };
    };
    return { Line: Array.from({ length: count }, (_x, n) => line(n)), ...over };
  };
  const NO_BACK = { CashBack: undefined };
  it.each<[string, Kind, number, Rec]>([
    ['a check Purchase', 'cash', 99, {}],
    ['a Cash Purchase', 'cash', 99, { PaymentType: 'Cash' }],
    ['a Deposit with cash back', 'deposit', 98, {}],
    ['a Deposit with none', 'deposit', 99, NO_BACK],
    ['a Journal Entry', 'journalentry', 100, {}],
    ['a card Purchase', 'card', 100, {}],
    ['a Credit Purchase', 'credit', 100, {}],
  ])('%s: the most lines that fit go, one more is narrowed', async (_name, kind, most, over) => {
    const answer: any = await hook(kind, grown(kind, most, over));
    expect(answer.ok).toBe(true);
    expect(answer.fields.Line).toHaveLength(100);
    expect(await hook(kind, grown(kind, most + 1, over))).toEqual(NARROWED);
  });
  it('only the lines the reversal has count: 100 journal lines and a description-only one go', async () => {
    const { Line } = grown('journalentry', 100) as { Line: Rec[] };
    expect(await hook('journalentry', { Line: [...Line, { Id: '200', DetailType: 'DescriptionOnly', Description: 'a note' }] })).toMatchObject({ ok: true });
  });
});

describe("436's orders and arms that no case held", () => {
  it('a Purchase line whose account detail has no account is outside the row (FA2, X12)', async () => {
    for (const kind of ['card', 'cash'] as Kind[]) expect(await hook(kind, lastLine(kind, {}, { AccountRef: undefined }))).toEqual(NARROWED);
  });
  it('a check Purchase whose lines sum below zero: the paying line takes the other side (FA3, X31)', async () => {
    const [first] = linesOf('cash');
    const answer: any = await hook('cash', { Line: [{ ...first, Amount: -50 }, { ...first, Amount: 20 }] });
    expect(answer.fields.Line.map((line: any) => [line.JournalEntryLineDetail.PostingType, line.JournalEntryLineDetail.AccountRef.value, line.Amount])).toEqual([['Debit', '77', 50], ['Credit', '77', 20], ['Credit', '35', 30]]);
  });
  it('a foreign-currency Deposit with no cash back is outside the row (FA4, X59)', async () => {
    expect(await hook('deposit', { CashBack: undefined, CurrencyRef: { value: 'EUR' }, ExchangeRate: 1.1 }, MULTI)).toEqual(NARROWED);
  });
  it.each([['Bill', 'bill'], ['VendorCredit', 'vendorcredit'], ['BillPayment', 'billpayment']])('a %s with no date answers its own steps, the type judged before the shape (FA5, X43)', async (entity, kase) => {
    expect(await ask(entity, { Id: '6202', TotalAmt: 20 })).toEqual(no(kase));
  });
  it('a fraction of a cent is judged before the row: a customer line, an account gone, a line with no amount (FB2, B46)', async () => {
    const [first, second] = linesOf('cash');
    const cents = { ...first, Amount: 42.005 };
    const customer = { ...second, AccountBasedExpenseLineDetail: { AccountRef: { value: '84' }, CustomerRef: { value: '5201' } } };
    const gone = { ...second, AccountBasedExpenseLineDetail: { AccountRef: { value: '99' } } };
    expect(await hook('cash', { Line: [first, customer], TotalAmt: 62 })).toEqual(no('customer-line'));
    expect(await hook('cash', { Line: [cents, customer], TotalAmt: 62.005 })).toEqual(NARROWED);
    expect(await hook('cash', { Line: [first, gone], TotalAmt: 62 })).toMatchObject({ reason: 'write:not-found' });
    expect(await hook('cash', { Line: [cents, gone], TotalAmt: 62.005 })).toEqual(NARROWED);
  });
  it('a part it cannot read is judged there too: before a customer line, an account gone and a malformed line', async () => {
    const [first, second] = linesOf('cash');
    const classed = { ...first, AccountBasedExpenseLineDetail: { AccountRef: { value: '77' }, ClassRef: { name: 'x' } } };
    const customer = { ...second, AccountBasedExpenseLineDetail: { AccountRef: { value: '84' }, CustomerRef: { value: '5201' } } };
    const gone = { ...second, AccountBasedExpenseLineDetail: { AccountRef: { value: '99' } } };
    expect(await hook('cash', { Line: [classed, customer], TotalAmt: 62 })).toEqual(NARROWED);
    expect(await hook('cash', { Line: [classed, gone], TotalAmt: 62 })).toEqual(NARROWED);
    expect(await hook('deposit', { DepositToAccountRef: undefined, DepartmentRef: { name: 'x' } })).toEqual(NARROWED);
  });
  it('a linked record with a part it cannot read answers linked', async () => {
    expect(await hook('card', { Credit: 'true', LinkedTxn: [{ TxnId: '1', TxnType: 'ReimburseCharge' }] })).toEqual(no('linked'));
  });
  it.each<[string, Kind, Rec]>([
    ['a Transfer', 'transfer', {}],
    ['a check Purchase', 'cash', {}],
    ['a Cash Purchase', 'cash', { PaymentType: 'Cash' }],
    ['a Journal Entry', 'journalentry', {}],
    ['a Credit Purchase', 'credit', {}],
  ])('%s with a LinkedTxn answers linked (FB3, B53, B54)', async (_name, kind, over) => {
    expect(await hook(kind, { ...over, LinkedTxn: [{ TxnId: '1', TxnType: 'Payment' }] })).toEqual(no('linked'));
  });
  it.each(['cash', 'deposit'] as Kind[])('a %s with no currency, in a company of one, goes (FB4, B57)', async (kind) => {
    expect(await hook(kind, { CurrencyRef: undefined })).toMatchObject({ ok: true, entity: 'JournalEntry' });
  });
  it('a journal line of another kind that holds a journal detail is outside the row (FB8, B55)', async () => {
    expect(await hook('journalentry', lastLine('journalentry', { DetailType: 'TaxLineDetail' }))).toEqual(NARROWED);
  });
  it('a Purchase line with an item detail beside its account detail is outside the row (FB8, B56)', async () => {
    for (const kind of ['card', 'cash'] as Kind[]) expect(await hook(kind, lastLine(kind, { ItemBasedExpenseLineDetail: { ItemRef: { value: '5501' } } }))).toEqual(NARROWED);
  });
  it('a deposit line whose Entity is null is outside the row (FB8, B58)', async () => {
    expect(await hook('deposit', lastLine('deposit', {}, { Entity: null }))).toEqual(NARROWED);
  });
});

describe('through the started server', () => {
  const rig = writeRig();
  const STEPS = textOf(undoFixture('no-reversal-narrowed'));
  const check = (count: number): Rec => ({ Line: Array.from({ length: count }, (_x, n) => ({ Id: String(n), DetailType: 'AccountBasedExpenseLineDetail', Amount: 1, AccountBasedExpenseLineDetail: { AccountRef: { value: '77' } } })) });
  it.each<[string, Kind, Rec]>([
    ['a card line whose class has no id', 'card', lastLine('card', {}, { ClassRef: { name: 'x' } })],
    ['a check of 100 lines', 'cash', check(100)],
  ])('%s: the by-hand steps, and nothing asked to be sent', async (_name, kind, over) => {
    const u = reversing(rig, kind, over);
    expect(textOf(await u.undo())).toBe(STEPS);
    expect(rig.posts()).toEqual([]);
    expect(u.g.intents()).toEqual([]);
  });
  it('a check of 99 lines is reversed by an entry of 100', async () => {
    const u = reversing(rig, 'cash', check(99));
    expect(resultOf(await u.undo())).toBe('sent');
    expect(sorted(postings('JournalEntry', u.body()))).toEqual(sorted(flip(postings('Purchase', u.record))));
  });
  it('every original the fakes store still goes', async () => {
    for (const kind of KINDS) expect(await hook(kind, {})).toMatchObject({ ok: true });
  });
});
