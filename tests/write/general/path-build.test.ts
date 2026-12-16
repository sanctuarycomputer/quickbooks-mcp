// Sanctuary Computer (quickbooks-mcp-433): a general write's build and its intent, contract 1.4 §24 General order steps 7 to 9 and §28
// (docs/contracts/quickbooks.md in Stacksbot): what a build step may answer, what it is given, and what the receipt command is asked.
// Changed by Sanctuary Computer (quickbooks-mcp-444): what a step answers goes through one JSON round trip, and checkBuilt walks it for a
// symbol to any depth and holds an undo's clears to the names it cleared (444 spec "How a clear travels", A4.1, SB2).
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { canonicalJson, sha256Hex } from '../../../src/write/canonical.js';
import { CLEAR } from '../../../src/write/general/compare/record.js';
import type { BuildAnswer, BuildInput, GeneralEntityDef } from '../../../src/write/general/family.js';
import { asJson, checkBuilt, intentFits, intentFor, PENDING_ITEM_MAX } from '../../../src/write/general/path.js';
import type { Rec } from '../../../src/write/general/rules/index.js';
import { contractEntity, generalCall, generalWorld, intentOk, qboPath, writeRig } from '../write-rig.js';

jest.setTimeout(30000);
const rig = writeRig();
// Each case ends at its intent, which the cap refuses where the call gets that far: the send is send.test.ts's, but for those that set
// `posted`.
let posted: string[] = [];
beforeEach(() => {
  posted = [];
});
afterEach(() => expect(rig.posts().map(qboPath)).toEqual(posted));
const reasonOf = (result: any): string => result.content[0].text.split('\n')[0];
const textOf = (result: any): string => result.content[0].text.split('\n\n')[1];
const INCLUDE = { include: 'donotupdateaccountontxns' };

/** The call `name`, its entity built by `build`. */
async function built(name: string, build: GeneralEntityDef['build'], record: Rec = {}, set: (g: ReturnType<typeof generalWorld>) => void = () => undefined) {
  await rig.stop(); // a second start in one test replaces the first
  const call = generalCall(name).params;
  const params = { ...call, record: { ...call.record, ...record } };
  const g = generalWorld(rig, { intent: ['intent-cap.json'] }, [contractEntity(params.record.entity, build)]);
  set(g);
  const result = await g.call(params);
  return { g, result, asked: g.intents() };
}
const answering = (answer: Partial<{ fields: Rec; query: Record<string, string> }>) => async ({ fields }: BuildInput): Promise<BuildAnswer> => ({ ok: true, fields, query: {}, ...answer });

describe('what a build step answers is checked before anything is asked (A5.3)', () => {
  it.each<[string, string, GeneralEntityDef['build']]>([
    ['an Item update without its include', 'item-update', answering({})],
    ['an Item update with another include', 'item-update', answering({ query: { include: 'x' } })],
    ['an Item update with more than its include', 'item-update', answering({ query: { ...INCLUDE, operation: 'void' } })],
    ['a query on an Item create', 'item-create', answering({ query: INCLUDE })],
    ['a query on another update', 'vendor-update', answering({ query: INCLUDE })],
    ['a field QuickBooks derives', 'account-create', answering({ fields: { Name: 'A', AccountType: 'Expense', Classification: 'Expense' } })],
    ['`entity`, which is never a field', 'class-create', answering({ fields: { entity: 'Class', Name: 'A' } })],
    ['a clear, which no general write makes', 'vendor-update', answering({ fields: { CompanyName: CLEAR } })],
    [
      'a throw',
      'vendor-create',
      async () => {
        throw new Error('a bug');
      },
    ],
  ])('%s is fork-error', async (_name, call, build) => {
    const { g, result } = await built(call, build);
    expect(reasonOf(result)).toBe('reason: fork-error');
    expect(g.cmds()).not.toContain('intent');
  });

  it.each([100, 101])('%i declared fields: 100 are asked for, one more is fork-error', async (count) => {
    const fields = Object.fromEntries(Array.from({ length: count }, (_, i) => [`F${String(i).padStart(3, '0')}`, 1]));
    const def = contractEntity('Class', answering({ fields }));
    const { params } = generalCall('class-create');
    const g = generalWorld(rig, { intent: ['intent-cap.json'] }, [{ ...def, stepFields: Object.keys(fields) }]);
    const result = await g.call(params);
    expect(g.intents()).toMatchObject(count === 100 ? [{ fields: Object.keys(fields) }] : []);
    if (count === 101) expect(reasonOf(result)).toBe('reason: fork-error');
  });

  it.each(['vendor-create', 'vendor-update'])('%s with nothing to write is noop', async (call) => {
    for (const fields of [{}, { CompanyName: undefined }]) {
      const { g, result } = await built(call, answering({ fields }));
      expect(reasonOf(result)).toBe('reason: write:noop');
      expect(g.cmds()).not.toContain('intent');
      await rig.stop();
    }
  });

  it('a field the entity says its step adds is asked for', async () => {
    const { asked } = await built('account-create', async ({ fields }) => ({ ok: true, fields: { ...fields, SubAccount: true }, query: {} }), { ParentRef: { value: '35' } });
    expect(asked).toMatchObject([{ fields: ['AccountType', 'Name', 'ParentRef', 'SubAccount'], after: { SubAccount: true } }]);
  });

  it('its refusal is the call’s, a fork reason as well as a write one', async () => {
    const refusing = (reason: string, detail: Record<string, string> = {}) => built('vendor-create', async () => ({ ok: false, reason, detail }));
    const gone = await refusing('write:not-found');
    expect([reasonOf(gone.result), textOf(gone.result)]).toEqual(['reason: write:not-found', 'QuickBooks has no such record; nothing was sent.']);
    const named = await refusing('write:field', { case: 'field', field: 'void' });
    expect(textOf(named.result)).toBe("void isn't a field the server writes; nothing was sent.");
    const failed = await refusing('http-500');
    expect(reasonOf(failed.result)).toBe('reason: http-500');
    for (const { g } of [gone, named, failed]) expect(g.cmds()).not.toContain('intent');
  });
});

