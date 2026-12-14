// Sanctuary Computer (quickbooks-mcp-433): a create with no answer (spec D11, A4.5): it is recorded unknown, and no later call sends it again.
// Until 444 settles creates, it stays pending.
import { expect, it, jest } from '@jest/globals';
import { readFileSync, writeFileSync } from 'fs';
import { fakePath } from '../../helpers/server.js';
import { generalCall, generalWorld, intentOk, qboPath, STAMP_NOW, writeRig } from '../write-rig.js';
import { generalVector } from './receipt-rig.js';

jest.setTimeout(30000);
const rig = writeRig();
const fixtureOf = (name: string) => JSON.parse(readFileSync(fakePath(`general/tool-results/qbo_write/${name}.json`), 'utf8'));

it('a later call leaves it pending, reads nothing for it, and sends only its own write', async () => {
  const create = generalCall('vendor-create').params;
  const next = generalCall('class-create').params;
  const { request, answer } = generalVector('intent-create-ok.json');
  const { cmd: _cmd, ...asked } = request;
  const at = new Date(STAMP_NOW).toISOString();
  const pending = { intent: { v: '1.4', kind: 'intent', ...asked, key: answer.key, n: 1, at }, result: 'unknown', id_after: null, sync_token_after: null, settled_by: null };
  const OK = { answer: { ok: true, notion: true } };
  const g = generalWorld(rig, { pending: ['pending-empty.json', { answer: { ok: true, intents: [pending] } }], intent: [intentOk(create), intentOk(next)], outcome: [OK, OK] });
  g.stores();
  let now = STAMP_NOW;
  await g.start({ wall: () => now });

  rig.fail = (call) => (call.method === 'POST' ? 'timeout' : undefined);
  expect(await g.call(create)).toEqual(fixtureOf('unknown'));
  expect(g.outcomes()).toMatchObject([{ key: answer.key, result: 'unknown' }]);

  rig.fail = () => undefined;
  now += 11 * 60_000;
  writeFileSync(g.stampPath, JSON.stringify({ ...JSON.parse(readFileSync(g.stampPath, 'utf8')), at: new Date(now).toISOString() }));
  const reads = g.gets().length;
  expect(await g.call(next)).toEqual(fixtureOf('class-create-sent'));
  expect(g.outcomes().map(({ key }) => key)).toEqual([answer.key, 'quickbooks-write:garden3d:g:class:new:0:1']);
  expect(g.gets().slice(reads)).toEqual(['preferences', 'class']);
  expect(rig.posts().map(qboPath)).toEqual(['vendor', 'class']);
});
