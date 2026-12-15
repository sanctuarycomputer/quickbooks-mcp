// Sanctuary Computer (quickbooks-mcp-444): a ledger line nested past the receipt command's 100 levels is a malformed ledger, and fails closed
// (spec A3.4, from 445's final FC2): it is judged with a stack, so no depth can overflow the walk.
import { describe, expect, it, jest } from '@jest/globals';
import { isSound, tooDeep } from '../../../../src/write/general/settle/depth.js';
import { generalCall, generalWorld, intentOk, writeRig } from '../../write-rig.js';
import { generalVector } from '../receipt-rig.js';

jest.setTimeout(30000);
const rig = writeRig();

/** A value `depth` objects and arrays deep, the outermost the first, as the command's `shallow` counts. */
function nested(depth: number, kind: 'array' | 'object' | 'mixed' = 'array'): unknown {
  let value: unknown = 1;
  for (let i = 0; i < depth; i++) value = kind === 'array' || (kind === 'mixed' && i % 2 === 0) ? [value] : { a: value };
  return value;
}

describe('tooDeep', () => {
  it.each(['array', 'object', 'mixed'] as const)('%s: 100 levels are taken, 101 are not', (kind) => {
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
  const listing = (depth: number) => ({ answer: { ok: true, intents: [{ ...old, intent: { ...old.intent, before: { EntityRef: nested(depth) } } }] } });

  it('101 levels: write:receipt-failed, nothing read and nothing else asked', async () => {
    const g = generalWorld(rig, { pending: [listing(100)], intent: [intentOk(next)] });
    g.stores();
    const result = await g.call(next);
    expect(result.content[0].text).toBe("reason: write:receipt-failed\n\nThe receipt command couldn't list pending writes; nothing was sent.");
    expect([g.gets(), g.cmds(), rig.posts()]).toEqual([[], ['pending'], []]);
  });

  it('100 levels: the call goes on and sends its own write', async () => {
    const g = generalWorld(rig, { pending: [listing(99)], intent: [intentOk(next)] });
    g.stores();
    await g.call(next);
    expect(g.cmds()).toContain('intent');
    expect(rig.posts()).toHaveLength(1);
  });
});
