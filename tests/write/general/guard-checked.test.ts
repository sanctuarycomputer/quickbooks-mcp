// Sanctuary Computer (quickbooks-mcp-432): the general path's checked request and its capability, contract 1.4 §25 `capability` and §26 requestid
// (docs/contracts/quickbooks.md in Stacksbot), with the real registry and the real general rules.
import { describe, it, expect } from '@jest/globals';
import { runInCall } from '../../../src/clients/call-context.js';
import { newCallRecord } from '../../../src/clients/guard-decide.js';
import { sha256Hex } from '../../../src/write/canonical.js';
import { CapabilityError, createRegistry } from '../../../src/write/capability.js';
import { decideGeneral } from '../../../src/write/general/guard.js';
import { decideWrite } from '../../../src/write/guard-rules.js';
import { checkGeneral, isChecked, type CheckedGeneral } from '../../../src/write/pre-send.js';
import { P, sendRig } from '../send-rig.js';

const rig = sendRig();
const COMPANY = 'garden3d';
const LIFE = 60_000;
const RID = sha256Hex('quickbooks-write:garden3d:g:vendor:new:0:1').slice(0, 40);
const OTHER_RID = sha256Hex('quickbooks-write:garden3d:g:vendor:new:0:2').slice(0, 40);
const U = 'https://quickbooks.api.intuit.com/v3/company/9990000000000002';
const CREATE = { company: COMPANY, entity: 'vendor', op: 'create', requestid: RID, clearing: false, body: { DisplayName: 'Fixture — 日本' } };
const UPDATE = { ...CREATE, entity: 'customer', op: 'update', body: { Id: '5201', SyncToken: '4', sparse: true, GivenName: 'Ada' } };
const CLEARING = { ...UPDATE, clearing: true, body: { ...UPDATE.body, sparse: false } };

const make = (input: object, mono: () => number = () => 1000, company = COMPANY) => runInCall(company, async () => checkGeneral(input as any, { mono }));
async function made(input: object, mono?: () => number): Promise<CheckedGeneral> {
  const out = await make(input, mono);
  expect(out).toMatchObject({ ok: true });
  return (out as any).checked;
}
const urlOf = (c: CheckedGeneral) => `${U}/${c.entity}?minorversion=75&requestid=${c.requestid}${c.form === 'create' ? '' : '&operation=update'}`;
const keyOf = (c: CheckedGeneral) => [c.company, c.entity, sha256Hex(c.bodyText), { form: c.form, requestid: c.requestid }] as const;

