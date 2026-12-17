// Sanctuary Computer (quickbooks-mcp-443): `qbo_undo_write` through the started server, contract 1.4 §22 and §27: what it takes, the undo of
// an update, what it refuses, and the creates it hands to their family.
import { describe, expect, it, jest } from '@jest/globals';
import { readFileSync, rmSync, writeFileSync } from 'fs';
import type { UndoPlan } from '../../../../src/write/general/path.js';
import type { Rec } from '../../../../src/write/general/rules/index.js';
import { fakePath } from '../../../helpers/server.js';
import { writeRig } from '../../write-rig.js';
import { attemptOf, KINDS, lineOf, reasonOf, textOf, undoFixture } from '../settle/undo-rig.js';
import { keyOf, shipped, undoTool } from './tool-rig.js';

jest.setTimeout(30000);
const rig = writeRig();

const PAYEE = { value: '5101', type: 'Vendor' };
const NEXT = KINDS.restore.key;
const fill = KINDS.restore.attempt;
/** What an undo that stops before its intent has asked. */
const nothingSent = (g: { intents(): Rec[] }): void => {
  expect(rig.posts()).toEqual([]);
  expect(g.intents()).toEqual([]);
};

describe('what it takes (contract 1.4 §22)', () => {
  it("its name, description and params are tools.json's", async () => {
    const { client } = await rig.start({});
    const tool = (await client.listTools()).tools.find(({ name }) => name === 'qbo_undo_write')!;
    const said = (JSON.parse(readFileSync(fakePath('general/tools.json'), 'utf8')) as { name: string; description: string; params: Record<string, Rec> }[]).find(({ name }) => name === 'qbo_undo_write')!;
    expect(tool.description).toBe(said.description);
    expect(tool.description).toContain("QuickBooks renames an inactive list record with the suffix ' (deleted)'.");
    const { properties, required, additionalProperties } = (tool.inputSchema as any).properties.params;
    expect(Object.keys(properties)).toEqual(Object.keys(said.params));
    for (const name of ['receipt', 'confirm_id']) expect([name, properties[name]]).toEqual([name, { type: 'string', pattern: said.params[name].pattern }]);
    // Written as two patterns, as `qbo_write` writes its own.
    const write = (await client.listTools()).tools.find(({ name }) => name === 'qbo_write')!;
    expect(properties.reason).toEqual((write.inputSchema as any).properties.params.properties.reason);
    expect([required, additionalProperties]).toEqual([['receipt', 'reason'], false]);
  });

  it.each<[string, Rec]>([
    ['a categorize receipt', { receipt: 'quickbooks-write:garden3d:purchase:6101:5:1' }],
    ['an entity it does not write', { receipt: 'quickbooks-write:garden3d:g:invoice:6101:5:1' }],
    ['a receipt with more after it', { receipt: `${NEXT}:intent:intent` }],
    ['a blank reason', { reason: ' ' }],
    ['a confirm_id that is no Id', { confirm_id: 'x' }],
    ['a key of its own', { id: '6101' }],
  ])('%s is refused before anything is asked', async (_name, over) => {
    const u = undoTool(rig, fill, NEXT);
    expect((await u.undo(over)).isError).toBe(true);
    expect([u.g.cmds(), rig.net.calls]).toEqual([[], []]);
  });

  it('a receipt with :intent is the attempt it names', async () => {
    const u = undoTool(rig, fill, NEXT);
    expect(await u.undo({ receipt: `${keyOf(fill)}:intent` })).toEqual(undoFixture('restore-sent'));
    expect((u.g.general.requests() as Rec[])[0]).toEqual({ cmd: 'lookup', company: 'garden3d', family: 'general', key: keyOf(fill) });
  });
});

