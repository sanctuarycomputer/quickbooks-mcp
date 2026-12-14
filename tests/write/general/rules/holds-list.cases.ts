// Sanctuary Computer (quickbooks-mcp-442): the Stacks holds on list records (spec A2.8, A3.4 to A3.6, A4.3 to A4.5 and A1.5 for these
// judges; plan P8, P9, P11, U2 and Review focus 2, 4 and 5).
import { create, createWhole, expense, stored, update, type Case, type GeneralWrite, type Lookup, type Reads, type Rec, type Refusal } from './rig.js';

const by = (judge: string) => (name: string) => ({ judge, reason: 'write:stacks-synced', case: name });
const vendor = by('holdVendor');
const account = by('holdAccount');
const customer = by('holdCustomer');
const item = by('holdItem');

const off = { Active: false };
const on = { Active: true };
const phone = { PrimaryPhone: { FreeFormNumber: '555' } };

const notMade: Partial<Reads> = { created: { created: false, settled_by: null } };
const settledByRead: Partial<Reads> = { created: { created: true, settled_by: 'read' } };

/** A refused write and its clean twin, which is the same write or the same reads without the refused part. */
const twin = (name: string, refused: Refusal, [write, reads]: [GeneralWrite, Partial<Reads>?], [clean, cleanReads]: [GeneralWrite, Partial<Reads>?]): Case => ({
  name,
  write,
  reads,
  refused,
  clean: { write: clean, reads: cleanReads },
});

const VENDOR: Case[] = [
  // T5-3: AcctNum holds only an Account.
  { name: 'vendor: created with an AcctNum passes: only an Account is held to it', write: createWhole('Vendor', { AcctNum: '6000' }) },
  ...[
    ['55', 'an open'],
    ['56', 'a paid'],
    ['055', 'an open, its id with a zero,'],
  ].map(([Id, what]) =>
    twin(`vendor: ${what} Stacks bill names one made inactive`, vendor('vendor-billed'), [update('Vendor', stored('Vendor', { Id }), off)], [update('Vendor', stored('Vendor'), off)]),
  ),
  { name: 'vendor: one a Stacks bill names, renamed, passes', write: update('Vendor', stored('Vendor', { Id: '55' }), { DisplayName: 'Paper Mill Two' }) },
];

const numbered = stored('Account', { AcctNum: '6000' });
const usedBy = (accountId: string): Partial<Reads> => ({ recentStacksBills: [{ Id: '902', Line: [expense('10')] }, { Id: '903', DocNumber: 'Stacks_12', Line: [expense('10'), expense(accountId)] }] });
const ACCOUNT: Case[] = [
  twin('account: a create giving AcctNum', account('number'), [createWhole('Account', { AcctNum: '6000' })], [createWhole('Account', { AcctNum: '' })]),
  twin('account: AcctNum changed', account('number'), [update('Account', numbered, { AcctNum: '6010' })], [update('Account', numbered, { AcctNum: '6000' })]),
  twin('account: AcctNum given', account('number'), [update('Account', stored('Account'), { AcctNum: '6000' })], [update('Account', stored('Account'), { Description: 'x' })]),
  twin('account: AcctNum cleared', account('number'), [update('Account', numbered, {}, { clears: ['AcctNum'] })], [update('Account', numbered, {})]),
  twin('account: a numbered account made inactive', account('numbered'), [update('Account', numbered, off)], [update('Account', stored('Account'), off)]),
  twin('account: one a recent Stacks bill line uses made inactive', account('routed'), [update('Account', stored('Account'), off), usedBy('77')], [update('Account', stored('Account'), off), usedBy('38')]),
  twin('account: the same, named 077 on the line', account('routed'), [update('Account', stored('Account'), off), usedBy('077')], [update('Account', stored('Account'), off), usedBy('38')]),
  twin('account: one stored as 077 a recent Stacks bill line names 77, made inactive', account('routed'), [update('Account', stored('Account', { Id: '077' }), off), usedBy('77')], [update('Account', stored('Account', { Id: '077' }), off), usedBy('38')]),
  // T4-9: two conditions met at once answer the earlier.
  twin('account: AcctNum changed and made inactive, a recent Stacks bill line using it: number first', account('number'), [update('Account', numbered, { AcctNum: '6010', Active: false }), usedBy('77')], [update('Account', stored('Account'), off), usedBy('38')]),
  twin('account: a numbered one a recent Stacks bill line uses, made inactive: numbered first', account('numbered'), [update('Account', numbered, off), usedBy('77')], [update('Account', stored('Account'), off), usedBy('38')]),
  { name: 'account: one a recent Stacks bill line uses, renamed, passes', write: update('Account', numbered, { Name: 'Software Two' }), reads: usedBy('77') },
];

