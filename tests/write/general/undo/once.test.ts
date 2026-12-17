// Sanctuary Computer (quickbooks-mcp-443): `qbo_undo_write` undoes an attempt once, only one that was sent, and only after it is settled
// (contract 1.4 §27), each through the started server. Which undos stand is the receipt command's to say; here it says yes or no.
import { describe, expect, it, jest } from '@jest/globals';
import type { UndoPlan } from '../../../../src/write/general/path.js';
import type { Rec } from '../../../../src/write/general/rules/index.js';
import { qboPath, writeRig } from '../../write-rig.js';
import type { GeneralScript } from '../receipt-rig.js';
import { madeBooks, madeRecord, OK } from '../settle/settle-rig.js';
import { attemptOf, found, KINDS, taken, textOf, undoFixture, VENDOR_5102 } from '../settle/undo-rig.js';
import { keyOf, shipped, undoTool } from './tool-rig.js';

jest.setTimeout(30000);
const rig = writeRig();

const inactive: UndoPlan = async () => ({ ok: true, fields: { Active: false } });
const FAMILIES = shipped({ list: inactive });
const YES = { answer: { ok: true, undone: true } };
const NO = { answer: { ok: true, undone: false } };
const CREATED = { answer: { ok: true, created: true, settled_by: null } };
const nothingSent = (g: { intents(): Rec[] }): void => {
  expect(rig.posts()).toEqual([]);
  expect(g.intents()).toEqual([]);
};

describe('once', () => {
  const create = KINDS.inactivate.attempt;
  it.each<[string, any, unknown[], Rec[]]>([
    ['the same receipt', KINDS.restore.attempt, [YES], [{ key: keyOf(KINDS.restore.attempt) }]],
    ['another receipt of the same created record (DC1)', create, [NO, YES], [{ key: keyOf(create) }, { entity: 'Vendor', id: '5102' }]],
    ['an earlier update of a record whose create was undone (DD5)', KINDS.restore.attempt, [NO, YES], [{ key: keyOf(KINDS.restore.attempt) }, { entity: 'Purchase', id: '6101' }]],
  ])('%s: write:already-undone', async (_name, attempt, undone, asked) => {
    const u = undoTool(rig, attempt, KINDS.restore.key, { undone } as GeneralScript, FAMILIES);
    expect(await u.undo()).toEqual(undoFixture('already-undone'));
    expect((u.g.general.requests() as Rec[]).filter(({ cmd }) => cmd === 'undone')).toEqual(asked.map((of) => ({ cmd: 'undone', company: 'garden3d', family: 'general', ...of })));
    nothingSent(u.g);
  });

  it('two at once, neither seeing the other: one send, and the other is write:already-undone', async () => {
    const { attempt, key } = KINDS.restore;
    const u = undoTool(rig, attempt, key, { lookup: [found(attempt), found(attempt)], pending: ['pending-empty.json', 'pending-empty.json'], intent: [taken(key), 'intent-already-undone.json'] });
    await u.start();
    // Each has asked `undone` before it reads the record: both reads are held until both are asked.
    const base = rig.answer;
    let both: () => void = () => undefined;
    const met = new Promise<void>((done) => (both = done));
    let reads = 0;
    rig.answer = async (call) => {
      if (call.method === 'GET' && qboPath(call) === 'purchase/6101') {
        if (++reads === 2) both();
        await met;
      }
      return base(call);
    };
    const texts = (await Promise.all([u.undo(), u.undo()])).map(textOf).sort();
    expect(texts).toEqual([textOf(undoFixture('restore-sent')), textOf(undoFixture('already-undone'))].sort());
    expect(rig.posts()).toHaveLength(1);
    expect(u.g.intents()).toHaveLength(2);
  });

  it('the record busy with another write: write:busy', async () => {
    const u = undoTool(rig, KINDS.restore.attempt, KINDS.restore.key, { intent: ['intent-busy.json'] });
    expect(await u.undo()).toEqual(undoFixture('busy'));
    expect(rig.posts()).toEqual([]);
  });
});

describe('only what was sent', () => {
  it.each(['failed', 'stale', 'unsettled', 'refused'])('an attempt that ended %s: write:not-sent', async (result) => {
    const u = undoTool(rig, attemptOf({ result }), KINDS.restore.key);
    expect(await u.undo()).toEqual(undoFixture('not-sent'));
    nothingSent(u.g);
  });
  it.each([
    ['not-found', 'not-sent'],
    ['lock', 'receipt-failed'],
  ])('a lookup not ok for %s: write:%s (445 D2)', async (cause, reason) => {
    const u = undoTool(rig, KINDS.restore.attempt, KINDS.restore.key, { lookup: [{ answer: { ok: false, reason: cause === 'not-found' ? 'not-found' : 'failed', cause } }] });
    expect(textOf(await u.undo()).split('\n')[0]).toBe(`reason: write:${reason}`);
    nothingSent(u.g);
  });
  it("another company's receipt is looked up for this one, and is write:not-sent", async () => {
    const receipt = 'quickbooks-write:usb-club:g:purchase:6101:5:1';
    const u = undoTool(rig, KINDS.restore.attempt, KINDS.restore.key, { lookup: [] });
    expect(await u.undo({ receipt })).toEqual(undoFixture('not-sent'));
    expect(u.g.general.requests()).toEqual([{ cmd: 'lookup', company: 'garden3d', family: 'general', key: receipt }]);
  });
  it('an undo: write:undo-of-undo', async () => {
    const u = undoTool(rig, attemptOf({ op: 'restore', token: '6', undo_of: keyOf(KINDS.restore.attempt) }), KINDS.restore.key);
    expect(await u.undo()).toEqual(undoFixture('undo-of-undo'));
    nothingSent(u.g);
  });
});

