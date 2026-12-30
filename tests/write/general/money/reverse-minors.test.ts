// Sanctuary Computer (quickbooks-mcp-536): cases 537's finals found missing from the reversal's strict read (contract 1.4 §27 Reversals,
// *Amounts* and *Read strictly*): a card line below zero, the CashBack texts the pattern must refuse, and a mark or a rate no row sends.
import { describe, expect, it } from '@jest/globals';
import type { ById, Prefs } from '../../../../src/write/general/family.js';
import type { UndoGiven } from '../../../../src/write/general/path.js';
import type { Rec } from '../../../../src/write/general/rules/index.js';
import { reverseCreate } from '../../../../src/write/general/money/reverse/index.js';
import { attemptOf } from '../settle/undo-rig.js';
import { KINDS, ORIGINALS, totalled, type Kind } from './reverse/rig.js';

const HOME: Prefs = { multiCurrency: false, homeCurrency: 'USD', bookCloseDate: '2026-10-31' };
const TYPES: Record<string, string> = { '35': 'Bank', '36': 'Credit Card', '37': 'Bank', '40': 'Income', '77': 'Expense', '84': 'Expense' };
const readById = (async (_path: string, id: string) =>
  TYPES[id] === undefined ? { kind: 'missing' } : { kind: 'found', record: { Id: id, AccountType: TYPES[id], CurrencyRef: { value: 'USD' } } }) as ById;
const hook = (kind: Kind, over: Rec): ReturnType<typeof reverseCreate> => {
  const { entity, stored } = ORIGINALS[kind];
  const original = totalled(entity, stored, over);
  return reverseCreate({ attempt: attemptOf({ entity, op: 'create', after: {}, id_after: String(original.Id), sync_token_after: '0' }) as any, op: 'reverse', stored: original, prefs: HOME, readById } as UndoGiven);
};
const NARROWED = { ok: false, reason: 'write:no-reversal', detail: { case: 'narrowed' } };

describe('a card line below zero is sent as stored (537 final-1 FA1)', () => {
  it.each(['card', 'credit'] as Kind[])('a %s Purchase with a line below zero is reversed, each amount as stored', async (kind) => {
    const lines = ORIGINALS[kind].stored.Line as Rec[];
    const below = { ...lines[0], Id: '9', Amount: -5 };
    const answer: any = await hook(kind, { Line: [...lines, below], TotalAmt: (ORIGINALS[kind].stored.TotalAmt as number) - 5 });
    expect(answer.ok).toBe(true);
    expect(answer.fields.Line.map((line: Rec) => line.Amount)).toEqual([...lines.map((line) => line.Amount), -5]);
  });
});

describe("a CashBack's text is plain digits, nothing around them (537 final-1 FA2, final-1b FB1)", () => {
  // The total is as the text would post, so the text alone refuses.
  const back = (Amount: unknown, TotalAmt: number): Rec => ({ CashBack: { AccountRef: { value: '37' }, Amount }, TotalAmt });
  it.each<[string, string, number]>([
    ['a leading space', ' 10', 90],
    ['a trailing space', '10 ', 90],
    ['a minus zero', '-0', 100],
    ['an empty text', '', 100],
  ])("a CashBack's, %s, is narrowed", async (_shape, Amount, total) => {
    expect(await hook('deposit', back(Amount, total))).toEqual(NARROWED);
  });
});

describe('a mark or a rate no row reads is narrowed on every row (537 final-1b FB2)', () => {
  const PARTS: [string, Rec][] = [
    ['a Credit held as text', { Credit: 'true' }],
    ['an Adjustment held as text', { Adjustment: 'true' }],
    ['a rate held as text', { ExchangeRate: '1.1' }],
  ];
  it.each(KINDS.flatMap((kind) => PARTS.map(([part, over]): [string, Kind, Rec] => [part, kind, over])))('%s, on a %s', async (_part, kind, over) => {
    expect(await hook(kind, over)).toEqual(NARROWED);
  });

  // quickbooks-mcp-391 (536 final-1 FA1): not only a text is unread. A number is no mark; it is a rate, so the rate here is `true`.
  const OTHERS: [string, Rec][] = [
    ['a Credit held as a number', { Credit: 1 }],
    ['an Adjustment held as a number', { Adjustment: 1 }],
    ['a rate held as true', { ExchangeRate: true }],
  ];
  it.each((['transfer', 'deposit'] as Kind[]).flatMap((kind) => OTHERS.map(([part, over]): [string, Kind, Rec] => [part, kind, over])))('%s, on a %s', async (_part, kind, over) => {
    expect(await hook(kind, over)).toEqual(NARROWED);
  });
});