describe('checkGeneral', () => {
  it.each([
    ['a create', CREATE, 'create'],
    ['a sparse update', UPDATE, 'update'],
    ['a clearing update', CLEARING, 'clearing'],
    ['a full-record update', { ...UPDATE, entity: 'vendor', body: CLEARING.body }, 'update'],
    ['a full-record update asked to clear', { ...CLEARING, entity: 'vendor' }, 'update'],
  ])('%s: mode general, its form, its body as sent, frozen', async (_name, input, form) => {
    const checked = await made(input);
    expect({ ...checked }).toEqual({ company: COMPANY, entity: input.entity, mode: 'general', form, requestid: RID, body: input.body, bodyText: JSON.stringify(input.body), checkedAt: 1000 });
    expect([isChecked(checked), Object.isFrozen(checked), Object.isFrozen(checked.body)]).toEqual([true, true, true]);
  });

  it.each([
    ['another company than the call\'s', { ...CREATE, company: 'usb-club' }],
    ['an entity outside the list', { ...CREATE, entity: 'invoice' }],
    ['an entity by its name', { ...CREATE, entity: 'Vendor' }],
    ['an entity on Object.prototype', { ...CREATE, entity: 'constructor' }],
    ['an entity that isn\'t a string', { ...CREATE, entity: ['vendor'] }],
    ['another operation', { ...UPDATE, op: 'delete' }],
    ['a requestid not of its form', { ...CREATE, requestid: 'x' }],
    ['a requestid that isn\'t a string', { ...CREATE, requestid: [RID] }],
    ['a create with Id', { ...CREATE, body: { ...CREATE.body, Id: '1' } }],
    ['an update without SyncToken', { ...UPDATE, body: { Id: '1', sparse: true } }],
    ['sparse true on a full-record entity', { ...UPDATE, entity: 'vendor' }],
    ['sparse false on a sparse entity, not asked to clear', { ...CLEARING, clearing: false }],
    ['a clearing mark that isn\'t true', { ...CLEARING, clearing: 'yes' }],
    ['a clearing mark on a sparse body', { ...UPDATE, clearing: true }],
    ['a clearing mark on a create', { ...CREATE, clearing: true }],
    ['a clearing mark on a create whose body has sparse false', { ...CREATE, clearing: true, body: { ...CREATE.body, sparse: false } }],
    ['a clearing mark that isn\'t a boolean, on a sparse update', { ...UPDATE, clearing: 'yes' }],
    ['no clearing mark, on a sparse update', { ...UPDATE, clearing: undefined }],
    ['a create whose JSON has an Id its object hides', { ...CREATE, body: { toJSON: () => ({ DisplayName: 'x', Id: '1' }) } }],
    ['a body with no JSON', { ...CREATE, body: undefined }],
    ['a body that can\'t be written', { ...CREATE, body: { n: 1n } }],
  ])('%s makes nothing: fork-error', async (_name, input) => {
    expect(await make(input)).toEqual({ ok: false, reason: 'fork-error' });
  });

  it('outside a call makes nothing', () => {
    expect(checkGeneral(CREATE as any)).toEqual({ ok: false, reason: 'fork-error' });
  });

  it('what the caller changes after changes nothing in it', async () => {
    const body = { DisplayName: 'a', BillAddr: { City: 'b' } };
    const checked = await made({ ...CREATE, body });
    body.BillAddr.City = 'c';
    expect([checked.body, checked.bodyText]).toEqual([{ DisplayName: 'a', BillAddr: { City: 'b' } }, '{"DisplayName":"a","BillAddr":{"City":"b"}}']);
  });

  it('its body is frozen all the way down', async () => {
    const checked = await made({ ...CREATE, body: { DisplayName: 'a', BillAddr: { City: 'b' }, Tags: [{ Name: 'c' }] } });
    const body = checked.body as { BillAddr: object; Tags: object[] };
    expect([body, body.BillAddr, body.Tags, body.Tags[0]].map((part) => Object.isFrozen(part))).toEqual([true, true, true, true]);
  });

  it('its clock is performance.now() by default; one that answers no number gives an age no registry takes', async () => {
    const before = performance.now();
    const out: any = await runInCall(COMPANY, async () => checkGeneral(CREATE as any));
    expect(out.checked.checkedAt).toBeGreaterThanOrEqual(before);
    expect(out.checked.checkedAt).toBeLessThanOrEqual(performance.now());
    const none = await made(CREATE, () => 'x' as any);
    expect(none.checkedAt).toBeNaN();
    expect(() => createRegistry().register(none)).toThrow(CapabilityError);
  });

  it('only what it made is checked', async () => {
    const checked = await made(CREATE);
    const Made: any = checked.constructor;
    for (const one of [{ ...checked }, structuredClone(checked), Object.create(Made.prototype), new Proxy(checked, {})]) {
      expect(isChecked(one)).toBe(false);
      expect(() => createRegistry({ now: () => 1000 }).register(one as any)).toThrow(CapabilityError);
    }
    expect(() => new Made(Symbol('pre-send'), { ...checked })).toThrow(new TypeError('a general checked request is made by checkGeneral only'));
    expect([Object.isFrozen(Made), Object.isFrozen(Made.prototype)]).toEqual([true, true]);
  });
});

