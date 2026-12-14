// Sanctuary Computer (quickbooks-mcp-432): the general tools' guard rules, contract 1.4 §25 (docs/contracts/quickbooks.md in Stacksbot): its
// example rows, then each condition on its own: every refused case is an allowed one with one thing changed.
import { describe, it, expect } from '@jest/globals';
import { decide, newCallRecord, type GuardContext, type GuardRequest } from '../../../src/clients/guard-decide.js';
import { sha256Hex } from '../../../src/write/canonical.js';
import { decideWrite } from '../../../src/write/guard-rules.js';
import { decideGeneral, decideGeneralDry, GENERAL_QUERIES, type GeneralBinding, type GeneralRegistry } from '../../../src/write/general/guard.js';

const COMPANY = 'garden3d';
const REALM = '9990000000000002';
const HOST = 'https://quickbooks.api.intuit.com';
const U = `${HOST}/v3/company/${REALM}`;
const rid = (attempt: string) => sha256Hex(attempt).slice(0, 40);
const key = (entity: string, id = 'new', token = '0') => rid(`quickbooks-write:garden3d:g:${entity}:${id}:${token}:1`);
const INCLUDE = 'include=donotupdateaccountontxns';

/** Contract 1.4 §22 General entities, written out: each path and its update form. */
const ENTITIES: Array<[string, 'full-record' | 'sparse']> = [
  ['vendor', 'full-record'],
  ['customer', 'sparse'],
  ['account', 'full-record'],
  ['class', 'full-record'],
  ['item', 'full-record'],
  ['purchase', 'full-record'],
  ['bill', 'full-record'],
  ['billpayment', 'full-record'],
  ['journalentry', 'sparse'],
  ['transfer', 'sparse'],
  ['deposit', 'full-record'],
  ['vendorcredit', 'full-record'],
];

/** A registry of single-use capabilities, each every part of its key. */
class Held implements GeneralRegistry {
  readonly held: string[] = [];
  taken = 0;
  hold(entity: string, body: string, general: GeneralBinding, company = COMPANY): this {
    this.held.push(JSON.stringify([company, entity, sha256Hex(body), general.form, general.requestid]));
    return this;
  }
  take(company: string, entity: string, sha: string, general: GeneralBinding): boolean {
    const i = this.held.indexOf(JSON.stringify([company, entity, sha, general.form, general.requestid]));
    if (i === -1) return false;
    this.held.splice(i, 1);
    this.taken += 1;
    return true;
  }
}

const context = (over: Partial<GuardContext> = {}): GuardContext => {
  const record = newCallRecord();
  return { stacksUrl: 'https://stacks.example.test', keys: () => ['usb-club', COMPANY], allowedRealm: (r) => r === REALM, callRecord: () => record, ...over };
};
const company = () => COMPANY as string | undefined;

// The bodies §25 names: V and C whole, P and I full records cut to a few fields (the guard reads Id, SyncToken and sparse only).
const V = { DisplayName: 'Fixture Vendor' };
const P = { Id: '6101', SyncToken: '5', sparse: false, TxnDate: '2026-11-02', EntityRef: { value: '5101', type: 'Vendor' }, Line: [] };
const C = { Id: '5201', SyncToken: '4', sparse: true, GivenName: 'Ada' };
const I = { Id: '5501', SyncToken: '3', sparse: false, Name: 'Fixture Item', Description: 'A fixture service' };
type Write = { entity: string; form: GeneralBinding['form']; requestid: string; body: Record<string, unknown>; query: string };
const CREATE: Write = { entity: 'vendor', form: 'create', requestid: key('vendor'), body: V, query: `minorversion=75&requestid=${key('vendor')}` };
const updateOf = (entity: string, body: Record<string, unknown>, form: GeneralBinding['form'] = 'update', more = ''): Write => {
  const requestid = key(entity, body.Id as string, body.SyncToken as string);
  return { entity, form, requestid, body, query: `operation=update&minorversion=75&requestid=${requestid}${more}` };
};
const PURCHASE = updateOf('purchase', P);
const CUSTOMER = updateOf('customer', C);
const ITEM = updateOf('item', I, 'update', `&${INCLUDE}`);

