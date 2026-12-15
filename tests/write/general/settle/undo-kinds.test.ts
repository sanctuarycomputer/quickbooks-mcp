// Sanctuary Computer (quickbooks-mcp-444): an undo whose answer was lost settles by contract 1.4 §26's update table, by a read of its
// record and never by a query, then what it did decides the next (docs/contracts/quickbooks.md in Stacksbot; A3.2).
import { describe, expect, it, jest } from '@jest/globals';
import type { Rec } from '../../../../src/write/general/rules/index.js';
import { writeRig } from '../../write-rig.js';
import { OK, settling } from './settle-rig.js';
import { attemptOf, digestsOf, KINDS, reasonOf, undoing, VENDOR_5102 } from './undo-rig.js';

jest.setTimeout(30000);
const rig = writeRig();
const PAYEE = { value: '5101', type: 'Vendor' };
const PURCHASE: Rec = { Id: '6101', TxnDate: '2026-12-01', PaymentType: 'CreditCard', AccountRef: { value: '36' } };

describe('an unanswered undo, asked through runUndo, settled by a later call', () => {
  /** Undoes `kind` with its POST timing out, then settles what its intent asked for, 20 minutes on, with the record as `now` has it. */
  async function lostThenSettled(kind: 'restore' | 'inactivate', path: string, now: Rec) {
    const u = undoing(rig, kind, { outcome: [OK] });
    rig.fail = (call) => (call.method === 'POST' ? 'timeout' : undefined);
    expect(reasonOf(await u.run())).toBe('reason: write:unknown');
    expect(u.g.outcomes()).toMatchObject([{ key: u.key, result: 'unknown' }]);
    expect(rig.posts()).toHaveLength(1);
    const { cmd: _cmd, ...asked } = u.g.intents()[0];
    await rig.stop();
    rig.net.calls.length = 0;
    const { intent } = attemptOf({ minutes: 20 });
    const attempt = { intent: { ...intent, ...asked, key: u.key, at: intent.at }, result: 'unknown', id_after: null, sync_token_after: null, settled_by: null } as any;
    const s = await settling(rig, [attempt], { outcome: [OK] });
    s.w.books[path] = { [asked.entity]: now };
    const queries: string[] = [];
    s.w.onQuery = ((statement: string) => (queries.push(statement), { QueryResponse: {} })) as any;
    await s.run();
    expect([queries, rig.posts()]).toEqual([[], []]);
    return s.outcomes();
  }

  it.each<[string, string, Rec]>([
    ['landed: sent', 'sent', { ...PURCHASE, SyncToken: '7' }],
    ['never landed: failed', 'failed', { ...PURCHASE, SyncToken: '6', EntityRef: PAYEE }],
  ])('a restore %s', async (_name, result, now) => {
    expect(await lostThenSettled('restore', 'purchase/6101', now)).toMatchObject([{ key: KINDS.restore.key, result, settled_by: null, sync_token_after: now.SyncToken }]);
  });

  it.each<[string, string, Rec]>([
    ['landed: sent', 'sent', { ...VENDOR_5102, SyncToken: '1', Active: false, DisplayName: 'Fixture Vendor Two (deleted)' }],
    ['never landed: failed', 'failed', VENDOR_5102],
  ])('an inactivate %s', async (_name, result, now) => {
    expect(await lostThenSettled('inactivate', 'vendor/5102', now)).toMatchObject([{ key: KINDS.inactivate.key, result, settled_by: null, sync_token_after: now.SyncToken }]);
  });
});

it('a restore that set a record inactive and its name back is sent, though QuickBooks added its suffix', async () => {
  const after = { Active: false, DisplayName: 'Old Name' };
  const { intent } = attemptOf({ entity: 'Vendor', op: 'restore', id: '5102', token: '3', minutes: 20, before: { Active: true, DisplayName: 'New Name' }, after, undo_of: 'quickbooks-write:garden3d:g:vendor:5102:2:1' });
  expect(intent.digests).toEqual(digestsOf(after, ['Active', 'DisplayName']));
  const s = await settling(rig, [{ intent, result: null, id_after: null, sync_token_after: null, settled_by: null } as any], { outcome: [OK] });
  s.w.books['vendor/5102'] = { Vendor: { ...VENDOR_5102, SyncToken: '4', Active: false, DisplayName: 'Old Name (deleted)' } };
  await s.run();
  expect(s.outcomes()).toMatchObject([{ key: intent.key, result: 'sent', diff: null }]);
});
