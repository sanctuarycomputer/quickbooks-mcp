// Sanctuary Computer (quickbooks-mcp-436): the money family's `UNDO_CREATE` is its reversal, reaches `qbo_undo_write` through the registry
// (443's D1), and a server started with the families as they ship sends a Journal Entry's reversal.
import { expect, it, jest } from '@jest/globals';
import { UNDO_CREATE } from '../../../../../src/write/general/money/index.js';
import { reverseCreate } from '../../../../../src/write/general/money/reverse/index.js';
import { REAL_FAMILIES } from '../../../../../src/write/general/registry.js';
import { writeRig } from '../../../write-rig.js';
import { attemptOf, undoFixture } from '../../settle/undo-rig.js';
import { undoTool } from '../../undo/tool-rig.js';
import { DATE, ORIGINALS } from './rig.js';

jest.setTimeout(30000);
const rig = writeRig();

it('the money family exports its reversal, and the registry hands it on', () => {
  expect(UNDO_CREATE).toBe(reverseCreate);
  expect(REAL_FAMILIES.money.undoCreate).toBe(UNDO_CREATE);
});

it('through the server as it ships: a Journal Entry undo sends its reversal', async () => {
  const { id, n, next, made, stored } = ORIGINALS.journalentry;
  const attempt = attemptOf({ entity: 'JournalEntry', op: 'create', n, after: { TxnDate: DATE }, id_after: id, sync_token_after: '0' });
  const u = undoTool(rig, attempt, next, {}, REAL_FAMILIES);
  u.g.books[`journalentry/${id}`] = { JournalEntry: stored };
  u.g.stores({ Id: made });
  expect(await u.undo()).toEqual(undoFixture('reverse-journalentry-sent'));
  expect(rig.posts().map((post) => post.path?.split('?')[0].split('/').pop())).toEqual(['journalentry']);
});

it('a create settled by a read is reversed the same, once its Id is confirmed (contract 1.4 §27 General undo kinds)', async () => {
  const { id, n, next, made, stored } = ORIGINALS.journalentry;
  const attempt = attemptOf({ entity: 'JournalEntry', op: 'create', n, after: { TxnDate: DATE }, id_after: id, sync_token_after: '0', settled_by: 'read' });
  const u = undoTool(rig, attempt, next, {}, REAL_FAMILIES);
  u.g.books[`journalentry/${id}`] = { JournalEntry: stored };
  u.g.stores({ Id: made });
  expect(await u.undo({ confirm_id: id })).toEqual(undoFixture('reverse-journalentry-sent'));
  expect(rig.posts().map((post) => post.path?.split('?')[0].split('/').pop())).toEqual(['journalentry']);
});