type Change = Partial<GuardRequest> & { path?: string; query?: string; text?: string; cap?: Partial<GeneralBinding> & { entity?: string; company?: string; body?: string } | null; ctx?: Partial<GuardContext>; company?: () => string | undefined };
/** The decision on `w` with the change made, and the capabilities left; its capability is for the body sent unless `cap` says otherwise. */
function ask(w: Write, { path = w.entity, query = w.query, text = JSON.stringify(w.body), cap = {}, ctx, company: companyOf = company, ...over }: Change = {}) {
  const registry = new Held();
  if (cap !== null) registry.hold(cap.entity ?? w.entity, cap.body ?? text, { form: cap.form ?? w.form, requestid: cap.requestid ?? w.requestid }, cap.company);
  const request: GuardRequest = { method: 'POST', url: `${U}/${path}?${query}`, headers: { 'Content-Type': 'application/json' }, data: text, ...over };
  const decision = decideGeneral(request, context(ctx), { company: companyOf, registry });
  return { decision, left: registry.held.length, taken: registry.taken, request };
}
const refused = (rule: string) => ({ allow: false, rule });
/** Refused by `rule`, the capability kept; and the same write unchanged is allowed. */
function expectRefused(w: Write, change: Change, rule = 'write-update') {
  const { decision, left, taken } = ask(w, change);
  expect([decision, taken]).toEqual([refused(rule), 0]);
  expect(left).toBe(change.cap === null ? 0 : 1);
  expect(ask(w).decision).toMatchObject({ allow: true, rule: 'write-update' });
}

describe('contract §25 General guard examples', () => {
  const v = key('vendor');
  const p = key('purchase', '6101', '5');
  const c = key('customer', '5201', '4');
  const i = key('item', '5501', '3');
  const CAPS: Record<string, [string, unknown, GeneralBinding]> = {
    V: ['vendor', V, { form: 'create', requestid: v }],
    P: ['purchase', P, { form: 'update', requestid: p }],
    C: ['customer', C, { form: 'update', requestid: c }],
    I: ['item', I, { form: 'update', requestid: i }],
  };
  const BODIES: Record<string, unknown> = {
    V,
    P,
    C,
    I,
    'P with sparse true': { ...P, sparse: true },
    'C with sparse false': { ...C, sparse: false },
    'V with Id': { ...V, Id: '1' },
    'V with DisplayName changed': { DisplayName: 'Fixture Vendor 2' },
  };
  // Method, the URL after <U>/, body, capability, decision, case. `that body`: the row's own body under the case's entity, operation and requestid.
  const ROWS: Array<[string, string, string, string, 'allow' | 'refuse', string]> = [
    ['POST', `vendor?minorversion=75&requestid=${v}`, 'V', 'V', 'allow', 'the checked create'],
    ['POST', `vendor?requestid=${v}&minorversion=75`, 'V', 'V', 'allow', 'the other key order'],
    ['POST', `purchase?operation=update&minorversion=75&requestid=${p}`, 'P', 'P', 'allow', 'the checked full-record update'],
    ['POST', `customer?operation=update&minorversion=75&requestid=${c}`, 'C', 'C', 'allow', 'the checked sparse update'],
    ['POST', `customer?requestid=${c}&minorversion=75&operation=update`, 'C', 'C', 'allow', "an update's other key order"],
    ['POST', `item?operation=update&minorversion=75&requestid=${i}&${INCLUDE}`, 'I', 'I', 'allow', 'an Item update with its query'],
    ['POST', `item?operation=update&minorversion=75&requestid=${i}`, 'I', 'I', 'refuse', 'an Item update without `include`'],
    ['POST', `purchase?operation=update&minorversion=75&requestid=${p}&${INCLUDE}`, 'P', 'P', 'refuse', '`include` on another entity'],
    ['POST', `purchase?operation=update&minorversion=75&requestid=${p}`, 'P with sparse true', 'that body P', 'refuse', 'a full-record entity sent sparse'],
    ['POST', `customer?operation=update&minorversion=75&requestid=${c}`, 'C with sparse false', 'that body C', 'refuse', 'a sparse entity sent full without a clearing registration'],
    ['POST', `vendor?minorversion=75&requestid=${v}`, 'V with Id', 'that body V', 'refuse', 'a create body with an `Id`'],
    ['POST', `vendor?minorversion=75&requestid=${v}&format=json`, 'V', 'V', 'refuse', 'another query key'],
    ['POST', `vendor?minorversion=75&requestid=${v}`, 'V', 'V, used', 'refuse', 'a replay'],
    ['POST', `purchase?operation=delete&minorversion=75&requestid=${p}`, 'P', 'P', 'refuse', 'another operation'],
    ['POST', `purchase?operation=void&minorversion=75&requestid=${p}`, 'P', 'P', 'refuse', '`operation=void`'],
    ['POST', `purchase?operation=update&minorversion=75&requestid=${p}&include=void`, 'P', 'P', 'refuse', '`include=void`'],
    ['POST', `purchase/6101/send?operation=update&minorversion=75&requestid=${p}`, 'P', 'P', 'refuse', 'a `/send` path'],
    ['POST', `vendor?minorversion=75&requestid=${v}&sendTo=x`, 'V', 'V', 'refuse', '`sendTo`'],
    ['POST', `upload?minorversion=75&requestid=${v}`, 'V', 'that body V', 'refuse', 'an upload'],
    ['POST', 'vendor?minorversion=75&requestid=x', 'V', 'V', 'refuse', 'a `requestid` not of its form'],
    ['POST', `vendor?minorversion=75&requestid=${c}`, 'V', 'V', 'refuse', "a `requestid` the capability doesn't hold, another attempt's"],
    ['POST', `${HOST}/v3/company/9990000000000001/vendor?minorversion=75&requestid=${v}`, 'V', 'V', 'refuse', 'another realm'],
    ['POST', 'vendor?minorversion=75', 'V', 'V', 'refuse', 'no `requestid`'],
    ['POST', `vendor?minorversion=75&requestid=${v}&minorversion=75`, 'V', 'V', 'refuse', 'a key repeated'],
    ['POST', `vendor?minorversion=75&requestid=${v}`, 'V', 'none', 'refuse', 'no capability'],
    ['POST', `vendor?minorversion=75&requestid=${v}`, 'V', 'V, for usb-club', 'refuse', "another company's capability"],
    ['POST', `vendor?minorversion=75&requestid=${v}`, 'V', 'V, expired', 'refuse', 'an expired capability'],
    ['POST', `vendor?minorversion=75&requestid=${v}`, 'V with DisplayName changed', 'V', 'refuse', 'a body changed after the check'],
    ['POST', `invoice?minorversion=75&requestid=${v}`, 'V', 'that body V', 'refuse', 'an entity outside the list'],
    ['POST', `batch?minorversion=75&requestid=${v}`, 'V', 'that body V', 'refuse', 'a batch'],
    ['GET', 'vendor/5101?minorversion=75', '—', '—', 'allow', "a vendor's by-id read"],
    ['GET', 'invoice/7001?minorversion=75', '—', '—', 'allow', "an invoice's by-id read, for the rules"],
    ['GET', 'employee/9?minorversion=75', '—', '—', 'refuse', 'an entity outside the list'],
  ];

  it('33 rows; the requestids are the ones §25 writes', () => {
    expect(ROWS).toHaveLength(33);
    expect([v, p, c, i]).toEqual([
      '7953021259df362b13c7e60028aa7ce43f8c69a2',
      '05695dc0d334eceaaee311d63abed29de36ba9b8',
      '5aff0a8925d2f41610036d34157bb3c4035c0fe6',
      'd145d9e98f512947d290bd52e2a805e6eac234e4',
    ]);
  });

  it.each(ROWS)('%s %s, %s, capability %s: %s (%s)', (method, rest, body, cap, decision) => {
    const data = body === '—' ? undefined : JSON.stringify(BODIES[body]);
    const registry = new Held();
    const named = /^(?:that body )?([VPCI])(?:, (.*))?$/.exec(cap);
    // `used` and `expired` (the registry's own rule, guard-checked.test.ts) leave nothing to take.
    if (named !== null && named[2] !== 'used' && named[2] !== 'expired') {
      const [entity, own, general] = CAPS[named[1]];
      registry.hold(entity, cap.startsWith('that body') ? data! : JSON.stringify(own), general, named[2] === 'for usb-club' ? 'usb-club' : COMPANY);
    }
    const request = { method, url: rest.startsWith('https:') ? rest : `${U}/${rest}`, data };
    const ctx = context();
    const own = decideGeneral(request, ctx, { company, registry });
    expect(('match' in own ? decide(request, ctx) : own).allow).toBe(decision === 'allow');
  });
});