describe("an update's undo", () => {
  it('a payee fill: the whole record back with no EntityRef (restore-sent.json)', async () => {
    const u = undoTool(rig, fill, NEXT);
    expect(await u.undo()).toEqual(undoFixture('restore-sent'));
    expect(rig.posts()).toHaveLength(1);
    expect(Object.keys(u.body())).not.toContain('EntityRef');
    expect(u.body()).toMatchObject({ Id: '6101', SyncToken: '6', sparse: false, PaymentType: 'CreditCard' });
    expect(u.g.intents()).toEqual([expect.objectContaining({ op: 'restore', id: '6101', sync_token: '6', fields: ['EntityRef'], before: { EntityRef: PAYEE }, after: {}, undo_of: keyOf(fill) })]);
  });

  it('after an unrelated memo edit, at the version QuickBooks holds now: sent, the memo kept', async () => {
    const u = undoTool(rig, fill, 'quickbooks-write:garden3d:g:purchase:6101:9:1');
    u.g.edit('Purchase', { SyncToken: '9', PrivateNote: 'a person’s memo', EntityRef: PAYEE });
    u.g.stores({ SyncToken: '10' });
    expect(lineOf(await u.undo())).toMatchObject({ result: 'sent', op: 'restore', sync_token: '10' });
    expect(u.body()).toMatchObject({ SyncToken: '9', PrivateNote: 'a person’s memo' });
  });

  it.each<[string, Rec]>([
    ['another payee', { EntityRef: { value: '5102', type: 'Vendor' } }],
    ['another type', { EntityRef: { value: '5101', type: 'Customer' } }],
    ['no payee', { EntityRef: undefined }],
  ])('a filled payee that is now %s: write:changed-since', async (_name, over) => {
    const u = undoTool(rig, fill, NEXT);
    u.g.edit('Purchase', { SyncToken: '7', ...over });
    expect(await u.undo()).toEqual(undoFixture('changed-since'));
    nothingSent(u.g);
  });

  it('two fields, one of them absent before: one put back and one cleared, in one whole record', async () => {
    const both = attemptOf({ before: { PrivateNote: 'a' }, after: { PrivateNote: 'b', EntityRef: PAYEE } });
    const u = undoTool(rig, both, NEXT);
    u.g.edit('Purchase', { SyncToken: '6', PrivateNote: 'b', EntityRef: PAYEE });
    expect(lineOf(await u.undo())).toMatchObject({ result: 'sent', op: 'restore' });
    expect(rig.posts()).toHaveLength(1);
    expect(u.body()).toMatchObject({ PrivateNote: 'a', sparse: false });
    expect(Object.keys(u.body())).not.toContain('EntityRef');
  });
  it('an update that settled sent-diff because its own field landed differently: write:changed-since', async () => {
    const u = undoTool(rig, attemptOf({ result: 'sent-diff' }), NEXT);
    u.g.edit('Purchase', { SyncToken: '6', EntityRef: { value: '5102', type: 'Vendor' } });
    expect(await u.undo()).toEqual(undoFixture('changed-since'));
    nothingSent(u.g);
  });
  it.each<[string, string, Rec, boolean]>([
    ['keeps', 'Fixture Vendor (deleted)', { result: 'sent', diff: null }, true],
    ['drops', 'Fixture Vendor', { result: 'sent-diff', diff: ['DisplayName'] }, false],
  ])('a Vendor made active again when QuickBooks %s the (deleted) suffix', async (_name, DisplayName, answer, on) => {
    const off = attemptOf({ entity: 'Vendor', id: '5101', token: '2', sync_token_after: '3', before: { Active: true }, after: { Active: false } });
    const u = undoTool(rig, off, 'quickbooks-write:garden3d:g:vendor:5101:3:1');
    u.g.edit('Vendor', { SyncToken: '3', Active: false, DisplayName: 'Fixture Vendor (deleted)' });
    u.g.stores({ SyncToken: '4', DisplayName });
    expect(lineOf(await u.undo())).toMatchObject(answer);
    expect(u.body()).toMatchObject({ Active: true, DisplayName: 'Fixture Vendor (deleted)' });
    expect(u.files()).toEqual([on, on]);
  });

  const account = (after: Rec) => attemptOf({ before: { AccountRef: { value: '35', name: 'Checking' } }, after: { AccountRef: after } });
  it.each<[string, Rec, Rec]>([
    ['sent with no name', { value: '36' }, { value: '36', name: 'Card' }],
    ['sent with a wrong name', { value: '36', name: 'Wrong' }, { value: '36', name: 'Card' }],
  ])('a reference %s still holds (446 S1)', async (_name, after, held) => {
    const u = undoTool(rig, account(after), NEXT);
    u.g.edit('Purchase', { SyncToken: '6', AccountRef: held });
    expect(lineOf(await u.undo())).toMatchObject({ result: 'sent', fields: ['AccountRef'] });
    expect(u.body().AccountRef).toEqual({ value: '35' });
  });

  const line = (Amount: number, over: Rec = {}): Rec => ({ DetailType: 'AccountBasedExpenseLineDetail', Amount, AccountBasedExpenseLineDetail: { AccountRef: { value: '77' } }, ...over });
  const amount = attemptOf({ before: { Line: [line(42, { Id: '1', LineNum: 1 })] }, after: { Line: [line(50)] } });
  it('a changed amount: the lines go back without Id, TotalAmt moves, and it is sent (446 D4, S1; GK2)', async () => {
    const u = undoTool(rig, amount, NEXT);
    u.g.edit('Purchase', { SyncToken: '6', TotalAmt: 50, Line: [line(50, { Id: '7' })] });
    u.g.stores({ SyncToken: '7', TotalAmt: 42, Line: [line(42, { Id: '8', LineNum: 1 })] });
    expect(lineOf(await u.undo())).toMatchObject({ result: 'sent', fields: ['Line'], diff: null, writes_off: false });
    expect(u.body().Line).toEqual([line(42, { LineNum: 1 })]);
    expect(u.files()).toEqual([true, true]);
  });
  it('two changed lines: each goes back without its Id (final FA1)', async () => {
    const two = attemptOf({ before: { Line: [line(42, { Id: '1', LineNum: 1 }), line(8, { Id: '2', LineNum: 2 })] }, after: { Line: [line(50), line(9)] } });
    const u = undoTool(rig, two, NEXT);
    u.g.edit('Purchase', { SyncToken: '6', TotalAmt: 59, Line: [line(50, { Id: '7' }), line(9, { Id: '8' })] });
    u.g.stores({ SyncToken: '7', TotalAmt: 50, Line: [line(42, { Id: '9', LineNum: 1 }), line(8, { Id: '10', LineNum: 2 })] });
    expect(lineOf(await u.undo())).toMatchObject({ result: 'sent', fields: ['Line'] });
    expect(u.body().Line).toEqual([line(42, { LineNum: 1 }), line(8, { LineNum: 2 })]);
  });
  it.each([null, 'x'])('a receipted line that is %j, no object: fork-error, nothing sent', async (bad) => {
    const u = undoTool(rig, attemptOf({ before: { Line: [line(42), bad] }, after: { Line: [line(50)] } }), NEXT);
    u.g.edit('Purchase', { SyncToken: '6', TotalAmt: 50, Line: [line(50, { Id: '7' })] });
    expect(reasonOf(await u.undo())).toBe('reason: fork-error');
    nothingSent(u.g);
  });
  it('a receipted Line that is no array: fork-error, nothing sent', async () => {
    const u = undoTool(rig, attemptOf({ before: { Line: line(42) }, after: { Line: [line(50)] } }), NEXT);
    u.g.edit('Purchase', { SyncToken: '6', TotalAmt: 50, Line: [line(50, { Id: '7' })] });
    expect(reasonOf(await u.undo())).toBe('reason: fork-error');
    nothingSent(u.g);
  });
  it('a line amount changed since: write:changed-since', async () => {
    const u = undoTool(rig, amount, NEXT);
    u.g.edit('Purchase', { SyncToken: '7', TotalAmt: 51, Line: [line(51, { Id: '7' })] });
    expect(await u.undo()).toEqual(undoFixture('changed-since'));
    nothingSent(u.g);
  });

  it.each<[string, Rec]>([
    ['that is an employee', { name: 'Ann', type: 'Employee' }],
    ['of no type', {}],
  ])('a before payee %s: write:no-reversal, with the by-hand steps', async (_name, over) => {
    const was = attemptOf({ token: '4', before: { EntityRef: { value: '9', ...over } }, sync_token_after: '5' });
    const u = undoTool(rig, was, NEXT);
    expect(await u.undo()).toEqual(undoFixture('no-reversal-restore-payee'));
    nothingSent(u.g);
  });
  it('a before payee that is an employee, and the payee changed since: write:changed-since comes first (D3)', async () => {
    const u = undoTool(rig, attemptOf({ token: '4', before: { EntityRef: { value: '9', type: 'Employee' } }, sync_token_after: '5' }), NEXT);
    u.g.edit('Purchase', { SyncToken: '6', EntityRef: { value: '5102', type: 'Vendor' } });
    expect(await u.undo()).toEqual(undoFixture('changed-since'));
    nothingSent(u.g);
  });
  it.each<[string, string | undefined, string]>([
    ['an employee', 'Employee', 'reason: write:no-reversal'],
    ['of no type', undefined, 'reason: write:no-reversal'],
    ['a vendor', 'Vendor', 'sent'],
  ])('a journal line’s before payee that is %s', async (_name, Type, answer) => {
    const journal = (Amount: number, Entity?: Rec): Rec => ({ DetailType: 'JournalEntryLineDetail', Amount, JournalEntryLineDetail: { PostingType: 'Debit', AccountRef: { value: '77' }, ...(Entity === undefined ? {} : { Entity }) } });
    const was = attemptOf({ entity: 'JournalEntry', id: '6401', token: '2', sync_token_after: '3', before: { Line: [journal(50, { EntityRef: { value: '5101' }, ...(Type === undefined ? {} : { Type }) }), journal(5)] }, after: { Line: [journal(60), journal(5)] } });
    const u = undoTool(rig, was, 'quickbooks-write:garden3d:g:journalentry:6401:3:1');
    u.g.edit('JournalEntry', { SyncToken: '3', Line: [journal(60), journal(5)] });
    u.g.stores({ SyncToken: '4' });
    const result = await u.undo();
    expect(answer === 'sent' ? lineOf(result).result : reasonOf(result)).toBe(answer);
  });
  it('a journal’s second line with a before payee that is an employee: write:no-reversal (final FA2)', async () => {
    const journal = (Amount: number, Entity?: Rec): Rec => ({ DetailType: 'JournalEntryLineDetail', Amount, JournalEntryLineDetail: { PostingType: 'Debit', AccountRef: { value: '77' }, ...(Entity === undefined ? {} : { Entity }) } });
    const was = attemptOf({ entity: 'JournalEntry', id: '6401', token: '2', sync_token_after: '3', before: { Line: [journal(5), journal(50, { EntityRef: { value: '9' }, Type: 'Employee' })] }, after: { Line: [journal(5), journal(60)] } });
    const u = undoTool(rig, was, 'quickbooks-write:garden3d:g:journalentry:6401:3:1');
    u.g.edit('JournalEntry', { SyncToken: '3', Line: [journal(5), journal(60)] });
    expect(reasonOf(await u.undo())).toBe('reason: write:no-reversal');
    nothingSent(u.g);
  });
});

