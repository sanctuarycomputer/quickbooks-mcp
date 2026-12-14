// Sanctuary Computer (quickbooks-mcp-433): an id is one id however it is padded (spec D7): QuickBooks stores none with a leading zero, so
// every id a general write fetches, asks for, compares or sends is the one QuickBooks would store. Contract 1.4 §24 and §28.
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { canonicalJson, sha256Hex } from '../../../src/write/canonical.js';
import type { BuildInput } from '../../../src/write/general/family.js';
import { canonicalRefs } from '../../../src/write/general/path.js';
import { contractEntity, generalCall, generalWorld, STAMP_NOW, writeRig } from '../write-rig.js';
import { generalVector } from './receipt-rig.js';

jest.setTimeout(30000);
const rig = writeRig();
// Each case ends at its intent, which the cap refuses where the call gets that far: the send is send.test.ts's.
afterEach(() => expect(rig.posts()).toEqual([]));

describe('canonicalRefs', () => {
  it('folds each reference’s value and each link’s TxnId, at any depth, and nothing else', () => {
    const given = {
      VendorRef: { value: '0055', name: '007' },
      DocNumber: '0012',
      CurrencyRef: { value: 'USD' },
      APAccountRef: 'x',
      ParentRef: { value: 5 },
      Line: [
        { Amount: 1, Id: '01', JournalEntryLineDetail: { AccountRef: { value: '000' }, Entity: { Type: 'Vendor', EntityRef: { value: '09' } } } },
        { LinkedTxn: [{ TxnId: '07', TxnType: 'Bill' }, { TxnId: '0x', TxnType: 'Bill' }] },
        { ItemBasedExpenseLineDetail: { TaxCodeRef: { value: '0N' } }, Other: { value: '01' } },
      ],
    };
    const before = JSON.stringify(given);
    expect(canonicalRefs(given)).toEqual({
      ...given,
      VendorRef: { value: '55', name: '007' },
      Line: [
        { Amount: 1, Id: '01', JournalEntryLineDetail: { AccountRef: { value: '0' }, Entity: { Type: 'Vendor', EntityRef: { value: '9' } } } },
        { LinkedTxn: [{ TxnId: '7', TxnType: 'Bill' }, { TxnId: '0x', TxnType: 'Bill' }] },
        given.Line[2],
      ],
    });
    expect(JSON.stringify(given)).toBe(before);
  });
});

describe('padded ids in a call (AN1)', () => {
  it('the record is fetched, and undone and the intent asked, by the id QuickBooks stores', async () => {
    const { params } = generalCall('vendor-update');
    const g = generalWorld(rig, { intent: ['intent-cap.json'] });
    await g.call({ ...params, id: `00${params.id}` });
    expect(g.gets()).toEqual(['preferences', 'vendor/5101']);
    expect(g.general.requests()).toMatchObject([{ cmd: 'pending' }, { cmd: 'undone', entity: 'Vendor', id: '5101' }, { cmd: 'intent', id: '5101' }]);
  });

  it('created is asked by it too', async () => {
    const { params } = generalCall('vendor-update-inactive');
    const g = generalWorld(rig);
    g.edit('Vendor', { Id: '05101' });
    await g.call({ ...params, id: '0005101' });
    expect(g.general.requests()).toMatchObject([{ cmd: 'pending' }, { cmd: 'created', entity: 'Vendor', id: '5101' }]);
  });

  it('a pending update with a padded id settles against its record', async () => {
    const [old] = generalVector('pending-ok.json').answer.intents;
    const intent = { ...old.intent, id: '06101', key: old.intent.key.replace(':6101:', ':06101:'), at: new Date(STAMP_NOW - 11 * 60_000).toISOString() };
    const { params } = generalCall('class-create');
    const g = generalWorld(rig, { pending: [{ answer: { ok: true, intents: [{ ...old, intent }] } }], outcome: [{ answer: { ok: true, notion: true } }], intent: ['intent-cap.json'] });
    g.edit('Purchase', { SyncToken: '6', EntityRef: { value: '5101', type: 'Vendor' } });
    await g.call(params);
    expect(g.gets()[0]).toBe('purchase/6101');
    expect(g.general.requests()).toMatchObject([{ cmd: 'pending' }, { cmd: 'outcome', result: 'sent' }, { cmd: 'intent' }]);
  });

  it('its references reach the rules, the build and the digests as stored', async () => {
    const { params } = generalCall('billpayment-create');
    const built: BuildInput[] = [];
    const def = contractEntity('BillPayment', async (input) => (built.push(input), { ok: true, fields: input.fields, query: {} }));
    const g = generalWorld(rig, { intent: ['intent-cap.json'] }, [def]);
    const Line = [{ Amount: 120, LinkedTxn: [{ TxnId: '06201', TxnType: 'Bill' }] }];
    await g.call({ ...params, record: { ...params.record, CheckPayment: { BankAccountRef: { value: '0035' } }, Line } });
    const fields = { CheckPayment: { BankAccountRef: { value: '35' } }, Line: [{ Amount: 120, LinkedTxn: [{ TxnId: '6201', TxnType: 'Bill' }] }] };
    expect(g.gets()).toEqual(['preferences', 'account/35', 'bill/6201']);
    expect(built).toMatchObject([{ fields }]);
    const digest = (value: unknown): string => sha256Hex(canonicalJson(value));
    expect(g.intents()).toMatchObject([{ after: fields, digests: { CheckPayment: digest(fields.CheckPayment), Line: digest(fields.Line) } }]);
  });
});