describe('a general capability', () => {
  const held = async (input: object = CREATE) => {
    const clock = { ms: 1000 };
    const registry = createRegistry({ now: () => clock.ms });
    const checked = await made(input, () => clock.ms);
    registry.register(checked);
    const record = newCallRecord();
    const context = { stacksUrl: undefined, keys: () => [], allowedRealm: () => true, callRecord: () => record };
    const ask = (over: { url?: string; data?: string } = {}, company = COMPANY) => decideGeneral({ method: 'POST', url: urlOf(checked), data: checked.bodyText, ...over }, context, { company: () => company, registry });
    return { clock, registry, checked, ask, context };
  };
  const REFUSED = { allow: false, rule: 'write-update' };

  it.each([['create', CREATE], ['update', UPDATE], ['clearing', CLEARING]])('%s: allows its one send, then none', async (form, input) => {
    const { registry, checked, ask } = await held(input);
    expect([checked.form, registry.size]).toEqual([form, 1]);
    expect(ask()).toMatchObject({ allow: true, rule: 'write-update' });
    expect([registry.size, ask()]).toEqual([0, REFUSED]);
  });

  it('allows no other body, requestid or company, and is not used up by asking', async () => {
    const { registry, checked, ask } = await held();
    expect(ask({ data: checked.bodyText.replace('Fixture', 'Another') })).toEqual(REFUSED);
    expect(ask({ url: urlOf(checked).replace(RID, OTHER_RID) })).toEqual(REFUSED);
    expect(ask({}, 'usb-club')).toEqual(REFUSED);
    expect(ask({ url: urlOf(checked).replace('/vendor', '/customer') })).toEqual(REFUSED);
    expect([registry.size, ask()]).toEqual([1, expect.objectContaining({ allow: true })]);
  });

  it('an update\'s is no clearing\'s, nor the other way, for the same body', async () => {
    const { registry, checked } = await held(CLEARING);
    const [company, entity, sha, general] = keyOf(checked);
    expect(registry.take(company, entity, sha, { ...general, form: 'update' })).toBe(false);
    expect(registry.take(company, entity, sha, { ...general, form: 'create' })).toBe(false);
    expect(registry.take(company, entity, sha, general)).toBe(true);
  });

  it('lives 59999 ms and not 60000', async () => {
    for (const [age, allow] of [[LIFE - 1, true], [LIFE, false]] as const) {
      const { clock, ask } = await held();
      clock.ms += age;
      expect(ask().valueOf()).toMatchObject({ allow });
    }
  });

  it('is registered once, and only while its check is under 60000 ms old', async () => {
    const { registry, checked } = await held();
    expect(() => registry.register(checked)).toThrow(CapabilityError);
    const clock = { ms: 1000 };
    const late = createRegistry({ now: () => clock.ms });
    const old = await made(CREATE, () => clock.ms);
    clock.ms += LIFE;
    expect(() => late.register(old)).toThrow(CapabilityError);
    expect([registry.size, late.size]).toEqual([1, 0]);
  });

  it('categorize\'s rules can\'t take it, nor the general rules categorize\'s', async () => {
    const full = { ...CLEARING, entity: 'purchase' };
    const { registry, checked, context } = await held(full);
    expect([registry.has(checked.company, checked.entity, sha256Hex(checked.bodyText)), registry.take(checked.company, checked.entity, sha256Hex(checked.bodyText))]).toEqual([false, false]);
    const theirs = await rig.check(P());
    const other = createRegistry({ now: () => rig.clock });
    other.register(theirs);
    const sha = sha256Hex(theirs.bodyText);
    for (const form of ['create', 'update', 'clearing'] as const) expect(other.take(theirs.company, theirs.entity, sha, { form, requestid: RID })).toBe(false);
    // A binding that names no form or requestid, by a cast, is none of the general rules' and takes nothing.
    for (const general of [{ form: '', requestid: '' }, { form: 'update', requestid: '' }, { form: '', requestid: RID }, {}]) expect(other.take(theirs.company, theirs.entity, sha, general as never)).toBe(false);
    expect(decideWrite({ method: 'POST', url: `${U}/purchase?operation=update&minorversion=75`, data: theirs.bodyText }, context, { company: () => theirs.company, registry: other })).toMatchObject({ allow: true });
  });
});