describe('what is allowed', () => {
  it.each(ENTITIES)('%s: a create, and an update in its form (%s), each answering write-update with the URL as given', (entity, form) => {
    const create: Write = { ...CREATE, entity, requestid: key(entity), query: `minorversion=75&requestid=${key(entity)}` };
    const update = updateOf(entity, { Id: '7', SyncToken: '2', sparse: form === 'sparse' }, 'update', entity === 'item' ? `&${INCLUDE}` : '');
    for (const w of [create, update]) {
      const { decision, left, taken, request } = ask(w);
      expect(decision).toEqual({ allow: true, rule: 'write-update', text: request.url, url: request.url });
      expect([left, taken]).toEqual([0, 1]);
    }
    expectRefused(update, { text: JSON.stringify({ Id: '7', SyncToken: '2', sparse: form !== 'sparse' }) });
  });

  it.each(ENTITIES.filter(([, form]) => form === 'sparse'))('%s: sparse false under a clearing capability only, sparse true under an update one only', (entity) => {
    const clearing = updateOf(entity, { Id: '7', SyncToken: '2', sparse: false }, 'clearing');
    expect(ask(clearing).decision).toMatchObject({ allow: true, rule: 'write-update' });
    expectRefused(clearing, { cap: { form: 'update' } });
    expectRefused(updateOf(entity, { Id: '7', SyncToken: '2', sparse: true }), { cap: { form: 'clearing' } });
  });

  it('the query keys in any order', () => {
    const parts = [...ITEM.query.split('&')];
    for (let i = 0; i < parts.length; i++) {
      const query = [...parts.slice(i), ...parts.slice(0, i)].join('&');
      expect(ask(ITEM, { query }).decision).toMatchObject({ allow: true });
      expect(ask(ITEM, { query: query.split('&').reverse().join('&') }).decision).toMatchObject({ allow: true });
    }
  });

  it('a lower-case method, and other headers', () => {
    expect(ask(CREATE, { method: 'post', headers: { Accept: 'application/json', 'X-Api-Key-Id': 'k' } }).decision).toMatchObject({ allow: true });
  });

  it('one capability, one write: the same request again is refused', () => {
    const registry = new Held().hold('vendor', JSON.stringify(V), CREATE);
    const request = { method: 'POST', url: `${U}/vendor?${CREATE.query}`, data: JSON.stringify(V) };
    const decided = [1, 2].map(() => decideGeneral(request, context(), { company, registry }).valueOf());
    expect(decided).toEqual([expect.objectContaining({ allow: true }), refused('write-update')]);
  });
});

