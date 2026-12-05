// Sanctuary Computer (quickbooks-mcp-298): spec A1.13, the ledger fake against 292's receipt-cmd/ vectors: for each `pending-*.json` vector
// whose answer is ok, the fake run on its ledger with its request answers exactly its answer; `outcome` appends one valid line at the next
// `m`; a scripted step answers in place of the rule; the marked hold writes its marker and never answers.
import { describe, expect, it, jest } from '@jest/globals';
import { spawn, spawnSync } from 'child_process';
import { readdirSync } from 'fs';
import { fileURLToPath } from 'url';
import { ledgerFake } from './receipt-ledger.js';
import { vector } from './receipt-fake.js';

jest.setTimeout(30000);
const VECTORS = fileURLToPath(new URL('../fakes/receipt-cmd/', import.meta.url));
const OK_PENDING = readdirSync(VECTORS).filter((n) => n.startsWith('pending-') && vector(n).answer.ok === true).sort();
const KEY = 'quickbooks-write:garden3d:purchase:1001:3:1';

/** One run of the fake with `request` on stdin; its answer parsed. */
function ask(fake: ReturnType<typeof ledgerFake>, request: unknown): unknown {
  const r = spawnSync(fake.argv[0], fake.argv.slice(1), { input: JSON.stringify(request), env: { ...process.env, ...fake.env } });
  expect(r.status).toBe(0);
  return JSON.parse(r.stdout.toString('utf8'));
}

describe('A1.13: pending, by the real reading rules', () => {
  it('there are eleven ok vectors, the superseded ones among them', () => {
    expect(OK_PENDING).toHaveLength(11);
    expect(OK_PENDING).toEqual(expect.arrayContaining(['pending-superseded-same-token.json', 'pending-superseded-later-intent.json', 'pending-five.json']));
  });
  it.each(OK_PENDING)('%s: the fake on its ledger answers exactly its answer', (name) => {
    const v = vector(name);
    const fake = ledgerFake(v.ledger, { now: v.now });
    expect(JSON.stringify(ask(fake, v.request))).toBe(JSON.stringify(v.answer));
  });
  it('the superseded pairs, each its own assertion (the red a null-only rule fails)', () => {
    const same = vector('pending-superseded-same-token.json');
    expect((ask(ledgerFake(same.ledger), same.request) as any).intents[0]).toMatchObject({ superseded_ahead: 0 });
    const later = vector('pending-superseded-later-intent.json');
    expect((ask(ledgerFake(later.ledger), later.request) as any).intents[0]).toMatchObject({ superseded_ahead: 1 });
  });
  it('no ledger file reads as empty; a torn last line is a malformed ledger, as the real command reads them', () => {
    expect(ask(ledgerFake(), { cmd: 'pending', company: 'garden3d' })).toEqual({ ok: true, intents: [] });
    const v = vector('pending-ledger-malformed.json');
    const torn = v.ledger.map((l: unknown) => `${JSON.stringify(l)}\n`).join('') + v.ledger_raw_tail;
    expect(ask(ledgerFake(torn), v.request)).toEqual({ ok: false, reason: 'failed', cause: 'ledger' });
  });
  it('more than five open attempts: the oldest five (pending-five.json holds six; a seventh, older than all, comes first)', () => {
    const five = vector('pending-five.json');
    const intents = five.ledger.filter((l: any) => l.kind === 'intent');
    expect(intents).toHaveLength(6);
    const oldest = { ...intents[0], key: intents[0].key.replace(':7000:', ':7006:'), id: '7006', at: '2026-11-18T13:59:00.000Z' };
    const got = ask(ledgerFake([...five.ledger, oldest]), five.request) as any;
    expect(got.intents.map((e: any) => e.key)).toEqual([oldest.key, ...five.answer.intents.slice(0, 4).map((e: any) => e.key)]);
  });
});

