// Sanctuary Computer (quickbooks-mcp-435): a reference's name, which is QuickBooks' to say, contract 1.4 §24 and §28 (docs/contracts/quickbooks.md in
// Stacksbot), through the started server.
import { describe, expect, it, jest } from '@jest/globals';
import { writeRig } from '../../../write-rig.js';
import { moneyWorld, resultOf } from './rig.js';

jest.setTimeout(30000);
const rig = writeRig();

const WRONG = 'Wrong Name';

describe("a name the caller gives a reference (C2.7)", () => {
  it.each<[string, string, Record<string, unknown>, Record<string, unknown>]>([
    ['transfer-create', 'FromAccountRef', { FromAccountRef: { value: '35', name: WRONG } }, { value: '35' }],
    ['bill-update', 'VendorRef', { VendorRef: { value: '5102', name: WRONG } }, { value: '5102' }],
  ])("%s: %s is sent and receipted without it, and QuickBooks' own name is no difference", async (name, field, record, sent) => {
    const { g, call, bodies } = moneyWorld(rig, name, record);
    g.stores({ [field]: { ...sent, name: 'What QuickBooks calls it' } });
    expect(resultOf(await call())).toBe('sent');
    expect(bodies().map((body) => body[field])).toStrictEqual([sent]);
    expect((g.intents()[0] as any).after[field]).toStrictEqual(sent);
    expect(JSON.stringify([rig.posts().map(({ body }) => body), g.intents()])).not.toContain(WRONG);
  });
});