describe('each condition on its own', () => {
  const r = CREATE.requestid;
  const u = PURCHASE.requestid;
  // Every case: the capability is for exactly the body sent, its entity, form and requestid, so only the named thing refuses it.
  it.each([
    ['operation=delete', PURCHASE, { query: `operation=delete&minorversion=75&requestid=${u}` }],
    ['operation=void', PURCHASE, { query: `operation=void&minorversion=75&requestid=${u}` }],
    ['operation=update and delete', PURCHASE, { query: `${PURCHASE.query}&operation=delete` }],
    ['operation=update twice', PURCHASE, { query: `${PURCHASE.query}&operation=update` }],
    ['operation=delete on a create body', CREATE, { query: `${CREATE.query}&operation=delete` }],
    ['operation=update and void', PURCHASE, { query: `${PURCHASE.query}&operation=void` }],
    ['operation=void on a create body', CREATE, { query: `${CREATE.query}&operation=void` }],
    ['a re-cased operation', PURCHASE, { query: `operation=Update&minorversion=75&requestid=${u}` }],
    ['an encoded operation', PURCHASE, { query: `operation=%75pdate&minorversion=75&requestid=${u}` }],
    ['include=void', PURCHASE, { query: `${PURCHASE.query}&include=void` }],
    ['include=void on a create', CREATE, { query: `${CREATE.query}&include=void` }],
    ['include=void on an item, beside its own', ITEM, { query: `${ITEM.query}&include=void` }],
    ['include=void on an item, in place of its own', ITEM, { query: ITEM.query.replace(INCLUDE, 'include=void') }],
    ['include twice on an item', ITEM, { query: `${ITEM.query}&${INCLUDE}` }],
    ['both values in one include', ITEM, { query: `${ITEM.query},void` }],
    ['sendTo', CREATE, { query: `${CREATE.query}&sendTo=a@example.test` }],
    ['sendTo on an update', PURCHASE, { query: `${PURCHASE.query}&sendTo=a@example.test` }],
    ['an unlisted query key', CREATE, { query: `${CREATE.query}&format=json` }],
    ['an unlisted query key on an update', PURCHASE, { query: `format=json&${PURCHASE.query}` }],
    ['an empty pair', CREATE, { query: `${CREATE.query}&` }],
    ['another minor version', CREATE, { query: `minorversion=74&requestid=${r}` }],
    ['no minor version', CREATE, { query: `requestid=${r}` }],
    ['two minor versions', CREATE, { query: `${CREATE.query}&minorversion=74` }],
    ['no requestid', CREATE, { query: 'minorversion=75' }],
    ['no requestid on an update', PURCHASE, { query: 'operation=update&minorversion=75' }],
    ['a requestid twice', CREATE, { query: `${CREATE.query}&requestid=${r}` }],
    ['two requestids', CREATE, { query: `${CREATE.query}&requestid=${u}` }],
    ['a fragment', CREATE, { query: `${CREATE.query}#x` }],
    ['a trailing newline', CREATE, { query: `${CREATE.query}\n` }],
    ['a trailing space', CREATE, { query: `${CREATE.query} ` }],
    ['a /send path', PURCHASE, { path: 'purchase/6101/send' }],
    ['a /send path with no id', PURCHASE, { path: 'purchase/send' }],
    ['an id segment', PURCHASE, { path: 'purchase/6101' }],
    ['a trailing slash', CREATE, { path: 'vendor/' }],
    ['a capital', CREATE, { path: 'Vendor', cap: { entity: 'Vendor' } }],
    ['an encoded letter', CREATE, { path: '%76endor' }],
    ['a doubled slash', CREATE, { path: '/vendor' }],
    ['a dot segment', CREATE, { path: 'x/../vendor' }],
    ['/batch', CREATE, { path: 'batch', cap: { entity: 'batch' } }],
    ['upload', CREATE, { path: 'upload', cap: { entity: 'upload' } }],
    ['an unlisted entity: invoice, which is only read', CREATE, { path: 'invoice', cap: { entity: 'invoice' } }],
    ['an unlisted entity: payment', CREATE, { path: 'payment', cap: { entity: 'payment' } }],
    ['an unlisted entity: employee', CREATE, { path: 'employee', cap: { entity: 'employee' } }],
    ['an entity that only starts as one listed', CREATE, { path: 'vendors', cap: { entity: 'vendors' } }],
    ['an entity on Object.prototype', CREATE, { path: 'constructor', cap: { entity: 'constructor' } }],
    ['a create body with Id', CREATE, { text: JSON.stringify({ ...V, Id: '5101' }) }],
    ['a create body with a null Id', CREATE, { text: JSON.stringify({ ...V, Id: null }) }],
    ['an update body without Id', PURCHASE, { text: JSON.stringify({ ...P, Id: undefined }) }],
    ['an update body with a number Id', PURCHASE, { text: JSON.stringify({ ...P, Id: 6101 }) }],
    ['an update body without SyncToken', PURCHASE, { text: JSON.stringify({ ...P, SyncToken: undefined }) }],
    ['an update body with a number SyncToken', PURCHASE, { text: JSON.stringify({ ...P, SyncToken: 5 }) }],
    ['no sparse on a full-record entity', PURCHASE, { text: JSON.stringify({ ...P, sparse: undefined }) }],
    ['no sparse on a sparse entity', CUSTOMER, { text: JSON.stringify({ ...C, sparse: undefined }) }],
    ['sparse a truthy string', CUSTOMER, { text: JSON.stringify({ ...C, sparse: 'true' }) }],
    ['sparse 0', PURCHASE, { text: JSON.stringify({ ...P, sparse: 0 }) }],
    ['sparse true on a full-record entity', PURCHASE, { text: JSON.stringify({ ...P, sparse: true }) }],
    ['sparse false on a sparse entity without the clearing mark', CUSTOMER, { text: JSON.stringify({ ...C, sparse: false }) }],
    ['a body of null', CREATE, { text: 'null' }],
    ['a body of an array', CREATE, { text: '[{}]' }],
    ['a body of a string', CREATE, { text: '"x"' }],
    ['no body', CREATE, { data: undefined }],
    ['a body not a string', CREATE, { data: V }],
    ['another realm', CREATE, { url: `${HOST}/v3/company/9990000000000001/vendor?${CREATE.query}` }],
    ['a realm that extends the call\'s', CREATE, { url: `${U}1/vendor?${CREATE.query}` }],
    ['http', CREATE, { url: `${U.replace('https:', 'http:')}/vendor?${CREATE.query}` }],
    ['another host', CREATE, { url: `https://evil.example.test/v3/company/${REALM}/vendor?${CREATE.query}` }],
    ['the host as a prefix', CREATE, { url: `${HOST}.evil.example.test/v3/company/${REALM}/vendor?${CREATE.query}` }],
    ['a dot of the host as another letter', CREATE, { url: `https://quickbooksXapi.intuit.com/v3/company/${REALM}/vendor?${CREATE.query}` }],
    ['a written port', CREATE, { url: `${HOST}:443/v3/company/${REALM}/vendor?${CREATE.query}` }],
    ['userinfo', CREATE, { url: `https://u:p@quickbooks.api.intuit.com/v3/company/${REALM}/vendor?${CREATE.query}` }],
    ['a leading space', CREATE, { url: ` ${U}/vendor?${CREATE.query}` }],
    ['outside a call', CREATE, { ctx: { callRecord: () => undefined } }],
    ['a call with no company', CREATE, { company: () => undefined }],
    ['a call whose company is not a string', CREATE, { company: () => 5 as unknown as string, cap: { company: 5 as unknown as string } }],
    ['a realm check that answers 1, not true', CREATE, { ctx: { allowedRealm: () => 1 as unknown as boolean } }],
    ['a call whose company is empty', CREATE, { company: () => '', cap: { company: '' } }],
    ['no capability', CREATE, { cap: null }],
    ['a capability for a body since changed', CREATE, { cap: { body: JSON.stringify({ DisplayName: 'x' }) } }],
    ['a capability for the same JSON in other bytes', CREATE, { cap: { body: JSON.stringify(V, null, 1) } }],
    ['the same JSON sent in other bytes than the capability\'s', CREATE, { text: JSON.stringify(V, null, 1), cap: { body: JSON.stringify(V) } }],
    ['a capability for another entity', CREATE, { cap: { entity: 'customer' } }],
    ['a capability for another operation', CREATE, { cap: { form: 'update' } }],
    ['an update under a create\'s capability', PURCHASE, { cap: { form: 'create' } }],
    ['a capability for another requestid', CREATE, { cap: { requestid: u } }],
    ['a capability for another company', CREATE, { cap: { company: 'usb-club' } }],
  ] as Array<[string, Write, Change]>)('%s is refused', (_name, w, change) => expectRefused(w, change));

  it.each([
    ['39 characters', r.slice(1)],
    ['41 characters', `${r}0`],
    ['upper case', r.toUpperCase()],
    ['a letter past f', `g${r.slice(1)}`],
    ['empty', ''],
  ])('a requestid of %s is refused, its capability for exactly that', (_name, requestid) => {
    expectRefused(CREATE, { query: `minorversion=75&requestid=${requestid}`, cap: { requestid } });
  });

  it.each([
    ['an item update without include', ITEM, { query: ITEM.query.replace(`&${INCLUDE}`, '') }],
    ['include on an item create', { ...CREATE, entity: 'item' }, { query: `${CREATE.query}&${INCLUDE}` }],
    ...ENTITIES.filter(([entity]) => entity !== 'item').map(([entity, form]) => {
      const w = updateOf(entity, { Id: '7', SyncToken: '2', sparse: form === 'sparse' });
      return [`include on a ${entity} update`, w, { query: `${w.query}&${INCLUDE}` }];
    }),
  ] as Array<[string, Write, Change]>)('%s is refused as item-include', (_name, w, change) => expectRefused(w, change, 'item-include'));

  it.each([
    ['X-Api-Key', { headers: { 'X-Api-Key': 'k' } }, 'credential-crossing'],
    ['x-api-key with a space axios trims', { headers: { ' x-api-key ': 'k' } }, 'credential-crossing'],
    ['a body that isn\'t JSON', { text: `${JSON.stringify(V)}x` }, 'guard-error'],
    ['a URL that isn\'t a string', { url: 5 as any }, 'guard-error'],
    ['a realm check that throws', { ctx: { allowedRealm: () => { throw new Error('x'); } } }, 'guard-error'],
  ] as Array<[string, Change, string]>)('%s is refused, as %s', (_name, change, rule) => expectRefused(CREATE, change, rule));

  it('a registry that answers anything but true allows nothing', () => {
    const request = { method: 'POST', url: `${U}/vendor?${CREATE.query}`, data: JSON.stringify(V) };
    for (const take of [() => 1, () => 'true', () => undefined]) expect(decideGeneral(request, context(), { company, registry: { take: take as any } })).toEqual(refused('write-update'));
  });

  it.each(['PUT', 'PATCH', 'DELETE', 'POSTS', 'XPOST'])('%s is left to 291\'s rules, which refuse it', (method) => {
    const { decision, request } = ask(PURCHASE, { method });
    expect(decision).toEqual({ match: false });
    expect(decide(request, context()).allow).toBe(false);
  });

  it('a POST whose params are null has none', () => {
    expect(ask(CREATE, { params: null }).decision).toMatchObject({ allow: true, rule: 'write-update' });
  });

  it('the request is read once, so a getter can\'t answer the checks one URL or body and the send another', () => {
    for (const method of ['POST', 'GET']) {
      let reads = 0;
      const url = method === 'POST' ? `${U}/vendor?${CREATE.query}` : `${U}/vendor/5101?minorversion=75`;
      // A by-id read's empty body is compared three times if read from the request itself.
      const data = method === 'POST' ? JSON.stringify(V) : '';
      const request = { method, headers: {}, get data() { reads += 1; return data; }, get url() { reads += 1; return url; } };
      const registry = new Held().hold('vendor', JSON.stringify(V), { form: 'create', requestid: CREATE.requestid });
      expect(decideGeneral(request, context(), { company, registry })).toMatchObject({ allow: true });
      expect(decideGeneralDry(request, context(), { company })).toMatchObject({ rule: method === 'POST' ? 'write-update' : 'general-by-id' });
      // Once each for the real decision and the dry one: url and data, two reads each.
      expect([method, reads]).toEqual([method, 4]);
    }
  });

  it('a POST with params is left to 291\'s rules, which refuse it', () => {
    const { decision, request, left } = ask(CREATE, { params: { a: 1 } });
    expect([decision, left]).toEqual([{ match: false }, 1]);
    expect(decide(request, context()).allow).toBe(false);
  });
});

