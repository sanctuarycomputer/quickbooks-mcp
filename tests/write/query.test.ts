// Sanctuary Computer (quickbooks-mcp-298): the write check's subject query (spec D4, A2.1, A2.3) through the real adapter, backstop and call
// store, against the stub network over the socket trap: its exact URL for each entity, 291's `query` rule allowing it in write mode, and a
// second query of one entity in a call refused.
import { describe, it, expect, beforeEach, afterEach, afterAll, jest } from '@jest/globals';
import { trapNetwork } from '../fakes/no-network.js';
import { installStubNetwork, type StubAnswer, type StubCall } from '../fakes/stub-network.js';
import { stacksFake } from '../fakes/stacks-token.js';
import { fixtureToken, NOW, QBO_HOST, REALMS, testEnv } from '../helpers/server.js';
import { secureStart, type ExtraRules } from '../../src/http-guard.js';
import { currentCall, runInCall, setCallToken } from '../../src/clients/call-context.js';
import { loadConfig } from '../../src/clients/config.js';
import { createRuntime, type Runtime } from '../../src/clients/runtime.js';
import { fetchQuery, queryStatement, queryUrl } from '../../src/write/client.js';
import { decideWrite } from '../../src/write/guard-rules.js';
import { StubRegistry } from './stub-registry.js';

const COMPANY = 'garden3d';
const REALM = REALMS[COMPANY];
const trap = trapNetwork();
let stacks = stacksFake();
let answer: (call: StubCall) => StubAnswer = () => ({ status: 200, body: '{"QueryResponse":{}}' });
const net = installStubNetwork((call) => (call.hostname === QBO_HOST ? answer(call) : stacks.handler(call)));
const rules: ExtraRules = {
  decide: (request, context) => decideWrite(request, context, { company: () => currentCall()?.company, registry: new StubRegistry() }),
};

let runtime: Runtime;
let restoreStart: () => void;
beforeEach(() => {
  jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  stacks = stacksFake();
  answer = () => ({ status: 200, body: '{"QueryResponse":{}}' });
  restoreStart = secureStart(testEnv() as NodeJS.ProcessEnv, [], { extraRules: rules });
  runtime = createRuntime(loadConfig(testEnv()), { now: () => NOW });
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

const qboCalls = () => net.calls.filter((c) => c.hostname === QBO_HOST);
const inCall = <T>(fn: () => Promise<T>): Promise<T> =>
  runInCall(COMPANY, async () => {
    const got = await runtime.stacks.get(COMPANY);
    if (!got.ok) throw new Error('no token');
    setCallToken(got.token.access_token, got.token.realm_id);
    return fn();
  });

describe('fetchQuery', () => {
  it.each([
    ['Purchase', 'select * from Purchase orderby TxnDate desc maxresults 20'],
    ['Bill', 'select * from Bill orderby TxnDate desc maxresults 20'],
  ] as const)('%s: the exact statement and URL, allowed in write mode, with the call’s token', async (entity, statement) => {
    expect(queryStatement(entity)).toBe(statement);
    expect(queryUrl('7', entity)).toBe(`https://quickbooks.api.intuit.com/v3/company/7/query?query=${encodeURIComponent(statement)}&minorversion=75&format=json`);
    expect(await inCall(() => fetchQuery(entity))).toEqual({ status: 200, data: { QueryResponse: {} } });
    const [call, ...more] = qboCalls();
    expect(more).toEqual([]);
    const url = new URL(`https://${QBO_HOST}${call.path}`);
    expect(call.method).toBe('GET');
    expect(url.pathname).toBe(`/v3/company/${REALM}/query`);
    expect([...url.searchParams]).toEqual([
      ['query', statement],
      ['minorversion', '75'],
      ['format', 'json'],
    ]);
    expect(call.headers).toMatchObject({ Authorization: `Bearer ${fixtureToken(COMPANY)}`, Accept: 'application/json' });
  });

  it('a second Purchase query in one call is refused (291: one per entity); a Bill query after it is allowed', async () => {
    await inCall(async () => {
      await fetchQuery('Purchase');
      await expect(fetchQuery('Purchase')).rejects.toBeDefined();
      expect(await fetchQuery('Bill')).toEqual({ status: 200, data: { QueryResponse: {} } });
    });
    expect(qboCalls().map((c) => new URL(`https://${QBO_HOST}${c.path}`).searchParams.get('query'))).toEqual([queryStatement('Purchase'), queryStatement('Bill')]);
  });

  it('a non-2xx answer is the answer, as any GET', async () => {
    answer = () => ({ status: 500, body: '{"Fault":{}}' });
    expect(await inCall(() => fetchQuery('Bill'))).toEqual({ status: 500, data: { Fault: {} } });
  });
});
