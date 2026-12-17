// Sanctuary Computer (quickbooks-mcp-434): each list call of the contract's, and the refusals its fixtures name, contract 1.4 §22 and §28
// (docs/contracts/quickbooks.md in Stacksbot), through the started server with the real list entities.
import { describe, expect, it, jest } from '@jest/globals';
import type { GeneralScript } from '../receipt-rig.js';
import { writeRig } from '../../write-rig.js';
import { blockOf, fixtureOf, LIST, listWorld, nothingSent, textOf } from './rig.js';

jest.setTimeout(30000);
const rig = writeRig();

/** Each body, written out: nothing here is asked of the code that makes them. */
const BODIES: Record<string, unknown> = {
  'vendor-create': { DisplayName: 'Fixture Vendor' },
  'vendor-update': { Id: '5101', SyncToken: '2', DisplayName: 'Fixture Vendor', Active: true, Balance: 0, CompanyName: 'Fixture Vendor Co', sparse: false },
  'customer-create': { DisplayName: 'Fixture Customer', CompanyName: 'Fixture Customer Co' },
  'customer-update': { Id: '5201', SyncToken: '4', sparse: true, GivenName: 'Ada' },
  'account-create': { Name: 'Fixture Clearing', AccountType: 'Other Current Asset' },
  'account-update': {
    Id: '5301',
    SyncToken: '1',
    Name: 'Fixture Clearing',
    AccountType: 'Other Current Asset',
    AccountSubType: 'OtherCurrentAssets',
    Active: true,
    CurrentBalance: 0,
    Description: 'Clearing for fixtures',
    sparse: false,
  },
  'class-create': { Name: 'Fixture Class' },
  'class-update': { Id: '5401', SyncToken: '0', Name: 'Fixture Class Renamed', Active: true, sparse: false },
  'item-create': { Name: 'Fixture Service', Type: 'Service', IncomeAccountRef: { value: '40' } },
  'item-update': {
    Id: '5501',
    SyncToken: '3',
    Name: 'Fixture Service',
    Type: 'Service',
    IncomeAccountRef: { value: '40', name: 'Income' },
    Active: true,
    Description: 'A fixture service',
    sparse: false,
  },
};

describe('each of the ten list calls (C1.3)', () => {
  it.each(LIST.flatMap((entity) => [`${entity}-create`, `${entity}-update`]))('%s is sent once, whole, and answers its fixture', async (name) => {
    const { call, bodies } = listWorld(rig, name);
    expect(await call()).toEqual(fixtureOf(`${name}-sent`));
    expect(bodies()).toStrictEqual([BODIES[name]]);
  });
});

type World = ReturnType<typeof listWorld>['g'];
/** `text`: the server's own words under the header block, which contract §23 leaves free and this pins (T3-2). */
type Refusal = { fixture: string; call?: string; script?: GeneralScript; set?: (g: World) => void; text: string };
const REFUSALS: Refusal[] = [
  {
    fixture: 'customer-create-stacks-synced',
    call: 'customer-create',
    set: (g) => g.set({ onQuery: () => ({ QueryResponse: { Customer: [{ Id: '5299', SyncToken: '0', CompanyName: 'Fixture Customer Co' }] } }) }),
    text: 'Another customer has this company name, which Stacks finds customers by; nothing was sent.',
  },
  { fixture: 'vendor-update-inactive', text: "Stacksbot isn't shown to have made this record, so it can't make it inactive; nothing was sent." },
  {
    fixture: 'vendor-update-masked',
    call: 'vendor-update',
    set: (g) => g.edit('Vendor', { TaxIdentifier: 'XXX-XX-1234' }),
    text: 'The stored record carries TaxIdentifier, which QuickBooks answers masked; nothing was sent.',
  },
  { fixture: 'account-update-account-type', text: "An account's AccountType can't be changed; nothing was sent." },
  { fixture: 'item-update-item-accounts', text: "An item's ExpenseAccountRef can't be changed; nothing was sent." },
  { fixture: 'class-update-not-found', call: 'class-update', set: (g) => void delete g.books['class/5401'], text: 'QuickBooks has no such record; nothing was sent.' },
  {
    fixture: 'customer-update-read-settled-inactive',
    script: { created: ['created-read-settled.json'] },
    set: (g) => (g.books['customer/5202'] = { Customer: { Id: '5202', SyncToken: '0', DisplayName: 'Fixture Customer Two', Active: true, Balance: 0 } }),
    text: "Stacksbot isn't shown to have made this record, so it can't make it inactive; nothing was sent.",
  },
];
describe('each refusal (C1.4): its header block, with nothing sent', () => {
  it.each(REFUSALS)('$fixture', async ({ fixture, call: name = fixture, script, set, text }) => {
    const { g, call } = listWorld(rig, name, {}, script);
    set?.(g);
    const result = await call();
    expect(result.isError).toBe(true);
    expect(blockOf(result)).toBe(blockOf(fixtureOf(fixture)));
    expect(textOf(result)).toBe(`${blockOf(fixtureOf(fixture))}\n\n${text}`);
    nothingSent(rig, g);
  });

  it("account-update-stale: QuickBooks' stale-token Fault to the one POST, its receipt in the header", async () => {
    const { g, call } = listWorld(rig, 'account-update');
    g.set({ post: () => ({ status: 400, body: JSON.stringify({ Fault: { Error: [{ code: '5010', Message: 'm' }], type: 'ValidationFault' } }) }) });
    const result = await call();
    expect(result).toEqual(fixtureOf('account-update-stale'));
    expect(rig.posts()).toHaveLength(1);
  });
});
