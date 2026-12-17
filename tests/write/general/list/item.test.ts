// Sanctuary Computer (quickbooks-mcp-434): every Item write sent as an update keeps past transactions on their accounts (contract 1.4
// §24, design-change 6; docs/contracts/quickbooks.md in Stacksbot), through the started server.
import { describe, expect, it, jest } from '@jest/globals';
import { writeRig } from '../../write-rig.js';
import { attemptOf } from '../settle/undo-rig.js';
import { listUndo, listWorld, resultOf, textOf } from './rig.js';

jest.setTimeout(30000);
const rig = writeRig();
const INCLUDE = { include: 'donotupdateaccountontxns' };

describe('the Item query through qbo_write (C2.3)', () => {
  it('an Item update POSTs with include=donotupdateaccountontxns', async () => {
    const { call, queries } = listWorld(rig, 'item-update');
    expect(resultOf(await call())).toBe('sent');
    expect(queries()).toStrictEqual([{ operation: 'update', ...INCLUDE }]);
  });
  it('a Vendor update POSTs without it', async () => {
    const { call, queries } = listWorld(rig, 'vendor-update');
    expect(resultOf(await call())).toBe('sent');
    expect(queries()).toStrictEqual([{ operation: 'update' }]);
  });
  it('an Item create POSTs without it', async () => {
    const { call, queries } = listWorld(rig, 'item-create');
    expect(resultOf(await call())).toBe('sent');
    expect(queries()).toStrictEqual([{}]);
  });
});

/** Each undo POST's query, without its `minorversion` and `requestid`. */
const queries = (): Record<string, string>[] =>
  rig.posts().map(({ path }) => Object.fromEntries([...new URL(path!, 'https://q').searchParams].filter(([key]) => key !== 'minorversion' && key !== 'requestid')));
describe('the Item query through qbo_undo_write (C2.4)', () => {
  it("an Item create's undo, its inactivate, POSTs with it", async () => {
    const attempt = attemptOf({ entity: 'Item', op: 'create', after: { Name: 'Fixture Service Two' }, id_after: '5502', sync_token_after: '0' });
    const stored = { Id: '5502', SyncToken: '0', Name: 'Fixture Service Two', Type: 'Service', IncomeAccountRef: { value: '40' }, Active: true, MetaData: { CreateTime: '2026-12-01T09:00:00-08:00' } };
    const u = listUndo(rig, attempt, 'quickbooks-write:garden3d:g:item:5502:0:1', stored);
    expect(JSON.parse(textOf(await u.undo())).result).toBe('sent');
    expect(queries()).toStrictEqual([{ operation: 'update', ...INCLUDE }]);
  });
  it("an Item update's undo, its restore, POSTs with it", async () => {
    const attempt = attemptOf({ entity: 'Item', op: 'update', id: '5501', token: '3', before: { Description: 'Old' }, after: { Description: 'A fixture service' }, sync_token_after: '4' });
    const stored = { Id: '5501', SyncToken: '4', Name: 'Fixture Service', Type: 'Service', IncomeAccountRef: { value: '40', name: 'Income' }, Active: true, Description: 'A fixture service' };
    const u = listUndo(rig, attempt, 'quickbooks-write:garden3d:g:item:5501:4:1', stored);
    expect(JSON.parse(textOf(await u.undo())).result).toBe('sent');
    expect(queries()).toStrictEqual([{ operation: 'update', ...INCLUDE }]);
    expect(JSON.parse(rig.posts()[0].body).Description).toBe('Old');
  });
});
