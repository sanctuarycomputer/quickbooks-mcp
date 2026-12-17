// Sanctuary Computer (quickbooks-mcp-434): the form each list update is sent in, by the path and no upstream handler, contract 1.4 §24
// (docs/contracts/quickbooks.md in Stacksbot), through the started server.
import { describe, expect, it, jest } from '@jest/globals';
import { readdirSync, readFileSync } from 'fs';
import { join, sep } from 'path';
import { writeRig } from '../../write-rig.js';
import { listWorld, resultOf } from './rig.js';

jest.setTimeout(30000);
const rig = writeRig();

const stored = (g: ReturnType<typeof listWorld>['g'], path: string): any => Object.values(g.books[path] as Record<string, unknown>)[0];

describe('an update (C2.1)', () => {
  it.each([
    ['vendor', '5101', { CompanyName: 'Another Co' }],
    ['account', '5301', { Description: 'Another note' }],
    ['class', '5401', { Name: 'Another Class' }],
    ['item', '5501', { Description: 'Another service' }],
  ])('of a %s sends the whole stored record with the change', async (path, id, change) => {
    const { g, params, bodies } = listWorld(rig, `${path}-update`);
    expect(resultOf(await g.call({ ...params, record: { entity: params.record.entity, ...change } }))).toBe('sent');
    expect(bodies()).toStrictEqual([{ ...stored(g, `${path}/${id}`), ...change, sparse: false }]);
  });
  it('of a customer sends the change alone', async () => {
    const { g, params, bodies } = listWorld(rig, 'customer-update');
    expect(resultOf(await g.call({ ...params, record: { entity: 'Customer', GivenName: 'Grace' } }))).toBe('sent');
    expect(bodies()).toStrictEqual([{ Id: '5201', SyncToken: '4', sparse: true, GivenName: 'Grace' }]);
  });
});

describe("the path's own POST (C2.2)", () => {
  it.each(['vendor-update', 'customer-update', 'account-update', 'class-update', 'item-update'])('%s is one request, with its requestid', async (name) => {
    await listWorld(rig, name).call();
    expect(rig.posts().map(({ path }) => /[?&]requestid=[0-9a-f]{40}(&|$)/.test(path!))).toEqual([true]);
  });
  it('is made by no upstream handler: the list family loads none', () => {
    const at = join(process.cwd(), 'src/write/general/list');
    // Windows lists `tools\\build.ts`: the names are compared in one spelling.
    const files = (readdirSync(at, { recursive: true }) as string[]).filter((name) => name.endsWith('.ts')).map((name) => name.split(sep).join('/'));
    expect(files.sort()).toEqual(['index.ts', 'tools/build.ts', 'tools/entities.ts', 'tools/shapes.ts', 'tools/undo.ts']);
    expect(files.filter((name) => /handlers\//.test(readFileSync(join(at, name), 'utf8')))).toEqual([]);
  });
});
