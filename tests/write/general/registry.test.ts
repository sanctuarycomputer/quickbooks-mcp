// Sanctuary Computer (quickbooks-mcp-433): write mode's list with the general families on it, and `qbo_write` as the SDK registers it,
// contract 1.4 §22 (docs/contracts/quickbooks.md in Stacksbot).
// Changed by Sanctuary Computer (quickbooks-mcp-443): what the undo tools are made with.
import { describe, expect, it, jest } from '@jest/globals';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { readFileSync } from 'fs';
import ts from 'typescript';
import { z } from 'zod';
import { startWriteServer, WRITE_TOOLS, type WriteTool } from '../../../src/allowlist.js';
import { CONTRACT_ENTITIES, type GeneralFamilies } from '../../../src/write/general/family.js';
import { familyOf } from '../../../src/write/general/registry.js';
import { qboWriteTool } from '../../../src/write/general/tool.js';
import type { CreateUndo } from '../../../src/write/general/undo/index.js';
import { writeMode } from '../../../src/write/mode.js';
import { fakePath } from '../../helpers/server.js';
import { contractEntity, testFamilies, world, writeEnv, writeRig } from '../write-rig.js';

const rig = writeRig();
const json = (name: string) => JSON.parse(readFileSync(fakePath(`general/${name}.json`), 'utf8'));
const parse = (file: string): ts.SourceFile => ts.createSourceFile(file, readFileSync(new URL(`../../../src/${file}`, import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true);
/** With no family's entities, whatever the real ones hold: 434 and 435 add theirs without editing this file. */
const bare = () => writeMode({}, testFamilies());
const families = (): GeneralFamilies => testFamilies(contractEntity('Vendor'), contractEntity('Purchase'));
/** A strict tool of this name, for an undo family. */
const toolNamed = (name: string): WriteTool => ({ name, description: name, schema: z.strictObject({}), handler: async () => ({ content: [] }) });
const withUndo = (names: string[], tools: string[]): GeneralFamilies => ({ ...families(), undo: { names, tools: () => tools.map(toolNamed) } });

describe('the list (A5.1)', () => {
  it("is today's five while the families are empty, and no qbo_write is registered", async () => {
    const { mode, client } = await rig.start({ families: testFamilies() });
    expect(mode.listed).toEqual(WRITE_TOOLS);
    expect(WRITE_TOOLS).toEqual(['qbo_categorize_purchase', 'qbo_categorize_bill', 'qbo_undo_change', 'qbo_write_check', 'qbo_companies']);
    expect((await client.listTools()).tools.map(({ name }) => name)).toEqual(WRITE_TOOLS);
  });

  it('is the five, then qbo_write, then the undo tools', async () => {
    const { mode, client } = await rig.start({ families: withUndo(['qbo_undo_write'], ['qbo_undo_write']) });
    const names = [...WRITE_TOOLS, 'qbo_write', 'qbo_undo_write'];
    expect(mode.listed).toEqual(names);
    expect(mode.tools.map(({ name }) => name)).toEqual(names);
    expect((await client.listTools()).tools.map(({ name }) => name)).toEqual(names);
    for (const part of [mode.listed, mode.tools]) expect(Object.isFrozen(part)).toBe(true);
  });

  it('qbo_write needs an entity: undo tools alone bring none', () => {
    expect(writeMode({}, { ...testFamilies(), undo: { names: ['qbo_undo_write'], tools: () => [toolNamed('qbo_undo_write')] } }).listed).toEqual([...WRITE_TOOLS, 'qbo_undo_write']);
  });

  it("the undo tools are made with the server's undo, its entities and each family's own undo of a create", () => {
    const tools = jest.fn<GeneralFamilies['undo']['tools']>(() => []);
    const undoCreate: CreateUndo = async () => ({ ok: false, reason: 'write:noop' });
    const { list, money } = families();
    writeMode({}, { list: { ...list, undoCreate }, money, undo: { names: [], tools } });
    const [[{ run, entities, creates }]] = tools.mock.calls;
    expect(typeof run).toBe('function');
    expect([...entities.keys()]).toEqual(['Vendor', 'Purchase']);
    expect([creates.list, creates.money]).toEqual([undoCreate, undefined]);
  });
  it("a family's file registers its own by exporting UNDO_CREATE (434, 436)", () => {
    const undoCreate: CreateUndo = async () => ({ ok: false, reason: 'write:noop' });
    const { names, entities } = families().list;
    expect(familyOf({ NAMES: names, ENTITIES: entities })).toEqual({ names, entities });
    expect(familyOf({ NAMES: names, ENTITIES: entities, UNDO_CREATE: undoCreate })).toEqual({ names, entities, undoCreate });
  });

  it('allowlist.ts imports nothing under write/', () => {
    const from = parse('allowlist.ts').statements.filter(ts.isImportDeclaration).map((s) => (s.moduleSpecifier as ts.StringLiteral).text);
    expect(from.length).toBeGreaterThan(0);
    expect(from.filter((path) => path.includes('/write/'))).toEqual([]);
  });
});

describe('start (A5.5, A5.6)', () => {
  const vendor = contractEntity('Vendor');
  const list = (names: string[], entities: GeneralFamilies['list']['entities']): GeneralFamilies => ({ ...testFamilies(), list: { names, entities } });
  it.each<[string, GeneralFamilies, string]>([
    ['a name with no entity', list(['Vendor', 'Class'], [vendor]), 'allowlist: family list names Vendor,Class but holds Vendor'],
    ['two entities of one name', list(['Vendor', 'Vendor'], [vendor, vendor]), 'allowlist: duplicate entity Vendor'],
    ['an entity outside the twelve', list(['Invoice'], [{ ...vendor, entity: 'Invoice' }]), 'allowlist: unlisted entity Invoice'],
    ['an entity in the wrong family', list(['Purchase'], [contractEntity('Purchase')]), 'allowlist: Purchase in the list family'],
    ['an undo tool it names and does not hold', withUndo(['qbo_undo_write'], []), 'allowlist: family undo names qbo_undo_write but holds '],
    ['an undo tool called qbo_write, with no entity to write', { ...testFamilies(), undo: { names: ['qbo_write'], tools: () => [toolNamed('qbo_write')] } }, 'allowlist: qbo_write in the undo family'],
    ['an undo tool it holds and does not name', withUndo([], ['qbo_undo_write']), 'allowlist: family undo names  but holds qbo_undo_write'],
  ])('refuses %s', (_name, bad, message) => {
    expect(() => writeMode({}, bad)).toThrow(new Error(message));
  });

  const start = (tools: readonly WriteTool[], listed?: readonly string[]) => {
    const tool = jest.fn();
    const runtime = startWriteServer(writeEnv(), { tool } as unknown as McpServer, tools, {}, listed);
    rig.onStop(() => runtime.close());
    return tool.mock.calls.map(([name]) => name);
  };
  const general = (): WriteTool[] => [...bare().tools, qboWriteTool([contractEntity('Vendor')], async () => ({ content: [] }))];
  it('registers a tool its list names, and refuses it under the default list', () => {
    rig.secure(writeEnv(), bare());
    expect(start(general(), [...WRITE_TOOLS, 'qbo_write'])).toEqual([...WRITE_TOOLS, 'qbo_write']);
    expect(() => start(general())).toThrow(new Error('refused to start: allowlist: unlisted qbo_write'));
    expect(() => start(bare().tools, [...WRITE_TOOLS, 'qbo_write'])).toThrow(new Error('refused to start: allowlist: missing qbo_write'));
  });

  it("src/index.ts starts write mode with writeMode()'s own list", () => {
    const sf = parse('index.ts');
    const calls: string[][] = [];
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && node.expression.getText(sf) === 'startWriteServer') calls.push(node.arguments.map((a) => a.getText(sf)));
      ts.forEachChild(node, visit);
    };
    visit(sf);
    expect(calls).toEqual([['process.env', 'server', 'write.tools', '{}', 'write.listed']]);
  });
});