describe('what the rules refuse a restore', () => {
  const TAX = { TaxIdentifier: 'XXXXX6789' };
  const name = (entity: string, id: string, before: Rec) => attemptOf({ entity, id, token: '4', sync_token_after: '5', before, after: { Title: 'Dr' } });
  it.each<[string, () => any, (u: ReturnType<typeof undoTool>) => void, string]>([
    ['a closed date', () => fill, (u) => u.g.edit('Purchase', { SyncToken: '6', TxnDate: '2020-01-01', EntityRef: PAYEE }), 'write:closed'],
    ['a Purchase that links an invoice', () => fill, (u) => u.g.edit('Purchase', { SyncToken: '6', EntityRef: PAYEE, LinkedTxn: [{ TxnType: 'Invoice', TxnId: '1' }] }), 'write:stacks-synced'],
    ['a record gone', () => fill, (u) => void delete u.g.books['purchase/6101'], 'write:not-found'],
    ['a Vendor that gained a TaxIdentifier (GJ7)', () => name('Vendor', '5101', { Title: 'Mr' }), (u) => u.g.edit('Vendor', { SyncToken: '5', Title: 'Dr', ...TAX }), 'write:masked'],
    ['a Customer’s clearing restore while it carries a masked identifier (GK8)', () => name('Customer', '5201', {}), (u) => u.g.edit('Customer', { SyncToken: '5', Title: 'Dr', PrimaryTaxIdentifier: 'XXXXX6789' }), 'write:masked'],
    [
      'lines that hold a part it would lose (DK7)',
      () => attemptOf({ before: { Line: [] }, after: { Line: [{ DetailType: 'AccountBasedExpenseLineDetail', Amount: 42, AccountBasedExpenseLineDetail: { AccountRef: { value: '77' } } }] } }),
      (u) => u.g.edit('Purchase', { SyncToken: '6', Line: [{ Id: '1', DetailType: 'AccountBasedExpenseLineDetail', Amount: 42, AccountBasedExpenseLineDetail: { AccountRef: { value: '77' }, TaxCodeRef: { value: 'NON' } } }] }),
      'write:line-parts',
    ],
  ])('%s', async (_name, attempt, edit, reason) => {
    const u = undoTool(rig, attempt(), NEXT);
    edit(u);
    expect(reasonOf(await u.undo())).toBe(`reason: ${reason}`);
    nothingSent(u.g);
  });
  it('a Customer’s value restore goes, masked identifier or not (GK8)', async () => {
    const u = undoTool(rig, name('Customer', '5201', { Title: 'Mr' }), 'quickbooks-write:garden3d:g:customer:5201:5:1');
    u.g.edit('Customer', { SyncToken: '5', Title: 'Dr', PrimaryTaxIdentifier: 'XXXXX6789' });
    u.g.stores({ SyncToken: '6', PrimaryTaxIdentifier: 'XXXXX6789' });
    expect(lineOf(await u.undo()).result).toBe('sent');
  });
});