describe('outcome, ping, scripted steps and refusals', () => {
  const unknown = () => vector('pending-unknown.json');
  const outcome = (over: Record<string, unknown> = {}) => ({ cmd: 'outcome', key: KEY, result: 'sent', sync_token_after: '4', diff: null, error: null, note: null, ...over });

  it('outcome appends its line at the next m, then its notion line, and answers notion true', () => {
    const fake = ledgerFake(unknown().ledger, { now: '2026-11-18T15:05:00.000Z' });
    expect(ask(fake, outcome())).toEqual({ ok: true, notion: true });
    const added = fake.lines().slice(unknown().ledger.length);
    expect(added).toEqual([
      { v: '1.1', kind: 'outcome', key: KEY, m: 2, at: '2026-11-18T15:05:00.000Z', result: 'sent', sync_token_after: '4', diff: null, error: null, note: null },
      { v: '1.1', kind: 'notion', key: KEY, m: 2, at: '2026-11-18T15:05:00.000Z' },
    ]);
    // Settled now: pending no longer lists it.
    expect(ask(fake, { cmd: 'pending', company: 'garden3d' })).toEqual({ ok: true, intents: [] });
  });
  it.each(['outcome-unknown-key.json', 'outcome-id-mismatch-m2.json'])('%s: the fake on its ledger answers exactly its answer and appends nothing', (name) => {
    const v = vector(name);
    const fake = ledgerFake(v.ledger, { now: v.now });
    expect(JSON.stringify(ask(fake, v.request))).toBe(JSON.stringify(v.answer));
    expect(v.answer).toEqual({ ok: false, reason: 'bad-request', cause: 'bad-request' });
    expect(fake.lines()).toHaveLength(v.ledger.length);
  });
  it('an outcome off its shape is bad-request and appends nothing; intent and lookup, never sent by the check, answer failed', () => {
    const fake = ledgerFake(unknown().ledger);
    expect(ask(fake, outcome({ result: 'maybe' }))).toEqual({ ok: false, reason: 'bad-request', cause: 'bad-request' });
    expect(ask(fake, { cmd: 'lookup', key: KEY })).toEqual({ ok: false, reason: 'failed', cause: 'ledger' });
    expect(fake.lines()).toHaveLength(unknown().ledger.length);
  });
  it.each([
    ['a last line without its LF, however valid', (text: string) => text.slice(0, -1)],
    ['a line valid JSON but not a ledger line', (text: string) => `${text}{"v":"1.1","kind":"outcome"}\n`],
    ['a second intent with one key', (text: string) => `${text}${text.split('\n')[0]}\n`],
  ])('the real readLedger refuses %s: pending and ping answer the ledger failure', (_label, edit) => {
    const text = unknown().ledger.map((l: unknown) => `${JSON.stringify(l)}\n`).join('');
    const fake = ledgerFake(edit(text));
    expect(ask(fake, { cmd: 'pending', company: 'garden3d' })).toEqual({ ok: false, reason: 'failed', cause: 'ledger' });
    expect(ask(fake, { cmd: 'ping' })).toEqual({ ok: false, reason: 'failed', cause: 'ledger' });
    // The same text, as written, reads.
    expect((ask(ledgerFake(text), { cmd: 'pending', company: 'garden3d' }) as any).ok).toBe(true);
  });
  it('ping answers ok on a readable ledger, not ok on a malformed one', () => {
    expect(ask(ledgerFake(), { cmd: 'ping' })).toEqual({ ok: true });
    expect(ask(ledgerFake('{not json\n'), { cmd: 'ping' })).toEqual({ ok: false, reason: 'failed', cause: 'ledger' });
  });
  it('a refused run uses no step: a pending with no company is refused, the next pending takes step 1', () => {
    const given = { ok: true, intents: [] as unknown[], marker: 1 };
    const fake = ledgerFake([], { answers: { pending: [{ answer: given }] } });
    expect(ask(fake, { cmd: 'pending' })).toEqual({ ok: false, reason: 'bad-request', cause: 'bad-request' });
    expect(ask(fake, { cmd: 'pending', company: 'garden3d' })).toEqual(given);
    expect(ask(fake, { cmd: 'pending', company: 'garden3d' })).toEqual({ ok: true, intents: [] });
  });
  it('a scripted step answers its run, null runs the rule', () => {
    const failed = { ok: false, reason: 'failed', cause: 'notion' };
    const fake = ledgerFake([], { answers: { ping: [null, { answer: failed }], pending: [{ answer: { ok: false, reason: 'failed', cause: 'ledger' } }] } });
    expect(ask(fake, { cmd: 'ping', extra: 1 })).toEqual({ ok: true });
    expect(ask(fake, { cmd: 'nope' })).toEqual({ ok: false, reason: 'bad-request', cause: 'bad-request' });
    expect(ask(fake, { cmd: 'ping' })).toEqual(failed);
    expect(ask(fake, { cmd: 'ping' })).toEqual({ ok: true });
    expect(ask(fake, { cmd: 'pending', company: 'garden3d' })).toEqual({ ok: false, reason: 'failed', cause: 'ledger' });
    expect(fake.requests().map((r: any) => r?.cmd)).toEqual(['ping', 'nope', 'ping', 'ping', 'pending']);
  });

  it('the marked hold appends its line, writes its pid to the marker, and answers nothing', async () => {
    const fake = ledgerFake(unknown().ledger, { holdOutcome: 1 });
    const child = spawn(fake.argv[0], fake.argv.slice(1), { env: { ...process.env, ...fake.env }, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stdin.end(JSON.stringify(outcome({ result: 'unknown', sync_token_after: null })));
    const deadline = Date.now() + 10000;
    while (fake.heldPid() === null && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
    expect(fake.heldPid()).toBe(child.pid);
    expect(fake.lines().filter((l) => l.kind === 'outcome')).toHaveLength(2);
    expect(fake.lines().at(-1)).toMatchObject({ kind: 'outcome', m: 2, result: 'unknown' });
    const closed = new Promise((r) => child.on('close', r));
    child.kill();
    await closed;
    expect(out).toBe('');
  });

  it('a held run left alone exits by itself after 15 s, still answering nothing', async () => {
    const fake = ledgerFake(unknown().ledger, { holdOutcome: 1 });
    const child = spawn(fake.argv[0], fake.argv.slice(1), { env: { ...process.env, ...fake.env }, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    const started = Date.now();
    const code = await new Promise((r) => {
      child.on('close', r);
      child.stdin.end(JSON.stringify(outcome({ result: 'unknown', sync_token_after: null })));
    });
    expect([code, out]).toEqual([0, '']);
    expect(Date.now() - started).toBeGreaterThanOrEqual(14_500);
  });
});