describe('the by-id reads', () => {
  const byId = (over: GuardRequest = {}, ctx: Partial<GuardContext> = {}) => decideGeneral({ method: 'GET', url: `${U}/vendor/5101?minorversion=75`, ...over }, context(ctx), { company, registry: new Held() });

  it.each([...ENTITIES.map(([entity]) => entity), 'invoice'])('%s is allowed', (entity) => {
    const url = `${U}/${entity}/5?minorversion=75`;
    expect(byId({ url })).toEqual({ allow: true, rule: 'general-by-id', text: url, url });
  });

  it.each(['payment', 'employee', 'customers', 'estimate', 'Vendor', 'companyinfo'])('%s is not one: 291\'s rules refuse it', (entity) => {
    const request = { method: 'GET', url: `${U}/${entity}/5?minorversion=75` };
    expect(byId(request)).toEqual({ match: false });
    expect(decide(request, context()).allow).toBe(false);
  });

  it.each([
    ['another minor version', `${U}/vendor/5?minorversion=74`],
    ['another key', `${U}/vendor/5?minorversion=75&format=json`],
    ['a non-digit id', `${U}/vendor/5a?minorversion=75`],
    ['no id', `${U}/vendor/?minorversion=75`],
    ['21 digits', `${U}/vendor/${'1'.repeat(21)}?minorversion=75`],
    ['a further segment', `${U}/vendor/5/pdf?minorversion=75`],
    ['a fragment', `${U}/vendor/5?minorversion=75#x`],
    ['http', `${U.replace('https:', 'http:')}/vendor/5?minorversion=75`],
    ['a newline after it', `${U}/vendor/5?minorversion=75\n`],
  ])('%s is refused', (_name, url) => {
    const own = byId({ url });
    expect('match' in own ? decide({ method: 'GET', url }, context()).allow : own.allow).toBe(false);
  });

  it('another realm, outside a call, an X-Api-Key and a body are refused, each by its rule', () => {
    expect(byId({ url: `${U}1/vendor/5?minorversion=75` })).toEqual(refused('general-by-id'));
    expect(byId({}, { callRecord: () => undefined })).toEqual(refused('general-by-id'));
    expect(byId({ headers: { 'x-api-key': 'k' } })).toEqual(refused('credential-crossing'));
    expect(byId({ data: 'x' })).toEqual(refused('body'));
    for (const data of [null, '']) expect(byId({ data })).toMatchObject({ allow: true });
    expect(byId({}, { allowedRealm: () => 1 as unknown as boolean })).toEqual(refused('general-by-id'));
    expect(byId({ params: null })).toMatchObject({ allow: true, rule: 'general-by-id' });
  });

  it.each(['PUT', 'PATCH', 'DELETE', 'HEAD', 'XGET', 'GETX', 'GET '])('%s of a by-id URL is not one: 291\'s rules refuse it', (method) => {
    expect(byId({ method })).toEqual({ match: false });
    expect(decide({ method, url: `${U}/vendor/5101?minorversion=75` }, context()).allow).toBe(false);
  });

  it('a lower-case get is one, as 291 reads a method', () => {
    expect(byId({ method: 'get' })).toMatchObject({ allow: true, rule: 'general-by-id' });
  });

  it('one with params is left to 291\'s rules, which refuse it: http-guard.ts could not send it', () => {
    const request: GuardRequest = { method: 'GET', url: `${U}/vendor/5101?minorversion=75`, params: { a: 1 } };
    expect(byId({ params: { a: 1 } })).toEqual({ match: false });
    expect(decide(request, context()).allow).toBe(false);
  });
});

