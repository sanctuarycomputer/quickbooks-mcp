// Sanctuary Computer (quickbooks-mcp-432): the started write server's tools/list is within the 32,000 characters a session can carry (design
// §6.1, stacksbot-reads-and-writes-quickbooks-fo.md in Stacksbot). It measures whatever the server lists, so the general tools are held to it
// as they register.
import { describe, it, expect, beforeAll, jest } from '@jest/globals';
import { assertFreshBuild, connectClient } from './helpers';
import { WRITE_KEYS } from '../write/write-rig';

jest.setTimeout(30000);
beforeAll(() => assertFreshBuild());

const BOUND = 32000;

describe("the write server's tools/list", () => {
  it('is at most 32,000 characters, as the tools and as the whole response', async () => {
    const { client } = await connectClient({ QBO_MODE: 'write', ...WRITE_KEYS });
    try {
      const result = await client.listTools();
      expect(result.tools.map((t) => t.name)).toContain('qbo_categorize_purchase');
      const tools = JSON.stringify(result.tools).length;
      const response = JSON.stringify({ jsonrpc: '2.0', id: 1, result }).length;
      console.log(`write tools/list: ${result.tools.length} tools, tools ${tools}, response ${response}, margin ${BOUND - response}`);
      expect(tools).toBeLessThanOrEqual(BOUND);
      expect(response).toBeLessThanOrEqual(BOUND);
    } finally {
      await client.close();
    }
  });
});