const acme = (over: Rec = {}): Partial<Reads> => ({ customers: [{ Id: '202', CompanyName: 'ACME', ...over }] });
const named: Partial<Reads> = { invoices: [{ Id: '5001' }] };
const tokens = ['automator:forecast_mapping:12', 'automator:payment_term:30'];
const CUSTOMER_CHANGES: [string, Rec][] = [
  ['Notes', { Notes: 'Call first' }],
  ['CompanyName', { CompanyName: 'Beta Studio' }],
  ['DisplayName', { DisplayName: 'Beta Studio' }],
];
const ofCustomer = (fields: Rec, over: Rec = {}, op?: string): GeneralWrite => update('Customer', stored('Customer', over), fields, { op });
const CUSTOMER: Case[] = [
  // FA3: every other customer is looked at, not the first alone.
  ((): Case => {
    const reads = (CompanyName: string): Partial<Reads> => ({ customers: [{ Id: '202', CompanyName: 'Beta' }, { Id: '203', CompanyName }] });
    const write = create('Customer', { CompanyName: 'Acme' });
    return twin('customer: created with the CompanyName of the second customer', customer('company-name'), [write, reads('ACME')], [write, reads('Gamma')]);
  })(),
  ...CUSTOMER_CHANGES.flatMap(([key, fields]) => [
    twin(`customer: ${key} changed on one not made`, customer('not-made'), [ofCustomer(fields), notMade], [ofCustomer(fields)]),
    twin(`customer: ${key} changed on a made one an Invoice names`, customer('invoiced'), [ofCustomer(fields), named], [ofCustomer(fields)]),
  ]),
  twin('customer: Notes cleared on one not made', customer('not-made'), [update('Customer', stored('Customer', { Notes: 'x' }), {}, { clears: ['Notes'] }), notMade], [ofCustomer(phone), notMade]),
  twin('customer: a made one an Invoice names made inactive', customer('invoiced'), [ofCustomer(off), named], [ofCustomer(off)]),
  // A2.8: a create settled by a read is held as not made; a confirm opens only `inactive`.
  twin('customer: renamed, its create settled by a read', customer('not-made'), [ofCustomer({ DisplayName: 'Beta Studio' }), settledByRead], [ofCustomer({ DisplayName: 'Beta Studio' })]),
  twin(
    'customer: made inactive by a confirmed undo, an Invoice naming it',
    customer('invoiced'),
    [ofCustomer(off), { ...settledByRead, ...named, confirmed: true }],
    [ofCustomer(off), { ...settledByRead, confirmed: true }],
  ),
  { name: 'customer: a phone edit on one not made, an Invoice naming it, passes', write: ofCustomer(phone), reads: { ...notMade, ...named } },
  // The token.
  ...tokens.flatMap((token) => [
    twin(`customer: created with Notes ${token}`, customer('token'), [createWhole('Customer', { Notes: `Net 30\n${token}` })], [createWhole('Customer', { Notes: 'Net 30' })]),
    twin(`customer: Notes changed to one with ${token} after a space`, customer('token'), [ofCustomer({ Notes: `Net 30 ${token}` })], [ofCustomer({ Notes: 'Net 30' })]),
    twin(`customer: Notes changed to ${token}`, customer('token'), [ofCustomer({ Notes: token })], [ofCustomer({ Notes: 'Net 30' })]),
    { name: `customer: a phone edit with Notes ${token} stored passes`, write: ofCustomer(phone, { Notes: token }), reads: { ...notMade, ...named } } as Case,
    { name: `customer: an inactive one with Notes ${token} left inactive passes`, write: ofCustomer(phone, { Notes: token, Active: false }) } as Case,
    ...['update', 'restore'].map((op) =>
      twin(`customer: made active by ${op} with Notes ${token} stored`, customer('token'), [ofCustomer(on, { Notes: token, Active: false }, op)], [ofCustomer(on, { Active: false }, op)]),
    ),
  ]),
  { name: 'customer: Notes with the token in another case, and inside a word, pass', write: createWhole('Customer', { Notes: 'Automator:forecast_mapping:12 xautomator:payment_term:30' }) },
  // The company name.
  ...(
    [
      ['CompanyName "Acme, Inc."', { CompanyName: 'Acme, Inc.' }],
      ['only a DisplayName', { DisplayName: 'Acme' }],
      ['an empty CompanyName and a DisplayName', { CompanyName: '', DisplayName: 'Acme' }],
      ['only a GivenName and a FamilyName', { GivenName: 'Ac', FamilyName: 'Me' }],
      ['a GivenName and a Suffix', { GivenName: 'Acme', Suffix: 'Inc' }],
      ['name parts, an empty one folding to nothing', { Suffix: 'E', FamilyName: 'M', MiddleName: 'C', GivenName: '', Title: 'A' }],
      ['a DisplayName Acme before a GivenName Bob', { DisplayName: 'Acme', GivenName: 'Bob' }],
      ['a blank CompanyName and a DisplayName', { CompanyName: ' ', DisplayName: 'Acme' }],
      ['a blank DisplayName and a GivenName', { DisplayName: ' ', GivenName: 'Acme' }],
    ] as [string, Rec][]
  ).map(([what, fields]) => twin(`customer: created beside ACME with ${what}`, customer('company-name'), [create('Customer', fields), acme()], [create('Customer', fields), acme({ CompanyName: 'Beta' })])),
  twin('customer: created beside ABCDE with its five name parts in order', customer('company-name'), [create('Customer', { Suffix: 'E', FamilyName: 'D', MiddleName: 'C', GivenName: 'B', Title: 'A' }), acme({ CompanyName: 'ABCDE' })], [
    create('Customer', { Suffix: 'E', FamilyName: 'D', MiddleName: 'C', GivenName: 'B', Title: 'A' }),
    acme(),
  ]),
  twin('customer: CompanyName changed to a duplicate', customer('company-name'), [ofCustomer({ CompanyName: 'Acme LLC' }), acme()], [ofCustomer({ CompanyName: 'Acme LLC' })]),
  { name: 'customer: created with DisplayName Bob and GivenName Acme beside ACME passes', write: create('Customer', { DisplayName: 'Bob', GivenName: 'Acme' }), reads: acme() },
  // T4-5: an update that gives no CompanyName is judged on none, not on its DisplayName.
  { name: 'customer: an inactive one with no CompanyName, DisplayName Acme, made active beside ACME passes', write: ofCustomer(on, { CompanyName: undefined, DisplayName: 'Acme', Active: false }), reads: acme() },
  // A create names nothing yet: one made inactive is judgeInactive's alone, though an Invoice is read.
  twin('customer: created inactive with an Invoice read', { judge: 'judgeInactive', reason: 'write:inactive', case: 'create' }, [create('Customer', { CompanyName: 'Beta', Active: false }), named], [create('Customer', { CompanyName: 'Beta' }), named]),
  // T4-9: two conditions met at once answer the earlier.
  twin("customer: Notes given a token on one not made: token first", customer('token'), [ofCustomer({ Notes: tokens[0] }), notMade], [ofCustomer(phone)]),
  // T4-11: a change on one not made is refused not-made before invoices are asked, though an Invoice names it.
  twin('customer: DisplayName changed on one not made an Invoice names: not-made first', customer('not-made'), [ofCustomer({ DisplayName: 'Beta Studio' }), { ...notMade, ...named }], [ofCustomer(phone)]),
  twin('customer: CompanyName changed to a duplicate on one not made: not-made first', customer('not-made'), [ofCustomer({ CompanyName: 'Acme LLC' }), { ...acme(), ...notMade }], [ofCustomer(phone)]),
  twin('customer: CompanyName changed to a duplicate on a made one an Invoice names: invoiced first', customer('invoiced'), [ofCustomer({ CompanyName: 'Acme LLC' }), { ...acme(), ...named }], [ofCustomer(phone)]),
  { name: 'customer: a DisplayName beside ACME passes when a CompanyName is given', write: create('Customer', { CompanyName: 'Beta', DisplayName: 'Acme' }), reads: acme() },
  { name: 'customer: a DisplayName changed to Acme passes: an update is judged on its CompanyName', write: ofCustomer({ DisplayName: 'Acme' }, { CompanyName: undefined }), reads: acme() },
  { name: 'customer: a CompanyName folding to nothing passes beside one that does', write: create('Customer', { CompanyName: '---' }), reads: acme({ CompanyName: '***' }) },
  { name: "customer: another customer's DisplayName alone is no duplicate", write: create('Customer', { CompanyName: 'Acme' }), reads: acme({ CompanyName: undefined, DisplayName: 'Acme' }) },
  { name: 'customer: a phone edit on one whose CompanyName duplicates passes', write: ofCustomer(phone, { CompanyName: 'Acme' }), reads: { ...acme(), ...notMade, ...named } },
  ...['update', 'restore'].map((op) =>
    twin(
      `customer: made active by ${op}, its CompanyName a duplicate; with only its own row, passes`,
      customer('company-name'),
      [ofCustomer(on, { CompanyName: 'Acme', Active: false }, op), acme()],
      [ofCustomer(on, { CompanyName: 'Acme', Active: false }, op), acme({ Id: '0201' })],
    ),
  ),
];

