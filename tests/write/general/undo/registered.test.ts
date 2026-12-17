// Sanctuary Computer (quickbooks-mcp-443): a family's index file that exports `UNDO_CREATE` (434, 436) has it in the families a server starts
// with, with no edit here. Each file is stood in for by itself and that export.
import { expect, it, jest } from '@jest/globals';
import * as list from '../../../../src/write/general/list/index.js';
import * as money from '../../../../src/write/general/money/index.js';
import type { CreateUndo } from '../../../../src/write/general/undo/index.js';

const undoOf = (): CreateUndo => async () => ({ ok: false, reason: 'write:noop' });
const [ofList, ofMoney] = [undoOf(), undoOf()];
jest.unstable_mockModule('../../../../src/write/general/list/index.js', () => ({ ...list, UNDO_CREATE: ofList }));
jest.unstable_mockModule('../../../../src/write/general/money/index.js', () => ({ ...money, UNDO_CREATE: ofMoney }));
const { REAL_FAMILIES } = await import('../../../../src/write/general/registry.js');

it('the list family and the money family each have their own', () => {
  expect(REAL_FAMILIES.list).toEqual({ names: list.NAMES, entities: list.ENTITIES, undoCreate: ofList });
  expect(REAL_FAMILIES.money.undoCreate).toBe(ofMoney);
  expect(REAL_FAMILIES.list.undoCreate).toBe(ofList);
});