describe('qbo_write', () => {
  it('is off where no general switch is named: nothing is asked of the receipt command or QuickBooks', async () => {
    const w = world(rig, {}, { general: {} });
    const { client } = await w.start({}, { families: families() });
    const result = await client.callTool({ name: 'qbo_write', arguments: { company: 'garden3d', params: { op: 'create', reason: 'r', record: { entity: 'Vendor', DisplayName: 'x' } } } });
    expect(result).toEqual(json('tool-results/qbo_write/vendor-create-disabled'));
    expect([w.general.requests(), rig.qbo().filter((asked) => !asked.startsWith('GET companyinfo'))]).toEqual([[], []]);
  });

  it("has tools.json's description (A5.4)", async () => {
    const { client } = await rig.start({ families: families() });
    const { description } = (await client.listTools()).tools.find(({ name }) => name === 'qbo_write')!;
    expect(description).toBe(json('tools').find(({ name }: { name: string }) => name === 'qbo_write').description);
  });

  const cases = json('refinements').cases as { name: string; params: Record<string, unknown>; accepted: boolean; path?: string }[];
  it('refinements.json has its twelve cases', () => expect(cases).toHaveLength(12));
  it.each(cases.map((c) => [c.name, c] as const))('%s is decided as the contract lists it, before the handler (A5.2)', async (_name, { params, accepted, path }) => {
    const run = jest.fn(async () => ({ content: [{ type: 'text' as const, text: 'ran' }] }));
    const mode = bare();
    const { client } = await rig.start({ mode: { ...mode, tools: [...mode.tools, qboWriteTool(CONTRACT_ENTITIES.map((name) => contractEntity(name)), run)], listed: [...mode.listed, 'qbo_write'] } });
    const result = (await client.callTool({ name: 'qbo_write', arguments: { company: 'garden3d', params } })) as { isError?: boolean; content: { text: string }[] };
    if (accepted) {
      expect(result.content[0].text).toBe('ran');
      expect(run.mock.calls).toEqual([['garden3d', params, expect.objectContaining({ cfg: expect.anything() })]]);
      return;
    }
    expect(result.isError).toBe(true);
    expect(run).not.toHaveBeenCalled();
    // The SDK's error: a line an issue, each `<message> at <path>`.
    expect(result.content[0].text).toMatch(/^MCP error -32602: Input validation error: Invalid arguments for tool qbo_write: /);
    expect(result.content[0].text.split('\n').map((line) => / at (\S+)$/.exec(line)?.[1])).toEqual([path]);
  });

  it('every create-required field left out is named, and a money update may change CurrencyRef', () => {
    const { schema } = qboWriteTool([contractEntity('Vendor'), contractEntity('Purchase')], async () => ({ content: [] }));
    const paths = (params: object): string[] => (schema.safeParse({ reason: 'r', ...params }).error?.issues ?? []).map(({ path }) => path.join('.'));
    expect(paths({ op: 'create', record: { entity: 'Purchase' } })).toEqual(contractEntity('Purchase').createRequired.map((field) => `record.${field}`));
    expect(paths({ op: 'create', record: { entity: 'Vendor', DisplayName: 'x', CurrencyRef: { value: 'EUR' } } })).toEqual([]);
    expect(paths({ op: 'update', id: '1', sync_token: '0', record: { entity: 'Purchase', CurrencyRef: { value: 'EUR' } } })).toEqual([]);
  });
});
