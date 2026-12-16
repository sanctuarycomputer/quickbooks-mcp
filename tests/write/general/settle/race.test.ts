// Sanctuary Computer (quickbooks-mcp-444): two settlers of one unanswered reversal at once (spec "Why step 6 is enough", A1.7; 437 final
// FB1), against a receipt command that keeps a ledger. The second's `created` waits until the first has recorded, so it sees the record
// held, finds none left and would record `failed`; its look-up of its own attempt stops that. The ledger ends with one `sent`.
import { afterEach, expect, it, jest } from '@jest/globals';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { settlePending, turnOffBoth } from '../../../../src/write/general/settle.js';
import { contractEntity, generalCall, STAMP_NOW, world, writeRig } from '../../write-rig.js';
import { madeBooks, madeRecord, MINUTE, unanswered } from './settle-rig.js';

jest.setTimeout(30000);
const rig = writeRig();
const LEDGER_CMD = fileURLToPath(new URL('./ledger-cmd.mjs', import.meta.url));
let dir: string | undefined;
afterEach(() => {
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

it('one sent, and the undo still stands (A1.7)', async () => {
  dir = mkdtempSync(join(tmpdir(), 'qbo-444-race-'));
  const ledger = join(dir, 'ledger.jsonl');
  const log = join(dir, 'log.jsonl');
  const scriptPath = join(dir, 'script.json');
  // The Purchase a create made, sent; and its reversal by a Journal Entry, its answer lost 20 minutes ago.
  const original = unanswered('purchase-create', { minutes: 60 }).intent;
  const reversal = unanswered('journalentry-create', { op: 'reverse', undo_of: original.key });
  const lines = [
    original,
    { v: '1.4', kind: 'outcome', family: 'general', key: original.key, m: 1, at: original.at, result: 'sent', id_after: '6101', sync_token_after: '0', settled_by: null, diff: null, error: null, note: null },
    reversal.intent,
    { v: '1.4', kind: 'outcome', family: 'general', key: reversal.intent.key, m: 1, at: reversal.intent.at, result: 'unknown', id_after: null, sync_token_after: null, settled_by: null, diff: null, error: null, note: null },
  ];
  writeFileSync(ledger, lines.map((line) => `${JSON.stringify(line)}\n`).join(''));
  writeFileSync(log, '');
  writeFileSync(scriptPath, JSON.stringify({ ledger, log, hold: true, holdKey: reversal.intent.key }));

  const w = world(rig);
  w.env.QBO_WRITE_RECEIPT_CMD = `${process.execPath} ${LEDGER_CMD} ${scriptPath}`;
  const body = generalCall('journalentry-create').params.record as Record<string, any>;
  const { entity: _entity, ...made } = body;
  w.onQuery = madeBooks({ JournalEntry: [madeRecord(made, '6402', new Date(STAMP_NOW - 19 * MINUTE).toISOString())] }).onQuery as any;
  const { mode, runtime } = await w.start({ wall: () => STAMP_NOW });
  const ctx = {
    company: 'garden3d',
    door: { cfg: runtime.cfg, kit: mode.kit },
    wall: mode.kit.wall,
    entities: new Map([contractEntity('JournalEntry')].map((def) => [def.entity, def])),
    turnOffBoth: () => turnOffBoth(mode.sw, mode.kit, runtime.cfg),
  };
  const settle = () => rig.inCall(() => mode.inGeneral(() => settlePending(ctx)));
  expect(await Promise.all([settle(), settle()])).toEqual([
    { ok: true, off: false, tail: undefined },
    { ok: true, off: false, tail: undefined },
  ]);

  const asked = readFileSync(log, 'utf8').split('\n').filter((line) => line !== '').map((line) => JSON.parse(line));
  const created = asked.filter(({ cmd }) => cmd === 'created');
  expect(created).toHaveLength(2);
  // The second settler saw the record held: step 6, not an answer gone wrong, kept it from recording (T3-7).
  expect(asked.filter(({ answered }) => answered === 'created').map(({ answer }) => answer)).toEqual([
    { ok: true, created: false, settled_by: null },
    { ok: true, created: true, settled_by: 'read' },
  ]);
  const outcomes = readFileSync(ledger, 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line))
    .filter(({ kind, key }) => kind === 'outcome' && key === reversal.intent.key);
  expect(outcomes.map(({ result, id_after, settled_by }) => [result, id_after, settled_by])).toEqual([
    ['unknown', null, null],
    ['sent', '6402', 'read'],
  ]);

  // Asked of the same command afterwards: the second settler's `created` saw it held, and the undo stands.
  const ask = async (request: object) => {
    const { execFileSync } = await import('child_process');
    return JSON.parse(execFileSync(process.execPath, [LEDGER_CMD, scriptPath], { input: JSON.stringify({ company: 'garden3d', family: 'general', ...request }) }).toString());
  };
  expect(await ask({ cmd: 'created', entity: 'JournalEntry', id: '6402' })).toEqual({ ok: true, created: true, settled_by: 'read' });
  expect(await ask({ cmd: 'undone', key: original.key })).toEqual({ ok: true, undone: true });
});
