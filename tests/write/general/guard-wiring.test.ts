// Sanctuary Computer (quickbooks-mcp-432): the general rules through the real adapter, backstop and call store (src/http-guard.ts unchanged),
// against the stub network over the socket trap: what leaves, with what body, and how many queries. 433 registers the tools that use them.
import { describe, it, expect, beforeEach, afterEach, afterAll, jest } from '@jest/globals';
import { trapNetwork } from '../../fakes/no-network.js';
import { installStubNetwork, type StubAnswer, type StubCall } from '../../fakes/stub-network.js';
import { stacksFake } from '../../fakes/stacks-token.js';
import { fixtureToken, NOW, QBO_HOST, REALMS, testEnv } from '../../helpers/server.js';
import { guardedAxios, secureStart, type ExtraRules } from '../../../src/http-guard.js';
import { currentCall, runInCall, setCallToken } from '../../../src/clients/call-context.js';
import { loadConfig } from '../../../src/clients/config.js';
import { createRuntime, type Runtime } from '../../../src/clients/runtime.js';
import { sha256Hex } from '../../../src/write/canonical.js';
import { createRegistry, type Registry } from '../../../src/write/capability.js';
import { sendUpdate } from '../../../src/write/client.js';
import { decideGeneral } from '../../../src/write/general/guard.js';
import { checkGeneral, type CheckedGeneral } from '../../../src/write/pre-send.js';

const COMPANY = 'garden3d';
const ROOT = `https://${QBO_HOST}/v3/company/${REALMS[COMPANY]}`;
const RID = sha256Hex('quickbooks-write:garden3d:g:item:5501:3:1').slice(0, 40);
const ITEM = { company: COMPANY, entity: 'item' as const, op: 'update' as const, requestid: RID, clearing: false, body: { Id: '5501', SyncToken: '3', sparse: false, Name: 'café — 日本 🙂  ' } };
const QUERY = `operation=update&minorversion=75&requestid=${RID}&include=donotupdateaccountontxns`;

const trap = trapNetwork();
const stacks = stacksFake();
let answer: (call: StubCall) => StubAnswer = () => ({ status: 200 });
const net = installStubNetwork((call) => (call.hostname === QBO_HOST ? answer(call) : stacks.handler(call)));
const ax = guardedAxios();
let registry: Registry;
let runtime: Runtime;
let restoreStart: () => void;

beforeEach(() => {
  jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  answer = () => ({ status: 200 });
  registry = createRegistry({ now: () => 0 });
  const extraRules: ExtraRules = { decide: (request, context) => decideGeneral(request, context, { company: () => currentCall()?.company, registry }) };
  restoreStart = secureStart(testEnv() as NodeJS.ProcessEnv, [], { extraRules });
  runtime = createRuntime(loadConfig(testEnv()), { now: () => NOW, sleep: async () => undefined } as any);
  net.calls.length = 0;
});
afterEach(() => {
  runtime.close();
  restoreStart();
  jest.restoreAllMocks();
  expect(trap.reached).toEqual([]);
});
afterAll(() => {
  net.restore();
  trap.restore();
});

const inCall = <T>(fn: () => Promise<T>): Promise<T> =>
  runInCall(COMPANY, () => {
    setCallToken(fixtureToken(COMPANY), REALMS[COMPANY]);
    return fn();
  });
const check = (input: object = ITEM): CheckedGeneral => {
  const out = checkGeneral(input as any, { mono: () => 0 });
  if (!out.ok) throw new Error(out.reason);
  return out.checked;
};
const post = (path: string, data: string) => ax.request({ method: 'post', url: `${ROOT}/${path}`, data, transformRequest: [(d: unknown) => d], headers: { 'Content-Type': 'application/json', Accept: 'application/json' } } as any);
const bills = (n: number) => `${ROOT}/query?query=${encodeURIComponent(`select * from Bill maxresults ${n}`)}&minorversion=75`;

describe('a general write through the adapter', () => {
  it.each([
    ['an update', ITEM, `item?${QUERY}`],
    ['a create', { ...ITEM, entity: 'vendor', op: 'create', body: { DisplayName: 'café — 日本 🙂  ' } }, `vendor?minorversion=75&requestid=${RID}`],
  ])('%s leaves once, with its exact URL and its body\'s exact bytes', async (_name, input, path) => {
    await inCall(async () => {
      const checked = check(input);
      registry.register(checked);
      expect((await post(path, checked.bodyText)).status).toBe(200);
      await expect(post(path, checked.bodyText)).rejects.toMatchObject({ name: 'GuardRefusedError', rule: 'write-update' });
      expect(net.calls.map((c) => [c.method, c.path, c.body])).toEqual([['POST', `/v3/company/${REALMS[COMPANY]}/${path}`, checked.bodyText]]);
    });
  });

  it('nothing leaves with no capability, or under categorize\'s client', async () => {
    await inCall(async () => {
      const checked = check({ ...ITEM, entity: 'purchase' });
      await expect(post(`item?${QUERY}`, checked.bodyText)).rejects.toMatchObject({ rule: 'write-update' });
      registry.register(checked);
      await expect(sendUpdate(checked as any)).rejects.toMatchObject({ name: 'GuardRefusedError', rule: 'write-update' });
    });
    expect([net.calls, registry.size]).toEqual([[], 1]);
  });
});

describe('a general call\'s queries through the adapter', () => {
  it('20 leave, of one entity; the 21st is refused as query-limit and nothing more leaves', async () => {
    await inCall(async () => {
      for (let i = 1; i <= 20; i++) expect((await ax.get(bills(i))).status).toBe(200);
      await expect(ax.get(bills(21))).rejects.toMatchObject({ name: 'GuardRefusedError', rule: 'query-limit' });
      expect(currentCall()!.record.queries.map((q) => [q.entity, q.status])).toEqual(Array(20).fill(['bill', 200]));
    });
    expect(net.calls).toHaveLength(20);
  });

  it('20 at once leave, and the 21st asked with them is refused', async () => {
    const settled = await inCall(() => Promise.allSettled(Array.from({ length: 21 }, (_, i) => ax.get(bills(i + 1)))));
    expect(settled.map((s) => s.status)).toEqual([...Array(20).fill('fulfilled'), 'rejected']);
    expect(net.calls).toHaveLength(20);
  });

  it('the next call has 20 of its own, and the by-id reads and preferences are not counted', async () => {
    for (let call = 0; call < 2; call++) {
      await inCall(async () => {
        for (let i = 1; i <= 20; i++) await ax.get(bills(i));
        expect((await ax.get(`${ROOT}/invoice/7001?minorversion=75`)).status).toBe(200);
        expect((await ax.get(`${ROOT}/preferences?minorversion=75`)).status).toBe(200);
      });
    }
    expect(net.calls).toHaveLength(44);
  });
});