describe('the queries', () => {
  const statement = (entity: string, n = 20) => `${U}/query?query=${encodeURIComponent(`select * from ${entity} maxresults ${n}`)}&minorversion=75`;
  const query = (url: string, ctx: GuardContext, over: GuardRequest = {}) => decideGeneral({ method: 'GET', url, ...over }, ctx, { company, registry: new Held() });
  const made = (n: number, status: number | null = 200) => context({ callRecord: () => ({ queries: Array.from({ length: n }, () => ({ entity: 'bill', url: statement('Bill'), status })) }) });

  it('20 a call, one entity\'s or the same one again among them; the 21st is query-limit', () => {
    expect(GENERAL_QUERIES).toBe(20);
    const record = newCallRecord();
    const ctx = context({ callRecord: () => record });
    const urls = Array.from({ length: 21 }, (_, i) => statement(i % 2 ? 'Bill' : 'Invoice', i < 4 ? 1 : i));
    const decided = urls.map((url) => {
      const own = query(url, ctx);
      if ('allow' in own && own.allow) record.queries.push({ entity: own.entity!, url: own.url, status: 200 });
      return own;
    });
    expect(decided.slice(0, 20)).toEqual(urls.slice(0, 20).map((url, i) => ({ allow: true, rule: 'general-query', text: url, url: new URL(url).href, entity: i % 2 ? 'bill' : 'invoice' })));
    expect(decided[20]).toEqual(refused('query-limit'));
    expect(record.queries).toHaveLength(20);
  });

  it('a resend after a 401 or 429 counts too', () => {
    for (const status of [401, 429]) {
      expect(query(statement('Bill'), made(19, status))).toMatchObject({ allow: true });
      expect(query(statement('Bill'), made(20, status))).toEqual(refused('query-limit'));
    }
  });

  it.each([
    ['a statement §6 refuses', `${U}/query?query=${encodeURIComponent('select * from Bill')}&minorversion=75`],
    ['another key', `${statement('Bill')}&include=void`],
    ['another realm', statement('Bill').replace(REALM, '9990000000000001')],
  ])('%s is refused as §6 says', (_name, url) => {
    expect(query(url, made(0))).toEqual({ match: false });
    expect(decide({ method: 'GET', url }, made(0)).allow).toBe(false);
  });

  it('one with params is refused here: http-guard.ts could not send it', () => {
    expect(query(`${U}/query`, made(0), { params: { query: 'select * from Bill maxresults 20', minorversion: 75 } })).toEqual(refused('general-query'));
  });

  it('read mode and categorize keep one a call for each entity', () => {
    const record = { queries: [{ entity: 'bill', url: statement('Bill'), status: 200 }] };
    const ctx = context({ callRecord: () => record });
    const request = { method: 'GET', url: statement('Bill', 7) };
    expect(decide(request, ctx)).toEqual(refused('query'));
    expect(decideWrite(request, ctx, { company, registry: { has: () => true, take: () => true } })).toEqual({ match: false });
  });
});

