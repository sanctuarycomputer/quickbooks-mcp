// Sanctuary Computer (quickbooks-mcp-434): the list family's undo of a create alone, contract 1.4 §27 General undo kinds (docs/contracts/
// quickbooks.md in Stacksbot): what it answers from the record as QuickBooks holds it now. The rules are the path's, after it.
import { describe, expect, it } from '@jest/globals';
import type { GeneralAttempt } from '../../../../src/write/general-receipt.js';
import type { Prefs, Rec } from '../../../../src/write/general/family.js';
import { undoCreate } from '../../../../src/write/general/list/tools/undo.js';
import { attemptOf } from '../settle/undo-rig.js';

const PREFS: Prefs = { multiCurrency: false, homeCurrency: 'USD', bookCloseDate: null };
/** The plan reads nothing: a read would reject, and the case with it. */
const readById = async (): Promise<never> => {
  throw new Error('the plan reads nothing');
};
const plan = (stored: Rec, told: Parameters<typeof attemptOf>[0] = {}) =>
  undoCreate({
    attempt: attemptOf({ entity: 'Vendor', op: 'create', after: { DisplayName: 'Fixture Vendor Two' }, sync_token_after: '0', ...told }) as unknown as GeneralAttempt,
    op: 'inactivate',
    stored,
    prefs: PREFS,
    readById,
  });
const VENDOR = { Id: '5102', SyncToken: '0', DisplayName: 'Fixture Vendor Two', Active: true, Balance: 0 };

describe('the undo of a list create', () => {
  it('a record as the create left it: Active false, and nothing else', async () => {
    expect(await plan(VENDOR)).toStrictEqual({ ok: true, fields: { Active: false } });
  });
  it.each<[string, Rec, Parameters<typeof attemptOf>[0]]>([
    ['already inactive', { ...VENDOR, Active: false }, {}],
    // D3: one made inactive by hand has moved too; write:noop says more, so it comes first (C3.4).
    ['already inactive and moved', { ...VENDOR, Active: false, SyncToken: '1' }, {}],
  ])('%s: write:noop', async (_name, stored, told) => {
    expect(await plan(stored, told)).toStrictEqual({ ok: false, reason: 'write:noop' });
  });
  it.each<[string, Rec, Parameters<typeof attemptOf>[0]]>([
    ['moved since the create', { ...VENDOR, SyncToken: '1' }, {}],
    ['no SyncToken told for the create', VENDOR, { sync_token_after: null }],
    ['no SyncToken stored', { Id: '5102', DisplayName: 'Fixture Vendor Two', Active: true }, {}],
    ['none told, and none stored either', { ...VENDOR, SyncToken: null }, { sync_token_after: null }],
  ])('%s: write:changed-since (C3.5)', async (_name, stored, told) => {
    expect(await plan(stored, told)).toStrictEqual({ ok: false, reason: 'write:changed-since' });
  });
});