describe("a create's undo is its family's", () => {
  it.each(['inactivate', 'reverse'] as const)('%s with none registered: write:no-reversal', async (kind) => {
    const u = undoTool(rig, KINDS[kind].attempt, KINDS[kind].key);
    expect(textOf(await u.undo())).toBe("reason: write:no-reversal\n\nStacksbot can't reverse this record; nothing was sent.");
    nothingSent(u.g);
  });
  it.each([
    ['inactivate', 'list'],
    ['reverse', 'money'],
  ] as const)('%s is asked of the %s family alone, and sent', async (kind, family) => {
    const asked: string[] = [];
    const hook = (name: string): UndoPlan => async (given) => {
      asked.push(`${name} ${given.op} ${given.stored.Id}`);
      return KINDS[kind].plan as Awaited<ReturnType<UndoPlan>>;
    };
    const u = undoTool(rig, KINDS[kind].attempt, KINDS[kind].key, {}, shipped({ list: hook('list'), money: hook('money') }));
    u.g.stores(KINDS[kind].over);
    expect(await u.undo()).toEqual(undoFixture(KINDS[kind].fixture));
    expect(asked).toEqual([`${family} ${kind} ${KINDS[kind].attempt.id_after}`]);
  });
});

describe('one family registered, the other not (between 434 and 436; final FA3)', () => {
  it.each([
    ['reverse', 'list'],
    ['inactivate', 'money'],
  ] as const)('%s with only the %s family’s undo: write:no-reversal, and that undo is not asked', async (kind, family) => {
    const asked: string[] = [];
    const hook: UndoPlan = async (given) => {
      asked.push(given.op);
      return KINDS[kind].plan as Awaited<ReturnType<UndoPlan>>;
    };
    const u = undoTool(rig, KINDS[kind].attempt, KINDS[kind].key, {}, shipped({ [family]: hook }));
    expect(reasonOf(await u.undo())).toBe('reason: write:no-reversal');
    expect(asked).toEqual([]);
    nothingSent(u.g);
  });
});

describe('the switches and the sweep', () => {
  it.each([[['switchPath']], [['generalPath']], [['switchPath', 'generalPath']]] as ('switchPath' | 'generalPath')[][][])('it runs with %s absent', async (paths) => {
    const u = undoTool(rig, fill, NEXT);
    for (const path of paths) rmSync(u.g[path]);
    expect(await u.undo()).toEqual(undoFixture('restore-sent'));
  });
  it('an unclean stamp: write:sweep, and nothing is asked', async () => {
    const u = undoTool(rig, fill, NEXT);
    writeFileSync(u.g.stampPath, '{}');
    expect(reasonOf(await u.undo())).toBe('reason: write:sweep');
    expect([u.g.cmds(), rig.net.calls]).toEqual([[], []]);
  });
});