describe('what stays 291\'s', () => {
  it.each([
    ['companyinfo', `${U}/companyinfo/${REALM}?minorversion=75`],
    ['preferences', `${U}/preferences?minorversion=75`],
    ['stacks', `https://stacks.example.test/api/qbo/access_token?enterprise=${COMPANY}`],
  ])('%s is left to them, and allowed', (rule, url) => {
    const request = { method: 'GET', url };
    expect(decideGeneral(request, context(), { company, registry: new Held() })).toEqual({ match: false });
    expect(decide(request, context())).toMatchObject({ allow: true, rule });
  });

  it('a report is refused', () => {
    expect(decideGeneral({ method: 'GET', url: `${U}/reports/ProfitAndLoss?minorversion=75` }, context(), { company, registry: new Held() })).toEqual(refused('reports'));
  });

  it('categorize\'s rules allow none of the general forms', () => {
    const registry = { has: () => true, take: () => true };
    for (const w of [CREATE, PURCHASE, CUSTOMER, ITEM]) {
      expect(decideWrite({ method: 'POST', url: `${U}/${w.entity}?${w.query}`, data: JSON.stringify(w.body) }, context(), { company, registry })).toEqual(refused('write-update'));
    }
    // Categorize's own body on the general URL: only the requestid refuses it.
    expect(decideWrite({ method: 'POST', url: `${U}/purchase?${PURCHASE.query}`, data: JSON.stringify({ ...P, sparse: true }) }, context(), { company, registry })).toEqual(refused('write-update'));
    expect(decideWrite({ method: 'GET', url: `${U}/vendor/5?minorversion=75` }, context(), { company, registry })).toEqual({ match: false });
  });
});