describe('a create a read settled needs its Id said back (DD3, DE2)', () => {
  const attempt = attemptOf({ entity: 'Customer', op: 'create', after: { DisplayName: 'Fixture Customer' }, id_after: '5202', sync_token_after: '0', settled_by: 'read' });
  const CUSTOMER = { Id: '5202', SyncToken: '0', DisplayName: 'Fixture Customer', Active: true, Balance: 0 };
  const customer = (query: Rec = {}) => {
    const u = undoTool(rig, attempt, 'quickbooks-write:garden3d:g:customer:5202:0:1', { created: [{ answer: { ok: true, created: true, settled_by: 'read' } }] }, FAMILIES);
    u.g.books['customer/5202'] = { Customer: CUSTOMER };
    u.g.set({ onQuery: () => ({ QueryResponse: query }), post: () => ({ status: 200, body: JSON.stringify({ Customer: { ...CUSTOMER, Active: false, DisplayName: 'Fixture Customer (deleted)', SyncToken: '1' } }) }) });
    return u;
  };
  it.each([{}, { confirm_id: '5201' }])('given %j: write:confirm-id', async (over) => {
    const u = customer();
    expect(await u.undo(over)).toEqual(undoFixture('confirm-id'));
    nothingSent(u.g);
  });
  it('its own Id: Active false is sent (DG3)', async () => {
    const u = customer();
    expect(await u.undo({ confirm_id: '5202' })).toEqual(undoFixture('read-settled-sent'));
    expect(u.body()).toMatchObject({ Id: '5202', Active: false });
  });
  it('its own Id, but an Invoice names it: write:stacks-synced (GG2)', async () => {
    const u = customer({ Invoice: [{ Id: '1', SyncToken: '0', CustomerRef: { value: '5202' } }] });
    expect(textOf(await u.undo({ confirm_id: '5202' })).split('\n')[0]).toBe('reason: write:stacks-synced');
    nothingSent(u.g);
  });
});

describe('an attempt with no outcome, or an unknown one, is settled first (GH5, DI7, GI7)', () => {
  it.each([null, 'unknown'])('an update whose outcome is %s: settled sent by a read, then undone', async (result) => {
    const attempt = attemptOf({ minutes: 20, result });
    const u = undoTool(rig, attempt, KINDS.restore.key, { lookup: [found(attempt), found(attemptOf({ minutes: 20 }))], outcome: [OK, OK] });
    expect(await u.undo()).toEqual(undoFixture('restore-sent'));
    expect(u.g.outcomes()).toMatchObject([{ key: keyOf(attempt), result: 'sent' }, { key: KINDS.restore.key, result: 'sent' }]);
    expect(u.g.cmds().slice(0, 3)).toEqual(['lookup', 'outcome', 'lookup']);
  });
  it('an update it settles failed was never sent: write:not-sent', async () => {
    const attempt = attemptOf({ minutes: 20, result: null });
    const u = undoTool(rig, attempt, KINDS.restore.key, { lookup: [found(attempt), found({ ...attempt, result: 'failed' })] });
    u.g.edit('Purchase', {});
    expect(await u.undo()).toEqual(undoFixture('not-sent'));
    expect(u.g.outcomes()).toMatchObject([{ key: keyOf(attempt), result: 'failed' }]);
    nothingSent(u.g);
  });

  const body = { DisplayName: 'Fixture Vendor Two' };
  it.each([null, 'unknown'])('a create whose outcome is %s: settled by a read, then made inactive with its Id said back', async (result) => {
    const attempt = attemptOf({ entity: 'Vendor', op: 'create', after: body, minutes: 20, result });
    const settled = { ...attempt, result: 'sent', id_after: '5102', sync_token_after: '0', settled_by: 'read' };
    const read = { answer: { ok: true, created: true, settled_by: 'read' } };
    const books = madeBooks({ Vendor: [madeRecord(body, '5102', attempt.intent.at as string)] });
    // Its settle asks `created` first, and no other attempt holds the record.
    const script = { lookup: [found(attempt), found(attempt), found(settled)], created: [{ answer: { ok: true, created: false, settled_by: null } }, read], outcome: [OK, OK] };
    const u = undoTool(rig, attempt, KINDS.inactivate.key, script, FAMILIES);
    u.g.set({ onQuery: books.onQuery, post: () => ({ status: 200, body: JSON.stringify({ Vendor: { ...VENDOR_5102, Active: false, DisplayName: 'Fixture Vendor Two (deleted)', SyncToken: '1' } }) }) });
    expect(await u.undo({ confirm_id: '5102' })).toEqual(undoFixture('inactivate-sent'));
    expect(u.g.outcomes()[0]).toMatchObject({ key: keyOf(attempt), result: 'sent', id_after: '5102', settled_by: 'read' });
    expect(rig.posts()).toHaveLength(1);
  });
  it('one under 10 minutes old: write:unknown, with nothing read', async () => {
    const u = undoTool(rig, attemptOf({ minutes: 9, result: null }), KINDS.restore.key);
    expect(await u.undo()).toEqual(undoFixture('unknown'));
    expect([u.g.cmds(), u.g.gets()]).toEqual([['lookup'], []]);
  });
  it('a create sent by its own call: `created` is asked for the rules', async () => {
    const u = undoTool(rig, KINDS.inactivate.attempt, KINDS.inactivate.key, { created: [CREATED] }, FAMILIES);
    u.g.stores(KINDS.inactivate.over);
    expect(await u.undo()).toEqual(undoFixture('inactivate-sent'));
    expect((u.g.general.requests() as Rec[]).filter(({ cmd }) => cmd === 'created')).toEqual([{ cmd: 'created', company: 'garden3d', family: 'general', entity: 'Vendor', id: '5102' }]);
  });
});
