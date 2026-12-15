// Sanctuary Computer (quickbooks-mcp-444): a create's query that meets the guard's limit (spec "The loop", A1.8): that create and every
// later one wait for a later call, updates still settle, and the call sends its own write. Nothing else thrown passes for "wait".
import { expect, it, jest } from '@jest/globals';
import { readFileSync } from 'fs';
import { fakePath } from '../../../helpers/server.js';
import { canonicalJson, sha256Hex } from '../../../../src/write/canonical.js';
import type { GeneralAttempt } from '../../../../src/write/general-receipt.js';
import { GuardRefusedError } from '../../../../src/http-guard.js';
import { generalCall, generalWorld, intentOk, qboPath, STAMP_NOW, writeRig } from '../../write-rig.js';
import { MINUTE, OK, settling, unanswered } from './settle-rig.js';

jest.setTimeout(60000);
const rig = writeRig();
const fixtureOf = (name: string) => JSON.parse(readFileSync(fakePath(`general/tool-results/qbo_write/${name}.json`), 'utf8'));

/** A payee fill of purchase 6101 at SyncToken 5, 20 minutes old: the books hold it unchanged, so it settles failed. */
const update: GeneralAttempt = {
  intent: {
    v: '1.4',
    kind: 'intent',
    family: 'general',
    key: 'quickbooks-write:garden3d:g:purchase:6101:5:1',
    n: 1,
    at: new Date(STAMP_NOW - 20 * MINUTE).toISOString(),
    company: 'garden3d',
    entity: 'Purchase',
    op: 'update',
    id: '6101',
    sync_token: '5',
    fields: ['EntityRef'],
    before: {},
    after: { EntityRef: { value: '5101', type: 'Vendor' } },
    digests: { EntityRef: sha256Hex(canonicalJson({ value: '5101', type: 'Vendor' })) },
    reason: 'r',
    undo_of: null,
  },
  result: 'unknown',
  id_after: null,
  sync_token_after: null,
  settled_by: null,
};
const creates = [unanswered('vendor-create', { n: 1, minutes: 40 }), unanswered('vendor-create', { n: 2, minutes: 30 })];
/** A full page of vendors no create made, for every statement. */
const PAGE = { QueryResponse: { Vendor: Array.from({ length: 1000 }, (_, i) => ({ Id: String(9000 + i), SyncToken: '0', DisplayName: `Other ${i}` })) } };

it('the limit leaves both creates pending, the update after them settles, and the call sends its own write (A1.8)', async () => {
  const next = generalCall('class-create').params;
  const g = generalWorld(rig, { pending: [{ answer: { ok: true, intents: [...creates, update] } }], intent: [intentOk(next)], outcome: [OK, OK] });
  g.stores();
  g.set({ onQuery: (() => PAGE) as any });
  expect(await g.call(next)).toEqual(fixtureOf('class-create-sent'));
  // The guard's 20, all the first create's pages; the second create asks nothing.
  expect(g.gets().filter((path) => path === 'query')).toHaveLength(20);
  expect(g.cmds()).toEqual(['pending', 'outcome', 'intent', 'outcome']);
  expect(g.outcomes().map(({ key, result }) => [key, result])).toEqual([
    [update.intent.key, 'failed'],
    ['quickbooks-write:garden3d:g:class:new:0:1', 'sent'],
  ]);
  expect(rig.posts().map(qboPath)).toEqual(['class']);
});

it('a create after the limit waits though it needs no query: no outcome for it', async () => {
  const { TxnDate: _date, ...bare } = generalCall('purchase-create').params.record as Record<string, unknown>;
  const { entity: _entity, ...body } = bare;
  // Too bare to tell its record: settled alone it is unsettled, with no query.
  const later = unanswered('Purchase', { body, n: 1, minutes: 35 });
  // Its lookup is there to answer, so only the wait keeps it from being recorded.
  const s = await settling(rig, [creates[0], later, update], { lookup: [{ answer: { ok: true, ...later } }], outcome: [OK, OK] });
  s.w.onQuery = (() => PAGE) as any;
  expect(await s.run()).toEqual({ ok: true, off: false, tail: undefined });
  expect(s.outcomes().map(({ key }) => key)).toEqual([update.intent.key]);
});

it('the limit met with nothing asked after it: the call holds no failure of it (T3-4)', async () => {
  // A later read would clear it anyway, so the create is alone.
  const s = await settling(rig, [creates[0]], { outcome: [OK] });
  s.w.onQuery = (() => PAGE) as any;
  expect(await s.run()).toEqual({ ok: true, off: false, tail: undefined });
  expect([s.outcomes(), s.failure()]).toEqual([[], null]);
});

it('another refusal of the guard is no limit: it goes on up, and nothing is recorded (T3-5)', async () => {
  const refused = new GuardRefusedError('general-query');
  let reads = 0;
  let armed = false;
  // Thrown where the create's settle reads the clock, inside the limit's catch.
  const s = await settling(rig, [creates[0], update], { outcome: [OK] }, {
    wall: () => {
      if (armed && ++reads === 2) throw refused;
      return STAMP_NOW;
    },
  });
  armed = true;
  await expect(s.run()).rejects.toBe(refused);
  expect(s.outcomes()).toEqual([]);
});

it('anything else thrown in a create settle goes on up, and nothing is recorded', async () => {
  const boom = new Error('the clock broke');
  let reads = 0;
  let armed = false;
  const s = await settling(rig, [creates[0], update], { outcome: [OK] }, {
    // The loop's age check reads it first; the create's settle reads it second.
    wall: () => {
      if (armed && ++reads === 2) throw boom;
      return STAMP_NOW;
    },
  });
  armed = true;
  await expect(s.run()).rejects.toBe(boom);
  expect(s.outcomes()).toEqual([]);
});