describe('what a build step is given', () => {
  it('the call’s fields, the fetched record, the preferences, and by-id reads, after the rules', async () => {
    const given: BuildInput[] = [];
    const build = async (input: BuildInput): Promise<BuildAnswer> => {
      given.push(input);
      const payee = await input.readById('vendor', '5999');
      return payee.kind === 'missing' ? { ok: false, reason: 'write:not-found', detail: {} } : { ok: true, fields: input.fields, query: {} };
    };
    const prefs = { Preferences: { AccountingInfoPrefs: { BookCloseDate: '2026-10-31' }, CurrencyPrefs: { MultiCurrencyEnabled: true, HomeCurrency: { value: 'USD' } } } };
    const { g, result } = await built('purchase-update', build, {}, (w) => (w.books.preferences = prefs));
    expect(reasonOf(result)).toBe('reason: write:not-found');
    expect(g.gets().at(-1)).toBe('vendor/5999');
    expect(given).toHaveLength(1);
    expect(given[0]).toMatchObject({ op: 'update', fetched: { Id: '6101', SyncToken: '5' }, prefs: { multiCurrency: true, homeCurrency: 'USD', bookCloseDate: '2026-10-31' } });
    expect(given[0].fields).toEqual({ EntityRef: { value: '5101', type: 'Vendor' } });
    // The same missing payee, and a rule refuses too: the rule's answer, and the payee isn't read.
    await rig.stop();
    const closed = await built('purchase-update', build, {}, (w) => w.edit('Purchase', { TxnDate: '2026-10-31' }));
    expect(reasonOf(closed.result)).toBe('reason: write:closed');
    expect(given).toHaveLength(1);
  });

  it('copies: what it does to them changes neither the check of its body nor the intent', async () => {
    const { asked } = await built('vendor-update', async ({ fields, fetched }) => {
      const answer = { CompanyName: fields.CompanyName };
      Object.assign(fetched as Rec, { Id: '1', DisplayName: 'B', CompanyName: 'B' });
      fields.CompanyName = 'B';
      return { ok: true, fields: answer, query: {} };
    });
    expect(asked).toMatchObject([{ id: '5101', fields: ['CompanyName'], before: {}, after: { CompanyName: 'Fixture Vendor Co' } }]);
    expect(asked[0].before).toEqual({});
  });

  it('no fetched record on a create', async () => {
    const given: BuildInput[] = [];
    await built('class-create', async (input) => (given.push(input), { ok: true, fields: input.fields, query: {} }));
    expect(given).toMatchObject([{ op: 'create', fetched: null, fields: { Name: 'Fixture Class' } }]);
  });
});

