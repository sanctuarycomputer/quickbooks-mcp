// Sanctuary Computer (quickbooks-mcp-434): every Item write sent as an update keeps past transactions on their accounts (contract 1.4
// §24, design-change 6; docs/contracts/quickbooks.md in Stacksbot), through the started server.
import { describe, expect, it, jest } from '@jest/globals';
import { writeRig } from '../../write-rig.js';
import { listWorld, resultOf } from './rig.js';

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
