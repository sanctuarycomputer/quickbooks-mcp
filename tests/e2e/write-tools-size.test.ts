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
    const { client, transport } = await connectClient({ QBO_MODE: 'write', ...WRITE_KEYS });
    try {
      // The message as the server sent it, before the client's schema reads it: a key that schema doesn't know counts too.
      const sent: Array<{ result?: { tools?: unknown[]; nextCursor?: unknown } }> = [];
      const read = transport.onmessage;
      transport.onmessage = (message) => {
        sent.push(message as (typeof sent)[number]);
        read?.(message);
      };
      const result = await client.listTools();
      const [listed] = sent.filter((message) => Array.isArray(message.result?.tools));
      expect(listed.result?.nextCursor).toBeUndefined(); // one page, so this is every tool
      expect(result.tools.map((t) => t.name)).toContain('qbo_categorize_purchase');
      const tools = JSON.stringify(listed.result?.tools).length;
      const response = JSON.stringify(listed).length;
      console.log(`write tools/list: ${result.tools.length} tools, tools ${tools}, response ${response}, margin ${BOUND - response}`);
      expect(tools).toBeLessThanOrEqual(BOUND);
      expect(response).toBeLessThanOrEqual(BOUND);
    } finally {
      await client.close();
    }
  });
});