describe('the intent (§28)', () => {
  const hash = (value: unknown): string => sha256Hex(canonicalJson(value));
  it('names the changed fields alone, with their values before and after', () => {
    const fetched = { Id: '5101', SyncToken: '2', CompanyName: 'A', Fax: 'x' };
    expect(intentFor('update', 'Vendor', '5101', '2', fetched, { b: null, CompanyName: 'B', AcctNum: '1' }, 'why')).toEqual({
      entity: 'Vendor',
      op: 'update',
      id: '5101',
      sync_token: '2',
      fields: ['AcctNum', 'CompanyName', 'b'],
      before: { CompanyName: 'A' },
      after: { AcctNum: '1', CompanyName: 'B', b: null },
      digests: { AcctNum: hash('1'), CompanyName: hash('B'), b: hash(null) },
      reason: 'why',
      undo_of: null,
    });
    expect(intentFor('create', 'Class', null, null, null, { Name: 'A' }, 'why')).toMatchObject({ id: null, sync_token: null, before: {}, after: { Name: 'A' } });
  });

  it('a field the change clears is on the before side alone, its digest null’s, as 444’s undo asks (T5-3)', () => {
    expect(intentFor('update', 'Vendor', '5101', '2', { CompanyName: 'A' }, { CompanyName: CLEAR }, 'why')).toMatchObject({ fields: ['CompanyName'], before: { CompanyName: 'A' }, digests: { CompanyName: hash(null) } });
    expect(intentFor('update', 'Vendor', '5101', '2', { CompanyName: 'A' }, { CompanyName: CLEAR }, 'why').after).toEqual({});
  });

  it('an update’s asks only for what it changes', async () => {
    const { asked } = await built('vendor-update', answering({}), { DisplayName: 'Fixture Vendor' });
    expect(asked).toMatchObject([{ fields: ['CompanyName'], before: {}, after: { CompanyName: 'Fixture Vendor Co' } }]);
  });

  const KEY = 'quickbooks-write:garden3d:g:vendor:new:0:9999999999999999';
  /** A Vendor create's fields, `size` bytes of them padding. */
  const padded = (size: number): Rec => ({ DisplayName: 'A', PrintOnCheckName: 'x'.repeat(size) });
  const intentOf = (size: number) => intentFor('create', 'Vendor', null, null, null, padded(size), 'Fixture write for contract 1.4');
  const bytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value));
  const room = (): number => PENDING_ITEM_MAX - 512 - 2 * bytes(KEY) - bytes({ cmd: 'intent', company: 'garden3d', family: 'general', ...intentOf(0) });

  it('fits up to the byte, however many bytes a character is (D9)', () => {
    expect(PENDING_ITEM_MAX).toBe(209_702);
    expect(intentFits('garden3d', intentOf(room()), KEY)).toBe(true);
    expect(intentFits('garden3d', intentOf(room() + 1), KEY)).toBe(false);
    const wide = intentOf(0);
    wide.after = { ...wide.after, PrintOnCheckName: '\u00e9'.repeat(room() / 2 + 1) };
    expect(intentFits('garden3d', wide, KEY)).toBe(false);
  });

  it('at the tool: the last byte is asked for, one more is write:size with nothing asked (AN6)', async () => {
    const run = async (size: number) => {
      const { params } = generalCall('vendor-create');
      const given = { ...params, record: { entity: 'Vendor', ...padded(size) } };
      const g = generalWorld(rig, { intent: ['intent-cap.json'] });
      const result = await g.call(given);
      const cmds = g.cmds();
      await rig.stop();
      return { result, cmds };
    };
    expect((await run(room())).cmds).toEqual(['pending', 'intent']);
    const over = await run(room() + 1);
    expect(over.cmds).toEqual(['pending']);
    expect([reasonOf(over.result), textOf(over.result)]).toEqual(['reason: write:size', 'The receipt would be too large for the ledger to list; nothing was sent.']);
  });
});

describe('the JSON round trip (444 A4.1, SB2)', () => {
  it('asJson: each top-level value as JSON gives it back, one JSON has no form for left out, a clear kept as it is', () => {
    const when = new Date('2026-12-10T00:00:00.000Z');
    expect(asJson({ a: { b: 1, c: undefined }, d: undefined, e: [undefined, 2], f: () => 1, g: NaN, h: when, i: CLEAR, j: null })).toEqual({
      a: { b: 1 },
      e: [null, 2],
      g: null,
      h: '2026-12-10T00:00:00.000Z',
      i: CLEAR,
      j: null,
    });
  });

  it('a step that answers a nested undefined: the body is sent, the record stored as sent is sent, and the intent holds no such key', async () => {
    const params = generalCall('vendor-create').params;
    const build = answering({ fields: { DisplayName: params.record.DisplayName, BillAddr: { Line1: 'A', Line2: undefined } } });
    const g = generalWorld(rig, { intent: [intentOk(params)] }, [{ ...contractEntity('Vendor', build), stepFields: ['DisplayName', 'BillAddr'] }]);
    g.stores();
    posted = ['vendor'];
    const result = await g.call(params);
    expect(JSON.parse(result.content[0].text)).toMatchObject({ result: 'sent' });
    expect(g.intents()[0].after.BillAddr).toEqual({ Line1: 'A' });
    expect(g.outcomes()).toMatchObject([{ result: 'sent' }]);
  });

  it('a top-level undefined alone is nothing to create: write:noop', async () => {
    const { g, result } = await built('class-create', answering({ fields: { Name: undefined } }));
    expect(reasonOf(result)).toBe('reason: write:noop');
    expect(g.cmds()).not.toContain('intent');
  });
});

