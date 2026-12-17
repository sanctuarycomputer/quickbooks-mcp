// Sanctuary Computer (quickbooks-mcp-298): `qbo_write_check`'s settling, each run in a fresh write server process (spec D9, A1.1-A1.7 and A1.2b):
// dist/index.js spawned under the stub-books preload, the ledger-backed fake receipt command run from it, the ledger file the only state
// between runs, the server's own wall clock real, and every `at` and the sweep stamp written from the test's clock.
import { afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { assertFreshBuild } from '../e2e/helpers.js';
import { companyInfos, fakePath } from '../helpers/server.js';
import { qboOf, runInProcess, type Books, type ProcessRun } from './check-process.js';
import { byId, fixture, type Json } from './derive.js';
import { ledgerFake } from './receipt-ledger.js';
import { vector } from './receipt-fake.js';

jest.setTimeout(120000);
beforeAll(() => assertFreshBuild());

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const json = (rel: string) => JSON.parse(readFileSync(fakePath(rel), 'utf8'));
const expected = (name: string): Json => {
  const { isError, content } = json(`tool-results/qbo_write_check/${name}`);
  return isError === undefined ? { content } : { content, isError };
};
const iso = (msAgo: number): string => new Date(Date.now() - msAgo).toISOString();
const MIN = 60_000;
const keyOf = (id: string, token: string, n = 1): string => `quickbooks-write:garden3d:purchase:${id}:${token}:${n}`;

/** The switch file and a sweep stamp a minute old by the real clock, in a temp directory. */
function disk() {
  const dir = mkdtempSync(join(tmpdir(), 'qbo-check-settle-'));
  dirs.push(dir);
  const switchPath = join(dir, 'write-enabled');
  writeFileSync(switchPath, '');
  const stampPath = join(dir, 'job-sweep.json');
  writeFileSync(stampPath, JSON.stringify({ v: 1, at: iso(MIN), clean: true, jobs: 7 }));
  return { switchPath, stampPath };
}

/** 297's books with its Purchase query: preferences, purchase 1001, the accounts and classes, each company's companyinfo. */
function books(): Books & { qbo: Record<string, unknown> } {
  const qbo: Record<string, unknown> = {
    preferences: fixture('preferences/book-close-date.json'),
    'query:Purchase': fixture('query/purchase-newest-20.json'),
    'query:Vendor': { QueryResponse: {} },
    'purchase/1001': fixture('fetched/purchase-1001.json'),
  };
  for (const [id, body] of byId('accounts')) qbo[`account/${id}`] = body;
  for (const [id, body] of byId('classes')) qbo[`class/${id}`] = body;
  for (const [realm, info] of Object.entries(companyInfos())) qbo[`companyinfo/${realm}`] = { CompanyInfo: info, time: '2026-11-18T00:00:00.000Z' };
  return { qbo };
}

/**
 * An attempt's ledger lines, from pending-unknown.json's ledger: its intent (and notion line) at `intentAgo`, and, unless `outcome` is
 * undefined, an outcome line `m` 1 (and its notion line) `outcome.ago` old with its result.
 */
function attempt(id: string, token: string, n: number, intentAgo: number, outcome?: { ago: number; result: 'unknown' | 'sent'; after?: string }): Json[] {
  const [intent, notion0, out, notion1] = vector('pending-unknown.json').ledger as Json[];
  const key = keyOf(id, token, n);
  const lines: Json[] = [
    { ...intent, key, n, id, sync_token: token, at: iso(intentAgo) },
    { ...notion0, key, at: iso(intentAgo) },
  ];
  if (outcome !== undefined) {
    const at = iso(outcome.ago);
    lines.push({ ...out, key, at, result: outcome.result, sync_token_after: outcome.after ?? null }, { ...notion1, key, at });
  }
  return lines;
}

/** One write check in a fresh server over the fake's ledger. */
function run(fake: ReturnType<typeof ledgerFake>, b: Books, w: ReturnType<typeof disk>, args: Json = json('tool-calls/qbo_write_check.json'), more: { killWhen?: () => boolean } = {}): Promise<ProcessRun> {
  return runInProcess({
    env: { QBO_WRITE_RECEIPT_CMD: fake.cmd, QBO_WRITE_SWITCH: w.switchPath, QBO_WRITE_LEDGER: fake.ledger, QBO_WRITE_SWEEP_STAMP: w.stampPath },
    books: b,
    tool: 'qbo_write_check',
    args,
    ...more,
  });
}
const okWith = (settled: Json[]): Json => ({ content: [{ type: 'text', text: JSON.stringify({ result: 'ok', note: null, settled }) }] });
const transactionGets = (r: ProcessRun, id: string): number => r.calls.map(qboOf).filter((q) => q === `GET purchase/${id}`).length;
const cmds = (fake: ReturnType<typeof ledgerFake>): string[] => fake.requests().map((q: any) => (q.family === undefined ? q.cmd : `${q.family} ${q.cmd}`));
const newLines = (fake: ReturnType<typeof ledgerFake>, before: number) => fake.lines().slice(before);
/** The fake's ledger holds categorize's lines only, whatever family is asked for: the general `pending` is told there are none. */
const NO_GENERAL = { answer: { ok: true, intents: [] } };
const DELETED = { answer: { status: 400, body: fixture('faults/get-deleted.json') } };

describe('A1.1-A1.7: settling, each run in a fresh process from the ledger alone (D9)', () => {
  it('A1.1: one settled sent: the entry named, exactly one outcome line (m 2, sent, "4") with the command’s notion line; no POST', async () => {
    const w = disk();
    const fake = ledgerFake(attempt('1001', '3', 1, 11 * MIN, { ago: 11 * MIN, result: 'unknown' }), { now: iso(0) });
    const b = books();
    b.qbo['purchase/1001'] = fixture('fetched/purchase-1001-after.json');
    const before = fake.lines().length;
    const r = await run(fake, b, w);
    expect(r.result).toEqual(okWith([{ receipt: keyOf('1001', '3'), outcome: 'sent', notes: [] }]));
    const added = newLines(fake, before);
    expect(added.map((l) => [l.kind, l.key, l.m])).toEqual([
      ['outcome', keyOf('1001', '3'), 2],
      ['notion', keyOf('1001', '3'), 2],
    ]);
    expect([added[0].result, added[0].sync_token_after]).toEqual(['sent', '4']);
    expect(r.calls.filter((c) => c.method === 'POST')).toEqual([]);
  });

  it('A1.2: one superseded failed: the later intent sent on the same SyncToken; no refetch before the subject’s own fetch', async () => {
    const w = disk();
    const lines = [...attempt('1001', '3', 1, 20 * MIN, { ago: 19 * MIN, result: 'unknown' }), ...attempt('1001', '3', 2, 15 * MIN, { ago: 14 * MIN, result: 'sent', after: '4' })];
    const fake = ledgerFake(lines, { now: iso(0) });
    const before = fake.lines().length;
    const r = await run(fake, books(), w);
    expect(r.result).toEqual(okWith([{ receipt: keyOf('1001', '3', 1), outcome: 'failed', notes: [] }]));
    expect(newLines(fake, before).filter((l) => l.kind === 'outcome').map((l) => [l.key, l.result])).toEqual([[keyOf('1001', '3', 1), 'failed']]);
    // The subject's own fetch only.
    expect(transactionGets(r, '1001')).toBe(1);
  });

  it('A1.2b: two due attempts on one SyncToken: the outcome requests in order (…:1 sent, then …:2 failed), one refetch before the subject’s fetch', async () => {
    const w = disk();
    const lines = [...attempt('1001', '3', 1, 20 * MIN, { ago: 19 * MIN, result: 'unknown' }), ...attempt('1001', '3', 2, 15 * MIN, { ago: 14 * MIN, result: 'unknown' })];
    const fake = ledgerFake(lines, { now: iso(0) });
    const b = books();
    b.qbo['purchase/1001'] = fixture('fetched/purchase-1001-after.json');
    const r = await run(fake, b, w);
    expect(r.result).toEqual(okWith([
      { receipt: keyOf('1001', '3', 1), outcome: 'sent', notes: [] },
      { receipt: keyOf('1001', '3', 2), outcome: 'failed', notes: [] },
    ]));
    expect(fake.requests().filter((q: any) => q.cmd === 'outcome').map((q: any) => [q.key, q.result])).toEqual([
      [keyOf('1001', '3', 1), 'sent'],
      [keyOf('1001', '3', 2), 'failed'],
    ]);
    expect(transactionGets(r, '1001')).toBe(2);
  });

  it('A1.2b: the older settling unsettled leaves the newer refetched and settled by itself (two refetches, both unsettled)', async () => {
    const w = disk();
    const lines = [...attempt('1001', '3', 1, 20 * MIN, { ago: 19 * MIN, result: 'unknown' }), ...attempt('1001', '3', 2, 15 * MIN, { ago: 14 * MIN, result: 'unknown' })];
    const fake = ledgerFake(lines, { now: iso(0) });
    const b = books();
    const moved = fixture('fetched/purchase-1001.json');
    moved.Purchase.SyncToken = '4';
    b.qbo['purchase/1001'] = moved;
    const r = await run(fake, b, w);
    expect(r.result).toEqual(okWith([
      { receipt: keyOf('1001', '3', 1), outcome: 'unsettled', notes: [] },
      { receipt: keyOf('1001', '3', 2), outcome: 'unsettled', notes: [] },
    ]));
    expect(transactionGets(r, '1001')).toBe(3);
  });

  it('A1.3: one unsettled: the refetch at SyncToken 4 with line 1 still on account 77', async () => {
    const w = disk();
    const fake = ledgerFake(attempt('1001', '3', 1, 11 * MIN, { ago: 11 * MIN, result: 'unknown' }), { now: iso(0) });
    const b = books();
    const moved = fixture('fetched/purchase-1001.json');
    moved.Purchase.SyncToken = '4';
    b.qbo['purchase/1001'] = moved;
    const r = await run(fake, b, w);
    expect(r.result).toEqual(okWith([{ receipt: keyOf('1001', '3'), outcome: 'unsettled', notes: [] }]));
  });

  it('A1.4: one deleted: the refetch answers Fault 610 → unsettled, notes ["deleted"], its outcome line noted deleted', async () => {
    const w = disk();
    const fake = ledgerFake(attempt('9001', '3', 1, 11 * MIN, { ago: 11 * MIN, result: 'unknown' }), { now: iso(0) });
    const b = books();
    b.qbo['purchase/9001'] = DELETED;
    const before = fake.lines().length;
    const r = await run(fake, b, w);
    expect(r.result).toEqual(okWith([{ receipt: keyOf('9001', '3'), outcome: 'unsettled', notes: ['deleted'] }]));
    expect(newLines(fake, before).filter((l) => l.kind === 'outcome').map((l) => [l.result, l.note])).toEqual([['unsettled', 'deleted']]);
  });

  it('A1.5: a call-limit cut keeps what it recorded; a fresh process settles only the third, each attempt settled once', async () => {
    const w = disk();
    const lines = [...attempt('1001', '3', 1, 13 * MIN), ...attempt('1005', '5', 1, 12 * MIN), ...attempt('1006', '6', 1, 11 * MIN)];
    const b = books();
    b.qbo['purchase/1005'] = DELETED;
    b.qbo['purchase/1006'] = DELETED;
    const held = ledgerFake(lines, { now: iso(0), holdOutcome: 2 });
    const cut = await run(held, b, w, undefined, { killWhen: () => held.heldPid() !== null });
    expect([cut.killedBy, cut.result]).toEqual(['killWhen', undefined]);
    // The held fake, ended as the call's limit would end it.
    try {
      process.kill(held.heldPid()!, 'SIGKILL');
    } catch {
      // Already gone.
    }
    const outcomesAfterCut = held.lines().filter((l) => l.kind === 'outcome');
    expect(outcomesAfterCut.map((l) => [l.key, l.m])).toEqual([
      [keyOf('1001', '3'), 1],
      [keyOf('1005', '5'), 1],
    ]);
    // A fresh process over the same ledger.
    const fresh = ledgerFake(held.lines(), { now: iso(0) });
    const second = await run(fresh, b, w);
    expect(second.result).toEqual(okWith([{ receipt: keyOf('1006', '6'), outcome: 'unsettled', notes: ['deleted'] }]));
    expect(transactionGets(second, '1005')).toBe(0);
    const settled = fresh.lines().filter((l) => l.kind === 'outcome').map((l) => l.key);
    expect(settled).toEqual([keyOf('1001', '3'), keyOf('1005', '5'), keyOf('1006', '6')]);
  });

  it('A1.6: a refetch failing gives write:unknown (unknown.json whole), no entry, the ledger byte for byte as before', async () => {
    const w = disk();
    const fake = ledgerFake(attempt('1001', '3', 1, 11 * MIN, { ago: 11 * MIN, result: 'unknown' }), { now: iso(0), answers: { pending: [null, NO_GENERAL] } });
    const b = books();
    b.qbo['purchase/1001'] = [{ answer: { status: 500, body: {} } }, fixture('fetched/purchase-1001.json')];
    const text = readFileSync(fake.ledger, 'utf8');
    const r = await run(fake, b, w);
    expect(r.result).toEqual(expected('unknown.json'));
    expect(readFileSync(fake.ledger, 'utf8')).toBe(text);
    expect(cmds(fake)).toEqual(['pending', 'general pending', 'ping']);
  });

  it('A1.7: settle false records nothing: ok with settled [], ping and no pending or outcome, the ledger byte for byte as before', async () => {
    const w = disk();
    const fake = ledgerFake(attempt('1001', '3', 1, 11 * MIN, { ago: 11 * MIN, result: 'unknown' }), { now: iso(0) });
    const b = books();
    b.qbo['purchase/1001'] = fixture('fetched/purchase-1001-after.json');
    const text = readFileSync(fake.ledger, 'utf8');
    const r = await run(fake, b, w, json('tool-calls/qbo_write_check-dry-run.json'));
    expect(r.result).toEqual(expected('ok.json'));
    expect(cmds(fake)).toEqual(['ping']);
    expect(readFileSync(fake.ledger, 'utf8')).toBe(text);
  });
});
