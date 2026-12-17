// Sanctuary Computer (quickbooks-mcp-298): the spawned rig itself (spec D9, plan Task 2's smoke): a fresh write server process under the
// no-network and stub-books preloads lists the five tools, and answers a whole categorize call (the Stacks token GET, the QuickBooks GETs
// and the POST through the preload under the real guard and backstop, and 294's scripted receipt command run from the spawned server) with
// qbo_categorize_purchase/sent.json's result; nothing reaches a socket. The write check runs there too, asking the ledger fake `pending`
// and `ping` (an empty ledger): `ok` with the switch present, `write:disabled` with it absent.
import { afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { spawnSync } from 'child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { pathToFileURL } from 'url';
import { assertFreshBuild } from '../e2e/helpers.js';
import { companyInfos, fakePath, REALMS } from '../helpers/server.js';
import { writeMode } from '../../src/write/mode.js';
import { qboOf, runInProcess, type Books } from './check-process.js';
import { byId, fixture } from './derive.js';
import { ledgerFake } from './receipt-ledger.js';
import { receiptFake } from './receipt-fake.js';
import { NOTION_KEY } from './write-rig.js';

jest.setTimeout(90000);
beforeAll(() => assertFreshBuild());

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const json = (rel: string) => JSON.parse(readFileSync(fakePath(rel), 'utf8'));

/** A world on disk: the switch file (unless off), a sweep stamp a minute old by the real clock, the ledger's path. */
function disk(switchOn = true) {
  const dir = mkdtempSync(join(tmpdir(), 'qbo-check-world-'));
  dirs.push(dir);
  const switchPath = join(dir, 'write-enabled');
  if (switchOn) writeFileSync(switchPath, '');
  const stampPath = join(dir, 'job-sweep.json');
  writeFileSync(stampPath, JSON.stringify({ v: 1, at: new Date(Date.now() - 60_000).toISOString(), clean: true, jobs: 7 }));
  return { dir, switchPath, stampPath, ledger: join(dir, 'writes.jsonl') };
}

/** 297's books, as the in-process world's: preferences, purchase 1001, bill 2001, the accounts and classes, each company's companyinfo. */
function books(): Books & { qbo: Record<string, unknown> } {
  const qbo: Record<string, unknown> = {
    preferences: fixture('preferences/book-close-date.json'),
    'purchase/1001': fixture('fetched/purchase-1001.json'),
    'bill/2001': fixture('fetched/bill-2001.json'),
    'query:Vendor': { QueryResponse: { Vendor: [{ Id: '5101', SyncToken: '2', DisplayName: 'Fixture Vendor' }] } },
  };
  for (const [id, body] of byId('accounts')) qbo[`account/${id}`] = body;
  for (const [id, body] of byId('classes')) qbo[`class/${id}`] = body;
  for (const [realm, info] of Object.entries(companyInfos())) qbo[`companyinfo/${realm}`] = { CompanyInfo: info, time: '2026-11-18T00:00:00.000Z' };
  return { qbo };
}

describe('the spawned write server (D9)', () => {
  it('lists the five tools and answers a whole categorize call through the preload, the guard and the receipt command', async () => {
    const w = disk();
    const fake = receiptFake({ intent: ['intent-ok.json'], outcome: ['outcome-sent.json'] });
    const b = books();
    const sent = fixture('answers/update-sent.json');
    b.post = { answer: { status: sent.status, body: sent.body } };
    const r = await runInProcess({
      env: { QBO_WRITE_RECEIPT_CMD: fake.cmd, QBO_WRITE_SWITCH: w.switchPath, QBO_WRITE_LEDGER: w.ledger, QBO_WRITE_SWEEP_STAMP: w.stampPath, NOTION_API_KEY: NOTION_KEY },
      books: b,
      tool: 'qbo_categorize_purchase',
      args: json('tool-calls/qbo_categorize_purchase.json'),
      list: true,
    });
    expect(r.tools?.sort()).toEqual([...writeMode().listed].sort());
    const { isError, content } = json('tool-results/qbo_categorize_purchase/sent.json');
    expect(r.result).toEqual(isError === undefined ? { content } : { content, isError });
    const realm = REALMS.garden3d;
    expect(r.calls.filter((c) => c.hostname !== 'quickbooks.api.intuit.com').map((c) => [c.method, c.hostname, c.path])).toEqual([
      ['GET', '127.0.0.1', '/api/qbo/access_token?enterprise=garden3d'],
    ]);
    expect(r.calls.filter((c) => c.hostname === 'quickbooks.api.intuit.com').map(qboOf)).toEqual([
      `GET companyinfo/${realm}`,
      'GET purchase/1001',
      'GET preferences',
      'GET account/84',
      'GET class/12',
      'GET account/77',
      'POST purchase',
    ]);
    expect(fake.requests().map((q: any) => q.cmd)).toEqual(['intent', 'outcome']);
    expect(r.stdout).not.toContain('network-reached');
  });

  it.each([
    [true, 'ok.json'],
    [false, 'disabled.json'],
  ])('the write check in a spawned server, switch present %s, the ledger fake run from it → %s', async (switchOn, file) => {
    const w = disk(switchOn);
    const fake = ledgerFake();
    const b = books();
    b.qbo['query:Purchase'] = fixture('query/purchase-newest-20.json');
    const r = await runInProcess({
      env: { QBO_WRITE_RECEIPT_CMD: fake.cmd, QBO_WRITE_SWITCH: w.switchPath, QBO_WRITE_LEDGER: fake.ledger, QBO_WRITE_SWEEP_STAMP: w.stampPath },
      books: b,
      tool: 'qbo_write_check',
      args: json('tool-calls/qbo_write_check.json'),
    });
    const { isError, content } = json(`tool-results/qbo_write_check/${file}`);
    expect(r.result).toEqual(isError === undefined ? { content } : { content, isError });
    expect(r.calls.filter((c) => c.hostname === 'quickbooks.api.intuit.com').map(qboOf)).toEqual([
      `GET companyinfo/${REALMS.garden3d}`,
      'GET preferences',
      'GET query:Purchase',
      'GET purchase/1001',
      'GET preferences',
      'GET account/77',
      'GET account/84',
      'GET class/12',
      'GET query:Vendor',
    ]);
    expect(r.calls.some((c) => c.method === 'POST')).toBe(false);
    expect(fake.requests()).toEqual([{ cmd: 'pending', company: 'garden3d' }, { cmd: 'pending', company: 'garden3d', family: 'general' }, { cmd: 'ping' }]);
    expect(r.stdout).not.toContain('network-reached');
  });

  it('the books: a list is taken in turn and a whole answer given as it is (the second preferences read answers 500 → http-500)', async () => {
    const w = disk();
    const fake = ledgerFake();
    const b = books();
    b.qbo['query:Purchase'] = fixture('query/purchase-newest-20.json');
    b.qbo.preferences = [b.qbo.preferences, { answer: { status: 500, body: '{}' } }];
    const r = await runInProcess({
      env: { QBO_WRITE_RECEIPT_CMD: fake.cmd, QBO_WRITE_SWITCH: w.switchPath, QBO_WRITE_LEDGER: fake.ledger, QBO_WRITE_SWEEP_STAMP: w.stampPath },
      books: b,
      tool: 'qbo_write_check',
      args: json('tool-calls/qbo_write_check.json'),
    });
    expect(r.result).toEqual({ isError: true, content: [{ type: 'text', text: 'reason: http-500\n\nQuickBooks answered 500.' }] });
    expect(r.calls.filter((c) => c.path.includes('/preferences')).map((c) => c.status)).toEqual([200, 500]);
  });

  it('the books’ stacks entry answers the token GET (403 → stacks-auth); killWhen ends a server with SIGKILL', async () => {
    const w = disk();
    const fake = ledgerFake();
    const denied = json('stacks-token/403.json');
    const r = await runInProcess({
      env: { QBO_WRITE_RECEIPT_CMD: fake.cmd, QBO_WRITE_SWITCH: w.switchPath, QBO_WRITE_LEDGER: fake.ledger, QBO_WRITE_SWEEP_STAMP: w.stampPath },
      books: { ...books(), stacks: { garden3d: { answer: { status: denied.status, headers: denied.headers, body: denied.body } } } },
      tool: 'qbo_write_check',
      args: json('tool-calls/qbo_write_check.json'),
    });
    expect(r.result).toEqual({ isError: true, content: [{ type: 'text', text: "reason: stacks-auth\n\nStacks refused the server's key." }] });
    expect(r.calls.map((c) => c.hostname)).toEqual(['127.0.0.1']);
    const killed = await runInProcess({ env: {}, books: books(), tool: 'qbo_write_check', args: json('tool-calls/qbo_write_check.json'), killWhen: () => true });
    expect([killed.killedBy, killed.result]).toEqual(['killWhen', undefined]);
  });

  it('the preload alone: a POST with no post entry answers 500; a host neither Stacks nor QuickBooks fails the request (TB7)', () => {
    const w = disk();
    const booksPath = join(w.dir, 'books.json');
    const callsPath = join(w.dir, 'calls.jsonl');
    writeFileSync(booksPath, JSON.stringify({ qbo: {} }));
    writeFileSync(callsPath, '');
    const probe = [
      "import https from 'node:https';",
      'const go = (o, body) => new Promise((r) => {',
      "  const q = https.request(o, (res) => { res.resume(); res.on('end', () => r(res.statusCode)); });",
      "  q.on('error', (e) => r(e.code));",
      '  q.end(body);',
      '});',
      "const post = await go({ method: 'POST', hostname: 'quickbooks.api.intuit.com', path: '/v3/company/1/purchase' }, '{}');",
      "const other = await go({ method: 'GET', hostname: 'example.invalid', path: '/api/qbo/access_token?enterprise=garden3d' });",
      'process.stdout.write(JSON.stringify([post, other]));',
    ].join('\n');
    const preload = pathToFileURL(join(process.cwd(), 'tests', 'write', 'stub-books.mjs')).href;
    const r = spawnSync(process.execPath, ['--import', preload, '--input-type=module', '-e', probe], {
      env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot, STACKS_QBO_URL: 'https://stacks.invalid', QBO_TEST_BOOKS: booksPath, QBO_TEST_CALLS: callsPath },
      encoding: 'utf8',
    });
    expect([r.status, r.stdout]).toEqual([0, JSON.stringify([500, 'ECONNREFUSED'])]);
    const logged = readFileSync(callsPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(logged.map((c) => [c.method, c.hostname, c.status])).toEqual([
      ['POST', 'quickbooks.api.intuit.com', 500],
      ['GET', 'example.invalid', null],
    ]);
  });

  it('with no books for a path, the server answers QuickBooks’ 404 as a refusal of its own; nothing reaches a socket', async () => {
    const w = disk();
    const fake = receiptFake({ intent: ['intent-ok.json'] });
    const b = books();
    delete b.qbo['purchase/1001'];
    const r = await runInProcess({
      env: { QBO_WRITE_RECEIPT_CMD: fake.cmd, QBO_WRITE_SWITCH: w.switchPath, QBO_WRITE_LEDGER: w.ledger, QBO_WRITE_SWEEP_STAMP: w.stampPath },
      books: b,
      tool: 'qbo_categorize_purchase',
      args: json('tool-calls/qbo_categorize_purchase.json'),
    });
    expect(r.result?.isError).toBe(true);
    expect(r.result.content[0].text).toMatch(/^reason: write:not-found\n/);
    expect(r.calls.map((c) => c.status)).toContain(404);
    expect(fake.requests()).toEqual([]);
    expect(r.stdout).not.toContain('network-reached');
  });
});
