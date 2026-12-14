// Sanctuary Computer (quickbooks-mcp-433): whatever the general families register says what contract 1.4 says: `walk` runs on the real
// families, so it checks each entity 434 and 435 add, and on test ones, each wrong in one way, so it is seen to look.
import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'fs';
import { z } from 'zod';
import { WRITE_TOOLS } from '../../../src/allowlist.js';
import type { GuardContext } from '../../../src/clients/guard-decide.js';
import { CONTRACT_ENTITIES, lineKeysOf, pathOf, type GeneralEntityDef, type GeneralFamilies, type StrictObject } from '../../../src/write/general/family.js';
import { decideGeneralDry } from '../../../src/write/general/guard.js';
import { REAL_FAMILIES } from '../../../src/write/general/registry.js';
import type { LineKeys } from '../../../src/write/general/rules/index.js';
import { fakePath, QBO_HOST, REALMS } from '../../helpers/server.js';
import { contractEntity, testFamilies, writeRig } from '../write-rig.js';
import { allReads } from './rules/rig.js';

const rig = writeRig();
const TOOLS = (JSON.parse(readFileSync(fakePath('general/tools.json'), 'utf8')) as { name: string }[]).map(({ name }) => name);

type Node = Record<string, any>;
/** Design §6.1's closed set: what the sessions take in a tool's input schema. */
const KEYWORDS = ['$schema', 'type', 'properties', 'required', 'additionalProperties', 'anyOf', 'allOf', 'enum', 'items', 'minLength', 'maxLength', 'pattern', 'description'];
/** A schema node's own child schemas, each with its path. */
const children = (node: Node, at: string): [string, Node][] => [
  ...Object.entries(node.properties ?? {}).map(([key, child]): [string, Node] => [`${at}.${key}`, child as Node]),
  ...[...(node.anyOf ?? []), ...(node.allOf ?? []), ...(node.oneOf ?? [])].map((child: Node): [string, Node] => [at, child]),
  ...(node.items === undefined ? [] : [[`${at}[]`, node.items] as [string, Node]]),
];
const keywords = (node: Node, at = ''): string[] => [...Object.keys(node).filter((key) => !KEYWORDS.includes(key)).map((key) => `keyword ${key}`), ...children(node, at).flatMap(([path, child]) => keywords(child, path))];

/** Every node of an entity's schema by path: its type and enum, and below the entity itself, what each object must hold. */
function shape(schema: StrictObject): string[] {
  const lines = (node: Node, at: string): string[] => [
    ...(node.type === undefined ? [] : [`${at} ${node.type} ${JSON.stringify(node.enum ?? null)}${at === '' ? '' : ` needs ${[...(node.required ?? [])].sort().join()}`}`]),
    ...children(node, at).flatMap(([path, child]) => lines(child, path)),
  ];
  return [...new Set(lines(z.toJSONSchema(schema) as Node, ''))].sort();
}
const keySets = (keys: LineKeys | null | undefined) => (keys === null || keys === undefined ? null : { line: [...keys.line].sort(), detail: Object.fromEntries(Object.entries(keys.detail).sort().map(([key, parts]) => [key, [...parts].sort()])) });

/** The form the guard lets this entity's updates be sent in. */
function guardForm(entity: string): string {
  const context = { stacksUrl: undefined, keys: () => [], allowedRealm: () => true, callRecord: () => ({ queries: [] }) } as unknown as GuardContext;
  const path = pathOf(entity);
  const url = `https://${QBO_HOST}/v3/company/${REALMS.garden3d}/${path}?operation=update&minorversion=75&requestid=${'a'.repeat(40)}${path === 'item' ? '&include=donotupdateaccountontxns' : ''}`;
  const form = (sparse: boolean): string => {
    const decided = decideGeneralDry({ method: 'POST', url, data: JSON.stringify({ Id: '1', SyncToken: '0', sparse }) }, context, { company: () => 'garden3d' });
    return decided.answer === 'allowed-with-capability' ? decided.form : 'refused';
  };
  return form(true) === 'update' ? 'sparse' : form(false) === 'update' ? 'full-record' : 'none';
}

