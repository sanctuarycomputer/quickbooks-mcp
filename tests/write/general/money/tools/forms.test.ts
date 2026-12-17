// Sanctuary Computer (quickbooks-mcp-435): the form each money update is sent in, by the path and no upstream handler, contract 1.4 §24 (docs/contracts/quickbooks.md in
// Stacksbot), through the started server.
import { describe, expect, it, jest } from '@jest/globals';
import { readdirSync, readFileSync } from 'fs';
import { join, sep } from 'path';
import { writeRig } from '../../../write-rig.js';
import { moneyWorld, resultOf } from './rig.js';

jest.setTimeout(30000);
const rig = writeRig();

const NOTE = 'A note of its own';
const stored = (g: ReturnType<typeof moneyWorld>['g'], path: string): any => Object.values(g.books[path] as Record<string, unknown>)[0];

describe('an update (C2.1)', () => {
  it.each([
    ['purchase', '6101'],
    ['bill', '6201'],
    ['billpayment', '6301'],
    ['deposit', '6601'],
    ['vendorcredit', '6701'],
  ])('of a %s sends the whole stored record with the change', async (path, id) => {
    const { g, params, bodies } = moneyWorld(rig, `${path}-update`);
    const result = await g.call({ ...params, record: { entity: params.record.entity, PrivateNote: NOTE } });
    expect(resultOf(result)).toBe('sent');
    expect(bodies()).toStrictEqual([{ ...stored(g, `${path}/${id}`), PrivateNote: NOTE, sparse: false }]);
  });
  it.each([
    ['journalentry', '6401', '2'],
    ['transfer', '6501', '0'],
  ])('of a %s sends the change alone', async (path, Id, SyncToken) => {
    const { g, params, bodies } = moneyWorld(rig, `${path}-update`);
    const result = await g.call({ ...params, record: { entity: params.record.entity, PrivateNote: NOTE } });
    expect(resultOf(result)).toBe('sent');
    expect(bodies()).toStrictEqual([{ Id, SyncToken, sparse: true, PrivateNote: NOTE }]);
  });
  it("of the lines sends every line given, in either form", async () => {
    const journal = (PostingType: string, value: string) => ({ DetailType: 'JournalEntryLineDetail', Amount: 60, JournalEntryLineDetail: { PostingType, AccountRef: { value } } });
    const lines = [journal('Debit', '84'), journal('Credit', '35')];
    const sparse = moneyWorld(rig, 'journalentry-update', { Line: lines });
    expect(resultOf(await sparse.call())).toBe('sent');
    expect(sparse.bodies()).toStrictEqual([{ Id: '6401', SyncToken: '2', sparse: true, PrivateNote: 'Fixture memo', Line: lines }]);
    await rig.stop();
    const expense = (Amount: number, value: string) => ({ DetailType: 'AccountBasedExpenseLineDetail', Amount, AccountBasedExpenseLineDetail: { AccountRef: { value } } });
    const whole = moneyWorld(rig, 'purchase-update-line', { Line: [expense(2, '84'), expense(40, '77')] });
    expect(resultOf(await whole.call())).toBe('sent');
    expect(whole.bodies()).toHaveLength(2);
    expect(whole.bodies()[1]).toStrictEqual({ ...stored(whole.g, 'purchase/6101'), sparse: false, Line: [expense(2, '84'), expense(40, '77')] });
  });
});

describe("the path's own POST (C2.2)", () => {
  it.each(['bill-create', 'bill-update', 'transfer-update'])('%s is one request, with its requestid', async (name) => {
    await moneyWorld(rig, name).call();
    expect(rig.posts().map(({ path }) => /[?&]requestid=[0-9a-f]{40}(&|$)/.test(path!))).toEqual([true]);
  });
  it('is made by no upstream handler: the money family loads none', () => {
    const at = join(process.cwd(), 'src/write/general/money');
    // Windows lists `tools\\build.ts`: the names are compared in one spelling.
    const files = (readdirSync(at, { recursive: true }) as string[]).filter((name) => name.endsWith('.ts')).map((name) => name.split(sep).join('/'));
    expect(files.sort()).toEqual(['index.ts', 'reverse/index.ts', 'reverse/rows.ts', 'tools/build.ts', 'tools/entities.ts', 'tools/shapes.ts']);
    expect(files.filter((name) => /handlers\//.test(readFileSync(join(at, name), 'utf8')))).toEqual([]);
  });
});