describe('the dry decision', () => {
  const dry = (request: GuardRequest, ctx = context()) => decideGeneralDry(request, ctx, { company });

  it.each([
    ['create', CREATE],
    ['update', PURCHASE],
    ['update', CUSTOMER],
    ['update', ITEM],
    ['clearing', updateOf('customer', { ...C, sparse: false }, 'clearing')],
  ] as Array<[string, Write]>)('a %s needs its capability, whose form it names', (form, w) => {
    const url = `${U}/${w.entity}?${w.query}`;
    expect(dry({ method: 'POST', url, data: JSON.stringify(w.body) })).toEqual({ answer: 'allowed-with-capability', rule: 'write-update', form, text: url, url });
  });

  it('anything else as the rules decide it, 291\'s included, with no `allow`', () => {
    expect(dry({ method: 'GET', url: `${U}/vendor/5?minorversion=75` })).toMatchObject({ answer: 'allow', rule: 'general-by-id' });
    expect(dry({ method: 'GET', url: `${U}/preferences?minorversion=75` })).toMatchObject({ answer: 'allow', rule: 'preferences' });
    expect(dry({ method: 'GET', url: `${U}/payment/5?minorversion=75` })).toEqual({ answer: 'refuse', rule: 'entity-by-id' });
    expect(dry({ method: 'POST', url: `${U}/vendor?minorversion=75`, data: '{}' })).toEqual({ answer: 'refuse', rule: 'write-update' });
    expect(dry({ method: 'POST', url: `${U}/vendor?${CREATE.query}`, data: '{' })).toEqual({ answer: 'refuse', rule: 'guard-error' });
  });
});
