// Sanctuary Computer (quickbooks-mcp-444): a restore goes at the version just read, never its receipt's, and one QuickBooks finds stale
// changes nothing (contract 1.4 §27 General undo traces, docs/contracts/quickbooks.md in Stacksbot; A2.9).
import { expect, it, jest } from '@jest/globals';
import { writeRig } from '../../write-rig.js';
import { attemptOf, KINDS, taken, textOf, undoing } from './undo-rig.js';

jest.setTimeout(30000);
const rig = writeRig();
const { key } = KINDS.restore;

it('the record edited since: the body and the intent hold the version just read', async () => {
  const later = 'quickbooks-write:garden3d:g:purchase:6101:9:1';
  const { g, run } = undoing(rig, 'restore', { intent: [taken(later)] }, { attempt: attemptOf({ token: '5' }) });
  g.edit('Purchase', { SyncToken: '9', EntityRef: { value: '5101', type: 'Vendor' } });
  await run();
  expect(rig.posts().map((post) => JSON.parse(post.body).SyncToken)).toEqual(['9']);
  expect(g.intents()).toMatchObject([{ op: 'restore', id: '6101', sync_token: '9' }]);
});

it('QuickBooks’ 5010 is write:stale with the receipt, the outcome is stale, and it isn’t sent again', async () => {
  const { g, run, files } = undoing(rig, 'restore');
  g.set({ post: () => ({ status: 400, body: JSON.stringify({ Fault: { Error: [{ code: '5010', Message: 'Stale Object Error' }], type: 'ValidationFault' } }) }) });
  expect(textOf(await run())).toBe(`reason: write:stale\nreceipt: ${key}\n\nQuickBooks rejected the SyncToken; nothing was overwritten.`);
  expect(g.outcomes()).toMatchObject([{ key, result: 'stale', id_after: null, sync_token_after: null }]);
  expect(rig.posts()).toHaveLength(1);
  expect(files()).toEqual([true, true]);
});