const line = (detail: Rec): Partial<Reads> => ({ invoices: [{ Id: '5001', Line: [{ Amount: 1, DetailType: 'SubTotalLineDetail' }, detail] }] });
const sells = (value: string): Partial<Reads> => line({ SalesItemLineDetail: { ItemRef: { value } } });
const groups = (value: string): Partial<Reads> => line({ GroupLineDetail: { GroupItemRef: { value } } });
const bundles = (value: string): Partial<Reads> => line({ GroupLineDetail: { GroupItemRef: { value: '400' }, Line: [{ SalesItemLineDetail: { ItemRef: { value } } }] } });
const ofItem = (fields: Rec, over: Rec = {}, op?: string): GeneralWrite => update('Item', stored('Item', over), fields, { op });
const ITEM_CHANGES: [string, Rec][] = [
  ['Name', { Name: 'Design Two' }],
  ['FullyQualifiedName', { FullyQualifiedName: 'Studio:Design' }],
  ['ParentRef', { ParentRef: { value: '9' } }],
  ['SubItem', { SubItem: true }],
];
const ITEM: Case[] = [
  // FA3: every invoice is looked at, not the first alone.
  ((): Case => {
    const reads = (value: string): Partial<Reads> => ({ invoices: [...(sells('302').invoices ?? []), ...(sells(value).invoices ?? [])] });
    const write = update('Item', stored('Item'), { Name: 'Design Two' });
    return twin('item: renamed, named by the second invoice', item('invoiced'), [write, reads('301')], [write, reads('303')]);
  })(),
  // T5-3: the name Services holds only an Item.
  { name: 'item: a Class created as Services passes: only an Item is held to the name', write: create('Class', { Name: 'Services' }) },
  ...ITEM_CHANGES.flatMap(([key, fields]) => [
    twin(`item: ${key} changed on one not made`, item('not-made'), [ofItem(fields), notMade], [ofItem(fields)]),
    twin(`item: ${key} changed on a made one an Invoice line names`, item('invoiced'), [ofItem(fields), sells('301')], [ofItem(fields), sells('302')]),
  ]),
  twin('item: renamed, named by a GroupItemRef', item('invoiced'), [ofItem({ Name: 'Design Two' }), groups('301')], [ofItem({ Name: 'Design Two' }), groups('302')]),
  twin('item: renamed, named by an ItemRef nested below', item('invoiced'), [ofItem({ Name: 'Design Two' }), bundles('0301')], [ofItem({ Name: 'Design Two' }), bundles('302')]),
  twin('item: a made one an Invoice line names made inactive', item('invoiced'), [ofItem(off), sells('301')], [ofItem(off), sells('302')]),
  twin('item: renamed, its create settled by a read', item('not-made'), [ofItem({ Name: 'Design Two' }), settledByRead], [ofItem({ Name: 'Design Two' })]),
  twin(
    'item: made inactive by a confirmed undo, an Invoice line naming it',
    item('invoiced'),
    [ofItem(off), { ...settledByRead, ...sells('301'), confirmed: true }],
    [ofItem(off), { ...settledByRead, ...sells('302'), confirmed: true }],
  ),
  { name: 'item: SubItem false given to one that never had it passes', write: ofItem({ SubItem: false }), reads: { ...notMade, ...sells('301') } },
  { name: 'item: a description edit on one not made passes', write: ofItem({ Description: 'x' }), reads: { ...notMade, ...sells('301') } },
  // Active false on one not made is judgeInactive's to refuse, not the hold's.
  twin(
    'item: one not made, an Invoice line naming it, made inactive: judgeInactive alone',
    { judge: 'judgeInactive', reason: 'write:inactive', case: 'not-made' },
    [ofItem(off), { ...notMade, ...sells('301') }],
    [ofItem(off), sells('302')],
  ),
  // The name Services.
  ...['Services', 'Services ', ' Services', 'Services (deleted)', 'Services (deleted) ', 'Services  (deleted)'].map((Name) =>
    twin(`item: created as ${JSON.stringify(Name)}`, item('services'), [createWhole('Item', { Name })], [createWhole('Item', { Name: Name.replace('Services', 'Widgets') })]),
  ),
  twin('item: a made one stored as 0301 renamed, an Invoice line naming 301', item('invoiced'), [ofItem({ Name: 'Design Two' }, { Id: '0301' }), sells('301')], [ofItem({ Name: 'Design Two' }, { Id: '0301' }), sells('302')]),
  twin('item: one not made renamed to Services: services first', item('services'), [ofItem({ Name: 'Services' }), notMade], [ofItem({ Description: 'x' })]),
  twin('item: a made one renamed to Services', item('services'), [ofItem({ Name: 'Services' })], [ofItem({ Name: 'Widgets' })]),
  ...['Services', 'Services (deleted)'].flatMap((Name) =>
    ['update', 'restore'].map((op) =>
      twin(
        `item: an inactive one stored as ${Name} made active by ${op}`,
        item('services'),
        [ofItem(on, { Name, Active: false }, op)],
        [ofItem(on, { Name: Name.replace('Services', 'Widgets'), Active: false }, op)],
      ),
    ),
  ),
  { name: 'item: an inactive Services left inactive passes', write: ofItem({ Description: 'x' }, { Name: 'Services (deleted)', Active: false }) },
  { name: 'item: an active Services edited passes', write: ofItem({ Description: 'x' }, { Name: 'Services' }) },
  ...['services', 'Services (deleted) Two'].map((Name): Case => ({ name: `item: created as ${Name} passes`, write: createWhole('Item', { Name }) })),
];