/** What these families register that the contract doesn't say. */
async function walk(families: GeneralFamilies): Promise<string[]> {
  const defs = [...families.list.entities, ...families.money.entities];
  const strange = defs.filter(({ entity }) => !CONTRACT_ENTITIES.includes(entity)).map(({ entity }) => `entity ${entity}`);
  if (strange.length > 0) return strange;
  const { client } = await rig.start({ families });
  const tools = (await client.listTools()).tools;
  const written = tools.find(({ name }) => name === 'qbo_write');
  const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
  const wrong = (def: GeneralEntityDef): string[] => {
    const contract = contractEntity(def.entity);
    const checks: [string, boolean][] = [
      ['schema', same(shape(def.schema), shape(contract.schema))],
      ['createRequired', same(def.createRequired, contract.createRequired)],
      ['updateForm', def.updateForm === contract.updateForm],
      ['guard form', guardForm(def.entity) === def.updateForm],
      ['compare', same(def.compare, contract.compare)],
      ['line keys', same(keySets(lineKeysOf(def.schema)), keySets(allReads(def.entity).lineKeys))],
      ['stepFields', same(def.stepFields, def.entity === 'Account' ? ['SubAccount'] : [])],
    ];
    return checks.filter(([, ok]) => !ok).map(([name]) => `${def.entity} ${name}`);
  };
  return [
    ...tools.filter(({ name }) => !WRITE_TOOLS.includes(name) && !TOOLS.includes(name)).map(({ name }) => `tool ${name}`),
    ...(written === undefined ? [] : [...new Set(keywords(written.inputSchema as Node))]),
    ...defs.flatMap(wrong),
  ];
}

describe('the contract walk (A6.1, A6.2)', () => {
  it('the real families register only what the contract says', async () => {
    expect(await walk(REAL_FAMILIES)).toEqual([]);
  });
  it("all twelve, built from entities.json, pass, 442's line keys and the guard's forms with them", async () => {
    expect(await walk(testFamilies(...CONTRACT_ENTITIES.map((name) => contractEntity(name))))).toEqual([]);
  });

  const vendor = contractEntity('Vendor');
  const bill = contractEntity('Bill');
  const transfer = contractEntity('Transfer');
  const field = (def: GeneralEntityDef, key: string, type: z.ZodType): GeneralEntityDef => ({ ...def, schema: def.schema.extend({ [key]: type }) as StrictObject });
  const { DisplayName: _DisplayName, ...unnamed } = vendor.schema.shape;
  it.each<[string, GeneralEntityDef, string[]]>([
    ['a `oneOf`', field(vendor, 'Title', z.discriminatedUnion('a', [z.strictObject({ a: z.enum(['x']) }), z.strictObject({ a: z.enum(['y']) })]).optional()), ['keyword oneOf', 'Vendor schema']],
    ['a `const`', field(vendor, 'Title', z.literal('Dr').optional()), ['keyword const']],
    ['a key too many', field(vendor, 'Balance', z.number().optional()), ['Vendor schema']],
    ['a key missing', { ...vendor, schema: z.strictObject(unnamed) as StrictObject }, ['Vendor schema']],
    ['another type', field(vendor, 'Active', z.string().optional()), ['Vendor schema']],
    ['a key missing inside an object', field(vendor, 'WebAddr', z.strictObject({}).optional()), ['Vendor schema']],
    ['a reference with no need of its value', field(vendor, 'TermRef', z.strictObject({ value: z.string().optional(), name: z.string().optional() }).optional()), ['Vendor schema']],
    ['an enum too wide', field(contractEntity('Purchase'), 'EntityRef', z.strictObject({ value: z.string(), name: z.string().optional(), type: z.enum(['Vendor', 'Customer', 'Employee']) }).optional()), ['Purchase schema']],
    ['another create-required list', { ...vendor, createRequired: [] }, ['Vendor createRequired']],
    ["the other update form, which is not the guard's", { ...transfer, updateForm: 'full-record' }, ['Transfer updateForm', 'Transfer guard form']],
    ['another compare row', { ...vendor, compare: { ...vendor.compare, moves: ['Balance'] } }, ['Vendor compare']],
    ['a line key missing', field(bill, 'Line', z.array(z.strictObject({ Amount: z.number() })).optional()), ['Bill schema', 'Bill line keys']],
    ['a step field', { ...vendor, stepFields: ['SubAccount'] }, ['Vendor stepFields']],
    ["no step field on Account", { ...contractEntity('Account'), stepFields: [] }, ['Account stepFields']],
  ])('finds %s', async (_name, def, problems) => {
    expect(await walk(testFamilies(def))).toEqual(problems);
  });

  it('finds an entity entities.json lacks, and a tool tools.json lacks', async () => {
    expect(await walk({ ...testFamilies(), list: { names: ['Invoice'], entities: [{ ...vendor, entity: 'Invoice' }] } })).toEqual(['entity Invoice']);
    const tool = { name: 'qbo_other', description: 'x', schema: z.strictObject({}), handler: async () => ({ content: [] }) };
    expect(await walk({ ...testFamilies(), undo: { names: ['qbo_other'], tools: () => [tool] } })).toEqual(['tool qbo_other']);
  });
});