describe('checkBuilt and a clear (444 "How a clear travels")', () => {
  const vendor = contractEntity('Vendor');
  const check = (fields: Rec, cleared: readonly string[] = []) => checkBuilt(vendor, 'update', { ok: true, fields, query: {} }, cleared);
  const FORK = { ok: false, reason: 'fork-error' };

  it.each<[string, Rec, string[]]>([
    ['a clear nested in an object', { BillAddr: { Line1: CLEAR } }, []],
    ['a clear in a list', { BillAddr: { Lines: [1, CLEAR] } }, []],
    ['a symbol that is no clear', { CompanyName: Symbol('x') }, []],
    ['a symbol ahead of an undefined in a list', { BillAddr: [Symbol('x'), undefined] }, []],
    ['a symbol ahead of an undefined field', { CompanyName: Symbol('x'), DisplayName: undefined }, []],
    ['a BigInt, which JSON refuses', { CompanyName: BigInt(1) }, []],
    ['a clear JSON would not carry', Object.defineProperty({ DisplayName: 'A' }, 'CompanyName', { value: CLEAR }), ['CompanyName']],
    ['a clear of a name not cleared', { CompanyName: CLEAR }, []],
    ['a clear of a name not cleared, beside one that is', { CompanyName: CLEAR, PrintOnCheckName: CLEAR }, ['PrintOnCheckName']],
    ['a cleared name answered with a value', { CompanyName: 'A' }, ['CompanyName']],
    ['a cleared name left out', { DisplayName: 'A' }, ['CompanyName']],
    ['a clear nested under a cleared name', { CompanyName: { a: CLEAR } }, ['CompanyName']],
  ])('%s is fork-error', (_name, fields, cleared) => {
    expect(check(fields, cleared)).toEqual(FORK);
  });

  it('a clear of each name cleared, and nothing else, passes', () => {
    expect(check({ CompanyName: CLEAR, DisplayName: 'A' }, ['CompanyName'])).toBeNull();
  });

  it('an answer whose read throws is fork-error (T4-9)', () => {
    const thrower = Object.defineProperty({}, 'Line1', {
      enumerable: true,
      get: () => {
        throw new Error('a bug');
      },
    });
    expect(check({ BillAddr: thrower as Rec })).toEqual(FORK);
  });

  it('a symbol 100,000 levels down is fork-error, not a throw', () => {
    let deep: unknown = Symbol('deep');
    for (let i = 0; i < 100_000; i++) deep = i % 2 === 0 ? [deep] : { a: deep };
    expect(check({ BillAddr: deep as Rec })).toEqual(FORK);
  });

  it('an answer that holds itself is fork-error, and the walk ends (T4-1)', () => {
    const addr: Rec = { Line1: 'A' };
    addr.self = addr;
    expect(check({ BillAddr: addr })).toEqual(FORK);
  });

  it('a part held many times over is walked once (T4-1)', () => {
    let part: unknown = { Line1: 'A' };
    for (let i = 0; i < 60; i++) part = [part, part];
    // The walk takes the last field first, so it meets the symbol only after the whole part.
    expect(check({ CompanyName: Symbol('x'), BillAddr: part as Rec })).toEqual(FORK);
  });

  it('a list of 300,000 is walked without overflowing (T4-3)', () => {
    expect(check({ BillAddr: Array.from({ length: 300_000 }, () => 1) })).toBeNull();
  });
});

it('a step that answers a part holding itself: the call ends fork-error, no intent asked (T4-1)', async () => {
  const addr: Rec = { Line1: 'A' };
  addr.self = addr;
  const { g, result } = await built('vendor-create', answering({ fields: { DisplayName: 'A', BillAddr: addr } }));
  expect(reasonOf(result)).toBe('reason: fork-error');
  expect(g.cmds()).not.toContain('intent');
});
