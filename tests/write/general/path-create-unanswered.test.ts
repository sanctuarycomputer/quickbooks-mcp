// Sanctuary Computer (quickbooks-mcp-433): a create with no answer (spec D11, A4.5): it is recorded unknown, and no later call sends it again.
// Changed by Sanctuary Computer (quickbooks-mcp-444): a later call settles it by a read (contract 1.4 §26 General create settling; 444 spec
// A3.1), once its window has closed or its record is found, and records nothing before.
import { expect, it, jest } from '@jest/globals';
import { readFileSync, writeFileSync } from 'fs';
import { fakePath } from '../../helpers/server.js';
import { generalCall, generalWorld, intentOk, qboPath, STAMP_NOW, writeRig } from '../write-rig.js';
import { generalVector, type GeneralScript } from './receipt-rig.js';
import { madeBooks, madeRecord, MINUTE, OK } from './settle/settle-rig.js';

jest.setTimeout(30000);
const rig = writeRig();
const fixtureOf = (name: string) => JSON.parse(readFileSync(fakePath(`general/tool-results/qbo_write/${name}.json`), 'utf8'));

const create = generalCall('vendor-create').params;
const next = generalCall('class-create').params;
const { request, answer } = generalVector('intent-create-ok.json');
const { cmd: _cmd, ...asked } = request;
/** The vendor create as the ledger lists it after its answer was lost: the very line the first call asked for. */
const pending = { intent: { v: '1.4', kind: 'intent', ...asked, key: answer.key, n: 1, at: new Date(STAMP_NOW).toISOString() }, result: 'unknown', id_after: null, sync_token_after: null, settled_by: null };
const listing = { answer: { ok: true, intents: [pending] } };
/** The record QuickBooks made of it, a minute on. */
const made = madeRecord({ DisplayName: create.record.DisplayName }, '5102', new Date(STAMP_NOW + MINUTE).toISOString());

/** A world whose first call sends the create and loses its answer; `later(minutes, params)` is a call that many minutes after it. */
async function lost(script: GeneralScript, records: Record<string, unknown[]>) {
  const g = generalWorld(rig, script);
  g.stores();
  const books = madeBooks(records as any);
  g.set({ onQuery: books.onQuery as any });
  let now = STAMP_NOW;
  await g.start({ wall: () => now });
  rig.fail = (call) => (call.method === 'POST' ? 'timeout' : undefined);
  expect(await g.call(create)).toEqual(fixtureOf('unknown'));
  expect(g.intents()[0]).toEqual(request);
  rig.fail = () => undefined;
  const later = async (minutes: number, params: typeof next) => {
    now = STAMP_NOW + minutes * MINUTE;
    writeFileSync(g.stampPath, JSON.stringify({ ...JSON.parse(readFileSync(g.stampPath, 'utf8')), at: new Date(now).toISOString() }));
    return g.call(params);
  };
  const settles = () => books.statements.filter((statement) => statement.includes('MetaData.CreateTime'));
  return { g, later, settles };
}

it('at 11 minutes a later call queries once and records nothing for it; at 16 one settles it sent; it is never sent again (A3.1)', async () => {
  const records: Record<string, unknown[]> = { Vendor: [] };
  const { g, later, settles } = await lost(
    {
      pending: ['pending-empty.json', listing, listing],
      intent: [intentOk(create), intentOk(next), { answer: { ok: true, key: 'quickbooks-write:garden3d:g:class:new:0:2', n: 2 } }],
      created: [{ answer: { ok: true, created: false, settled_by: null } }],
      lookup: [{ answer: { ok: true, ...pending } }],
      outcome: [OK, OK, OK, OK],
    },
    records,
  );
  expect(await later(11, next)).toEqual(fixtureOf('class-create-sent'));
  expect(settles()).toHaveLength(1);
  expect(g.outcomes().map(({ key }) => key)).toEqual([answer.key, 'quickbooks-write:garden3d:g:class:new:0:1']);

  // QuickBooks lists it only now.
  records.Vendor.push(made);
  await later(16, next);
  expect(settles()).toHaveLength(2);
  expect(g.outcomes().slice(2)).toMatchObject([
    { key: answer.key, result: 'sent', id_after: '5102', sync_token_after: '0', settled_by: 'read' },
    { key: 'quickbooks-write:garden3d:g:class:new:0:2', result: 'sent' },
  ]);
  expect(rig.posts().map(qboPath)).toEqual(['vendor', 'class', 'class']);
});

it('a later call that asks for the same create settles the lost one and sends its own once, under its own key (Review Focus 2)', async () => {
  const own = 'quickbooks-write:garden3d:g:vendor:new:0:2';
  const { g, later } = await lost(
    {
      pending: ['pending-empty.json', listing],
      intent: [intentOk(create), { answer: { ok: true, key: own, n: 2 } }],
      created: [{ answer: { ok: true, created: false, settled_by: null } }],
      lookup: [{ answer: { ok: true, ...pending } }],
      outcome: [OK, OK, OK],
    },
    { Vendor: [made] },
  );
  await later(16, create);
  expect(g.outcomes().map(({ key, result, settled_by }) => [key, result, settled_by])).toEqual([
    [answer.key, 'unknown', null],
    [answer.key, 'sent', 'read'],
    [own, 'sent', null],
  ]);
  expect(rig.posts().map(qboPath)).toEqual(['vendor', 'vendor']);
});
