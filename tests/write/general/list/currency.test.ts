// Sanctuary Computer (quickbooks-mcp-434): a list record's currency, which QuickBooks fixes at its create (contract 1.4 §22,
// design-change 9; docs/contracts/quickbooks.md in Stacksbot), through the started server.
import { describe, expect, it, jest } from '@jest/globals';
import { writeRig } from '../../write-rig.js';
import { listWorld, nothingSent, resultOf, textOf } from './rig.js';

jest.setTimeout(30000);
const rig = writeRig();
const EUR = { CurrencyRef: { value: 'EUR' } };

describe('CurrencyRef (C1.5)', () => {
  it.each(['vendor', 'customer', 'account'])('a %s create sends the one given', async (path) => {
    const { call, bodies } = listWorld(rig, `${path}-create`, EUR);
    expect(resultOf(await call())).toBe('sent');
    expect(bodies().map(({ CurrencyRef }) => CurrencyRef)).toStrictEqual([EUR.CurrencyRef]);
  });
  it.each(['vendor', 'customer', 'account'])("a %s update can't give one: the input error names it, nothing sent", async (path) => {
    const { g, call } = listWorld(rig, `${path}-update`, EUR);
    const result = await call();
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/Input validation error/i);
    expect(textOf(result)).toContain('CurrencyRef can\'t change on an update');
    expect(textOf(result)).toMatch(/record\.CurrencyRef|"record",\s*"CurrencyRef"/);
    nothingSent(rig, g);
  });
  it.each(['class', 'item'])('a %s has none to give: the input error, nothing sent', async (path) => {
    const { g, call } = listWorld(rig, `${path}-create`, EUR);
    const result = await call();
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/Input validation error/i);
    expect(textOf(result)).toContain('CurrencyRef');
    nothingSent(rig, g);
  });
});
