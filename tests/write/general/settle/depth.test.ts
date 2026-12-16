// Sanctuary Computer (quickbooks-mcp-444): a ledger line nested past the receipt command's 100 levels is a malformed ledger, and fails closed
// (spec A3.4, from 445's final FC2): it is judged with a stack, so no depth can overflow the walk.
import { describe, expect, it, jest } from '@jest/globals';
import { isSound, tooDeep } from '../../../../src/write/general/settle/depth.js';
import { generalCall, generalWorld, intentOk, STAMP_NOW, writeRig } from '../../write-rig.js';
import { generalVector } from '../receipt-rig.js';

jest.setTimeout(30000);
const rig = writeRig();

/** A value `depth` objects and arrays deep, the outermost the first, as the command's `shallow` counts. */
function nested(depth: number, kind: 'array' | 'object' | 'mixed' | 'mixed-other' = 'array'): unknown {
  let value: unknown = 1;
  for (let i = 0; i < depth; i++) value = kind === 'array' || (kind === 'mixed' && i % 2 === 0) || (kind === 'mixed-other' && i % 2 === 1) ? [value] : { a: value };
  return value;
}

describe('tooDeep', () => {
  it.each(['array', 'object', 'mixed', 'mixed-other'] as const)('%s: 100 levels are taken, 101 are not', (kind) => {
    expect(tooDeep(nested(100, kind))).toBe(false);
    expect(tooDeep(nested(101, kind))).toBe(true);
  });
  it('a value that is no object is level 0', () => {
    for (const value of [null, 1, 'x', true, undefined]) expect(tooDeep(value)).toBe(false);
  });
  it('a wide value is not deep', () => {
    expect(tooDeep({ a: Array.from({ length: 10_000 }, () => ({ b: [1] })) })).toBe(false);
  });
  it('100,000 levels are judged without overflowing', () => {
    expect(tooDeep(nested(100_000))).toBe(true);
  });
  it('a deep branch beside shallow ones is found', () => {
    expect(tooDeep({ a: 1, b: [2], c: { d: nested(99) } })).toBe(true);
    expect(tooDeep({ a: 1, b: [2], c: { d: nested(98) } })).toBe(false);
  });
  it('a deep branch first or in the middle is found (T2-3)', () => {
    expect(tooDeep({ c: { d: nested(99) }, a: 1, b: [2] })).toBe(true);
    expect(tooDeep([1, nested(100), 2])).toBe(true);
    expect(tooDeep([1, nested(99), 2])).toBe(false);
  });
});

describe('isSound', () => {
  const [{ intent }] = generalVector('pending-ok.json').answer.intents;
  const attempt = (over: Record<string, unknown>) => ({ intent: { ...intent, ...over }, result: null, id_after: null, sync_token_after: null, settled_by: null }) as any;
  it.each(['before', 'after'])('%s: the object itself is the first level', (side) => {
    expect(isSound(attempt({ [side]: { EntityRef: nested(99) } }))).toBe(true);
    expect(isSound(attempt({ [side]: { EntityRef: nested(100) } }))).toBe(false);
  });
});

describe('a pending line nested too deep (A3.4)', () => {
  const [old] = generalVector('pending-ok.json').answer.intents;
  const next = generalCall('class-create').params;
  /** The vector's line, made 20 minutes old so a settle would read it (T2-1), with its own `n`. */
  const line = (n: number, depth: number) => ({
    ...old,
    intent: { ...old.intent, n, key: old.intent.key.replace(/:[0-9]+$/, `:${n}`), at: new Date(STAMP_NOW - 20 * 60_000).toISOString(), before: depth === 0 ? old.intent.before : { EntityRef: nested(depth) } },
  });
  const listing = (...lines: unknown[]) => ({ answer: { ok: true, intents: lines } });
  const FAILED = "reason: write:receipt-failed\n\nThe receipt command couldn't list pending writes; nothing was sent.";

  it.each<[string, unknown[]]>([
    ['one line 101 deep', [line(1, 100)]],
    ['a sound line, then a deep one (T2-2)', [line(1, 0), line(2, 100)]],
    ['a deep line, then a sound one (T2-2)', [line(1, 100), line(2, 0)]],
    ['an old sound line beside a fresh deep one (T2B-1)', [line(1, 0), { ...line(2, 100), intent: { ...line(2, 100).intent, at: old.intent.at } }]],
    ['an old sound line beside an old deep create (T2B-1)', [line(1, 0), { ...line(2, 0), intent: { ...line(2, 0).intent, op: 'create', id: null, sync_token: null, key: old.intent.key.replace(/:6101:5:1$/, ':new:0:2'), before: {}, after: { EntityRef: nested(100) } } }]],
  ])('%s: write:receipt-failed, nothing read and nothing else asked', async (_name, lines) => {
    const g = generalWorld(rig, { pending: [listing(...lines)], intent: [intentOk(next)] });
    g.stores();
    const result = await g.call(next);
    expect(result.content[0].text).toBe(FAILED);
    expect([g.gets(), g.cmds(), rig.posts()]).toEqual([[], ['pending'], []]);
  });

  it('100 levels, an old line: it is read and its outcome asked', async () => {
    const g = generalWorld(rig, { pending: [listing(line(1, 99))], intent: [intentOk(next)] });
    g.stores();
    await g.call(next);
    expect(g.gets()).toContain(`${old.intent.entity.toLowerCase()}/${old.intent.id}`);
    expect(g.cmds().slice(0, 2)).toEqual(['pending', 'outcome']);
  });

  it('100 levels, a fresh line: the call goes on and sends its own write', async () => {
    const fresh = { ...old, intent: { ...old.intent, before: { EntityRef: nested(99) } } };
    const g = generalWorld(rig, { pending: [listing(fresh)], intent: [intentOk(next)] });
    g.stores();
    await g.call(next);
    expect(g.cmds()).toEqual(['pending', 'intent', 'outcome']);
    expect(rig.posts()).toHaveLength(1);
  });
});
