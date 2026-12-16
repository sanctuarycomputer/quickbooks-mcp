// Sanctuary Computer (quickbooks-mcp-444): a qbo_write call whose step 3 settle throws after it turned writes off still says so
// (ruling d-20261216-005322263-supervisor); one that touched no switch answers as it did before.
import { describe, expect, it, jest } from '@jest/globals';
import { existsSync } from 'fs';
import { basename } from 'path';
import type { Rec } from '../../../../src/write/general/rules/index.js';
import { createKit } from '../../../../src/write/kit.js';
import { generalCall, STAMP_NOW, writeRig } from '../../write-rig.js';
import { OK } from './settle-rig.js';
import { attemptOf, textOf, undoWorld } from './undo-rig.js';

jest.setTimeout(30000);
const rig = writeRig();
const OFF = 'Writes are switched off.';
const STUCK = "The switch file couldn't be deleted; delete it by hand.";

const { fs } = createKit();
const stuck = {
  stat: fs.stat,
  unlink: (async (path: string) => {
    if (basename(path) === 'write-enabled') throw Object.assign(new Error('no'), { code: 'EPERM' });
    return fs.unlink(path);
  }) as typeof fs.unlink,
};
/** Purchase 6101's payee fill, unanswered: what QuickBooks holds has something else asked of it, so it settles sent-diff. */
const lost = attemptOf({ result: 'unknown', minutes: 20, after: { EntityRef: { value: '5101', type: 'Vendor' }, PrivateNote: 'asked' } });
const next = attemptOf({ n: 2, result: 'unknown', minutes: 20, after: lost.intent.after as Rec });

/** A qbo_write call whose clock throws when `when` says, the first settle sent-diff. */
async function calling(files: typeof fs, when: (g: ReturnType<typeof undoWorld>) => boolean) {
  const g = undoWorld(rig, { pending: [{ answer: { ok: true, intents: [lost, next] } }], outcome: [OK, OK] });
  g.edit('Purchase', { SyncToken: '6', EntityRef: { value: '5101', type: 'Vendor' }, PrivateNote: 'other' });
  await g.start({
    fs: files,
    wall: () => {
      if (when(g)) throw new Error('the clock broke');
      return STAMP_NOW;
    },
  });
  return { g, text: textOf(await g.call(generalCall('purchase-update').params)) };
}

describe('a step 3 settle that throws (ruling d-20261216-005322263-supervisor)', () => {
  it.each([
    ['both files deleted', fs, OFF],
    ['a file stuck', stuck, STUCK],
  ])('after it turned writes off, %s: fork-error with that sentence, nothing sent', async (_name, files, said) => {
    const { g, text } = await calling(files, (w) => !existsSync(w.generalPath));
    expect(text).toMatch(/^reason: fork-error\n/);
    expect(text.endsWith(` ${said}`)).toBe(true);
    expect(g.outcomes()).toMatchObject([{ key: lost.intent.key, result: 'sent-diff' }]);
    expect(rig.posts()).toEqual([]);
  });

  it('a file the first settle left and the second deleted, then a throw: the deleted sentence', async () => {
    let refusals = 1;
    const once = (async (path: string) => {
      if (basename(path) === 'write-enabled' && refusals-- > 0) throw Object.assign(new Error('no'), { code: 'EPERM' });
      return fs.unlink(path);
    }) as typeof fs.unlink;
    const third = attemptOf({ n: 3, result: 'unknown', minutes: 20, after: lost.intent.after as Rec });
    const g = undoWorld(rig, { pending: [{ answer: { ok: true, intents: [lost, next, third] } }], outcome: [OK, OK, OK] });
    g.edit('Purchase', { SyncToken: '6', EntityRef: { value: '5101', type: 'Vendor' }, PrivateNote: 'other' });
    // The clock throws at the third attempt's age check, once two settles have touched the switches.
    await g.start({
      fs: { stat: fs.stat, unlink: once },
      wall: () => {
        if (g.outcomes().length === 2) throw new Error('the clock broke');
        return STAMP_NOW;
      },
    });
    const text = textOf(await g.call(generalCall('purchase-update').params));
    expect(g.outcomes()).toMatchObject([
      { key: lost.intent.key, result: 'sent-diff' },
      { key: next.intent.key, result: 'sent-diff' },
    ]);
    expect([existsSync(g.switchPath), existsSync(g.generalPath)]).toEqual([false, false]);
    expect(text).toMatch(/^reason: fork-error\n/);
    expect(text.endsWith(` ${OFF}`)).toBe(true);
    expect(rig.posts()).toEqual([]);
  });

  it.each([
    ['not-found', 'class-update', (g: ReturnType<typeof undoWorld>) => void delete g.books['class/5401'], 'write:not-found'],
    ['a rule’s refusal', 'bill-update', (g: ReturnType<typeof undoWorld>) => g.edit('Bill', { TxnDate: '2026-10-31' }), 'write:closed'],
    ['fork-error', 'class-update', (g: ReturnType<typeof undoWorld>) => g.edit('Class', { SyncToken: 'x' }), 'fork-error'],
  ])('one that returned after deleting both files, then a write that stops early, %s: that answer says so (d-20261216-022911339-supervisor)', async (_name, call, set, reason) => {
    const g = undoWorld(rig, { pending: [{ answer: { ok: true, intents: [lost] } }], outcome: [OK] });
    g.edit('Purchase', { SyncToken: '6', EntityRef: { value: '5101', type: 'Vendor' }, PrivateNote: 'other' });
    set(g);
    const text = textOf(await g.call(generalCall(call).params));
    expect(g.outcomes()).toMatchObject([{ key: lost.intent.key, result: 'sent-diff' }]);
    expect([existsSync(g.switchPath), existsSync(g.generalPath)]).toEqual([false, false]);
    expect(text.startsWith(`reason: ${reason}\n`)).toBe(true);
    expect(text.endsWith(` ${OFF}`)).toBe(true);
    expect(rig.posts()).toEqual([]);
  });

  it('one that returned with a file stuck, then a write that stops early: the by-hand sentence, as before', async () => {
    const g = undoWorld(rig, { pending: [{ answer: { ok: true, intents: [lost] } }], outcome: [OK] });
    g.edit('Purchase', { SyncToken: '6', EntityRef: { value: '5101', type: 'Vendor' }, PrivateNote: 'other' });
    delete g.books['class/5401'];
    await g.start({ fs: stuck });
    const text = textOf(await g.call(generalCall('class-update').params));
    expect(g.outcomes()).toMatchObject([{ key: lost.intent.key, result: 'sent-diff' }]);
    expect(text.startsWith('reason: write:not-found\n')).toBe(true);
    expect(text.endsWith(` ${STUCK}`)).toBe(true);
    expect(rig.posts()).toEqual([]);
  });

  it('before it touched a switch: fork-error, as before, and no sentence', async () => {
    let reads = 0;
    // The sweep reads the clock first; the loop's age check second.
    const { g, text } = await calling(fs, () => ++reads === 2);
    expect(text).toMatch(/^reason: fork-error\n/);
    expect([text.includes(OFF), text.includes(STUCK)]).toEqual([false, false]);
    expect(g.outcomes()).toEqual([]);
    expect([existsSync(g.switchPath), existsSync(g.generalPath)]).toEqual([true, true]);
    expect(rig.posts()).toEqual([]);
  });
});
