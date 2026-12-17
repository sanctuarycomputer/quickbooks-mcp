// Sanctuary Computer (quickbooks-mcp-434): an Account created under a parent is a sub-account (contract 1.4 §24, design-change 2;
// docs/contracts/quickbooks.md in Stacksbot), through the started server.
import { describe, expect, it, jest } from '@jest/globals';
import { writeRig } from '../../write-rig.js';
import { listWorld, resultOf } from './rig.js';

jest.setTimeout(30000);
const rig = writeRig();

describe('SubAccount (C2.5)', () => {
  it('an Account create with ParentRef sends SubAccount true', async () => {
    const { call, bodies } = listWorld(rig, 'account-create', { ParentRef: { value: '5301' } });
    expect(resultOf(await call())).toBe('sent');
    expect(bodies()).toStrictEqual([{ Name: 'Fixture Clearing', AccountType: 'Other Current Asset', ParentRef: { value: '5301' }, SubAccount: true }]);
  });
  it('one without ParentRef sends none', async () => {
    const { call, bodies } = listWorld(rig, 'account-create');
    expect(resultOf(await call())).toBe('sent');
    expect(bodies()[0]).not.toHaveProperty('SubAccount');
  });
  it('an update giving ParentRef sends none added (spec D2)', async () => {
    const { g, params, bodies } = listWorld(rig, 'account-update');
    expect(resultOf(await g.call({ ...params, record: { entity: 'Account', ParentRef: { value: '35' } } }))).toBe('sent');
    const stored = Object.values(g.books['account/5301'] as Record<string, unknown>)[0] as Record<string, unknown>;
    expect(bodies()).toStrictEqual([{ ...stored, ParentRef: { value: '35' }, sparse: false }]);
    expect(stored).not.toHaveProperty('SubAccount');
  });
});