export const CASES: Case[] = [...VENDOR, ...ACCOUNT, ...CUSTOMER, ...ITEM];

const lookup = (judge: string, write: GeneralWrite, drop: Lookup['drop'], detail: Record<string, string>): Lookup => ({
  name: `${judge}: ${typeof drop === 'string' ? `no ${drop}` : (drop?.join(' ') ?? detail.case)}`,
  judge,
  reason: 'write:stacks-synced',
  write,
  drop,
  detail,
});
export const LOOKUPS: Lookup[] = [
  lookup('holdVendor', update('Vendor', stored('Vendor'), off), 'stacksBills', { case: 'unread', read: 'stacksBills', ids: '57' }),
  lookup('holdVendor', update('Vendor', stored('Vendor'), off), ['stacksBills', '57'], { case: 'unread', read: 'stacksBills', ids: '57' }),
  lookup('holdVendor', update('Vendor', stored('Vendor', { Id: 'x1' }), off), undefined, { case: 'reference' }),
  lookup('holdAccount', update('Account', stored('Account'), off), 'recentStacksBills', { case: 'unread', read: 'recentStacksBills' }),
  lookup('holdCustomer', ofCustomer({ DisplayName: 'Beta' }), 'created', { case: 'unread', read: 'created' }),
  lookup('holdCustomer', ofCustomer(off), 'invoices', { case: 'unread', read: 'invoices' }),
  lookup('holdCustomer', create('Customer', { CompanyName: 'Acme' }), 'customers', { case: 'unread', read: 'customers' }),
  lookup('holdItem', ofItem({ Name: 'Design Two' }), 'created', { case: 'unread', read: 'created' }),
  lookup('holdItem', ofItem(off), 'invoices', { case: 'unread', read: 'invoices' }),
];
