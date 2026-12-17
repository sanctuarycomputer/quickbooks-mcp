// Sanctuary Computer (quickbooks-mcp-435): the currency of a money create, contract 1.4 §24 (docs/contracts/quickbooks.md in
// Stacksbot), through the started server.
import { describe, expect, it, jest } from '@jest/globals';
import { writeRig } from '../../../write-rig.js';
import { moneyWorld, multi, reasonOf, resultOf } from './rig.js';

jest.setTimeout(30000);
const rig = writeRig();

const SIX = ['purchase', 'bill', 'billpayment', 'journalentry', 'deposit', 'vendorcredit'];

/** The CurrencyRef of the one body sent, which QuickBooks stored as sent. */
async function currencyOf(name: string, { many = true, record = {} }: { many?: boolean; record?: Record<string, unknown> } = {}): Promise<unknown> {
  const { g, call, bodies } = moneyWorld(rig, name, record);
  if (many) g.books.preferences = multi();
  expect(resultOf(await call())).toBe('sent');
  expect(bodies()).toHaveLength(1);
  return bodies()[0].CurrencyRef;
}

describe('in a company with several currencies (C2.6)', () => {
  it.each(SIX)('a %s create that names none is in the home currency', async (entity) => {
    expect(await currencyOf(`${entity}-create`)).toStrictEqual({ value: 'USD' });
  });
  it('a create keeps the one it names', async () => {
    expect(await currencyOf('bill-create', { record: { CurrencyRef: { value: 'EUR' } } })).toStrictEqual({ value: 'EUR' });
  });
  it('a Transfer create has none, and an update adds none', async () => {
    expect(await currencyOf('transfer-create')).toBeUndefined();
    await rig.stop();
    rig.net.calls.length = 0;
    expect(await currencyOf('purchase-update')).toBeUndefined();
  });
  it('a create is fork-error when the home currency is not known, with no intent and nothing sent (C2.8)', async () => {
    const { g, call } = moneyWorld(rig, 'bill-create');
    g.books.preferences = multi({});
    expect(reasonOf(await call())).toBe('reason: fork-error');
    expect([g.cmds(), rig.posts()]).toEqual([['pending'], []]);
  });
  it('a create is fork-error when the home currency is empty, as when it is missing (quickbooks-mcp-520)', async () => {
    const { g, call } = moneyWorld(rig, 'bill-create');
    g.books.preferences = multi({ HomeCurrency: { value: '' } });
    expect(reasonOf(await call())).toBe('reason: fork-error');
    expect([g.cmds(), rig.posts()]).toEqual([['pending'], []]);
  });
});

it.each(SIX)('in a company with one currency, a %s create gets none (C2.6)', async (entity) => {
  expect(await currencyOf(`${entity}-create`, { many: false })).toBeUndefined();
});
