// Sanctuary Computer (quickbooks-mcp-442): the rules about the record itself (spec A1.5, A2.1 to A2.5, A2.9, part of A4.5).
import { create, createWhole, reverse, stored, update, type Case, type GeneralWrite, type Lookup, type Reads, type Rec } from './rig.js';

const by = (judge: string, reason: string) => (name: string) => ({ judge, reason, case: name });
const entity = by('judgeEntity', 'write:entity');
const field = by('judgeField', 'write:field')('field');
const closed = by('judgeClosed', 'write:closed');
const inactive = by('judgeInactive', 'write:inactive');
const balance = by('judgeInactive', 'write:account-balance');

const klass = stored('Class');
const rename = { Name: 'Studio Two' };
const off = { Active: false };

const ENTITY: Case[] = [
  // FA4: an inactivate whose Active isn't false is refused, given or not.
  { name: 'entity: an inactivate that gives Active true', write: update('Class', klass, { Active: true }, { op: 'inactivate' }), refused: entity('inactivate-fields'), clean: { write: update('Class', klass, off, { op: 'inactivate' }) } },
  ...['Invoice', 'Payment'].map((name): Case => ({ name: `entity: ${name} is outside the twelve`, write: create(name, {}), refused: entity('entity'), clean: { write: create('Class', {}) } })),
  { name: 'entity: an op outside the five', write: update('Class', klass, rename, { op: 'delete' }), refused: entity('op'), clean: { write: update('Class', klass, rename) } },
  {
    name: 'entity: inactivate on a money record',
    write: update('Purchase', stored('Purchase'), off, { op: 'inactivate' }),
    refused: entity('money-inactivate'),
    clean: { write: update('Purchase', stored('Purchase'), off) },
  },
  { name: 'entity: reverse on a list record', write: reverse('Class', rename), refused: entity('list-reverse'), clean: { write: create('Class', rename) } },
  ...[
    ['update', rename],
    ['inactivate', off],
    ['restore', rename],
  ].map(([op, fields]): Case => {
    const write = update('Class', klass, fields as Rec, { op: op as string });
    return { name: `entity: ${op as string} with no stored record`, write: { ...write, fetched: null }, refused: entity('fetched'), clean: { write } };
  }),
  { name: 'entity: a create with a stored record', write: { ...create('Class', rename), fetched: klass }, refused: entity('fetched'), clean: { write: create('Class', rename) } },
  ...((): Case[] => {
    const write = reverse('JournalEntry', stored('JournalEntry'));
    return [{ name: 'entity: a reversal with a stored record', write: { ...write, fetched: stored('JournalEntry') }, refused: entity('fetched'), clean: { write } }];
  })(),
  {
    name: 'entity: an inactivate that gives no Active',
    write: update('Class', klass, {}, { op: 'inactivate' }),
    refused: entity('inactivate-fields'),
    clean: { write: update('Class', klass, off, { op: 'inactivate' }) },
  },
];

const FIELD: Case[] = [
  ...(
    [
      ['Purchase', 'void', true],
      ['Purchase', 'void', null],
      ['Bill', 'DeliveryInfo', { DeliveryType: 'Email' }],
      ['Bill', 'BillEmail', { Address: 'a@example.com' }],
      ['Bill', 'EmailStatus', 'NeedToSend'],
      ['Bill', 'EmailStatus', null],
    ] as [string, string, unknown][]
  ).map(([name, key, value]): Case => ({
    name: `field: ${key} ${JSON.stringify(value)} on a ${name}`,
    write: update(name, stored(name), { PrivateNote: 'x', [key]: value }),
    refused: field,
    clean: { write: update(name, stored(name), { PrivateNote: 'x' }) },
  })),
  ...(
    [
      ['Account', 'OpeningBalance', 5],
      ['Account', 'OpeningBalanceDate', '2026-12-01'],
      ['Customer', 'Balance', 5],
      ['Customer', 'OpenBalanceDate', '2026-12-01'],
      ['Vendor', 'Balance', 5],
      ['Vendor', 'OpenBalanceDate', '2026-12-01'],
      ['Item', 'QtyOnHand', 5],
      ['Item', 'InvStartDate', '2026-12-01'],
    ] as [string, string, unknown][]
  ).map(([name, key, value]): Case => ({ name: `field: ${key} on a new ${name}`, write: createWhole(name, { [key]: value }), refused: field, clean: { write: createWhole(name) } })),
  { name: 'field: EmailStatus NotSet passes', write: update('Bill', stored('Bill'), { EmailStatus: 'NotSet' }) },
  { name: 'field: a Balance is an opening one only on a Customer and a Vendor', write: update('Bill', stored('Bill'), { Balance: 5 }) },
];

const upTo = (BookCloseDate: unknown): Partial<Reads> => ({ accountingInfoPrefs: { BookCloseDate } });
const november = upTo('2026-11-30');
const on = (TxnDate: unknown) => createWhole('Purchase', { TxnDate });
const moved = (from: string, to: string) => update('Purchase', stored('Purchase', { TxnDate: from }), { TxnDate: to });
const note = (name: string) => update(name, stored(name), { Description: 'x' });
const undated = stored('JournalEntry', { TxnDate: undefined });
const CLOSED: Case[] = [
  // FA4: a stored record with no date can't be shown to be open.
  {
    name: 'closed: a stored record with no date, the write giving an open one',
    write: update('Purchase', stored('Purchase', { TxnDate: undefined }), { TxnDate: '2026-12-02' }),
    reads: november,
    refused: closed('before-send'),
    clean: { write: moved('2026-12-01', '2026-12-02'), reads: november },
  },
  { name: 'closed: dated on the close date; the day after passes', write: on('2026-11-30'), reads: november, refused: closed('before-send'), clean: { write: on('2026-12-01'), reads: november } },
  { name: 'closed: a stored date that is closed, the new one open', write: moved('2026-11-30', '2026-12-02'), reads: november, refused: closed('before-send'), clean: { write: moved('2026-12-01', '2026-12-02'), reads: november } },
  { name: 'closed: a new date that is closed, the stored one open', write: moved('2026-12-01', '2026-11-30'), reads: november, refused: closed('before-send'), clean: { write: moved('2026-12-01', '2026-12-02'), reads: november } },
  { name: 'closed: a date that is no date', write: on('2026-13-01'), reads: november, refused: closed('before-send'), clean: { write: on('2026-12-01'), reads: november } },
  { name: 'closed: a close date that is no date, on a money record', write: on('2026-12-01'), reads: upTo('soon'), refused: closed('unreadable'), clean: { write: on('2026-12-01'), reads: november } },
  { name: 'closed: a close date that is no date, on a list record', write: note('Account'), reads: upTo('soon'), refused: closed('unreadable'), clean: { write: note('Account'), reads: november } },
  {
    name: 'closed: a create with no date is judged on today',
    write: on(undefined),
    reads: { ...november, today: '2026-11-30' },
    refused: closed('before-send'),
    clean: { write: on(undefined), reads: { ...november, today: '2026-12-01' } },
  },
  {
    name: 'closed: a reversal with no date is not',
    write: reverse('JournalEntry', undated),
    reads: november,
    refused: closed('before-send'),
    clean: { write: reverse('JournalEntry', { ...undated, TxnDate: '2026-12-01' }), reads: november },
  },
  { name: 'closed: a list record has no date to close', write: note('Account'), reads: upTo('2026-12-31') },
  { name: 'closed: a company with no close date', write: on('2020-01-01') },
];

const inactivated = (name: string, over: Rec = {}, op = 'update'): GeneralWrite => update(name, stored(name, over), off, { op });
const readSettled = { created: true, settled_by: 'read' } as const;
const notCreated = { created: false, settled_by: null } as const;
const INACTIVE: Case[] = [
  // T5-4: a reversal has nothing stored to make inactive, so it asks nothing, though the record is not made.
  { name: 'inactive: a reversal giving Active false passes, its record not made', write: reverse('JournalEntry', { ...stored('JournalEntry'), Active: false }), reads: { created: notCreated } },
  { name: 'inactive: a create with Active false', write: create('Class', { ...rename, ...off }), refused: inactive('create'), clean: { write: create('Class', { ...rename, Active: true }) } },
  { name: 'inactive: a record created doesn\'t show', write: inactivated('Class'), reads: { created: notCreated }, refused: inactive('not-made'), clean: { write: inactivated('Class') } },
  {
    name: 'inactive: one whose create was settled by a read; confirmed, it passes',
    write: inactivated('Class'),
    reads: { created: readSettled },
    refused: inactive('not-made'),
    clean: { write: inactivated('Class'), reads: { created: readSettled, confirmed: true } },
  },
  {
    name: 'inactive: a confirm makes no record created doesn\'t show',
    write: inactivated('Class'),
    reads: { created: notCreated, confirmed: true },
    refused: inactive('not-made'),
    clean: { write: inactivated('Class'), reads: { confirmed: true } },
  },
  { name: 'inactive: not made answers before a balance', write: inactivated('Vendor', { Balance: 12.5 }), reads: { created: notCreated }, refused: inactive('not-made'), clean: { write: inactivated('Vendor') } },
  ...(
    [
      ['Account', 'CurrentBalance'],
      ['Customer', 'Balance'],
      ['Vendor', 'Balance'],
    ] as const
  ).flatMap(([name, key]) => [
    ...[12.5, -3, undefined, '0'].map((value): Case => ({
      name: `account-balance: a ${name} whose ${key} is ${JSON.stringify(value)}`,
      write: inactivated(name, { [key]: value }),
      refused: balance('balance'),
      clean: { write: inactivated(name) },
    })),
    { name: `account-balance: an undo's inactivate of a ${name}`, write: inactivated(name, { [key]: 12.5 }, 'inactivate'), refused: balance('balance'), clean: { write: inactivated(name, {}, 'inactivate') } } satisfies Case,
  ]),
  ...(
    [
      ['Account', 'CurrentBalanceWithSubAccounts'],
      ['Customer', 'BalanceWithJobs'],
    ] as const
  ).flatMap(([name, key]) =>
    [40, '0', null].map((value): Case => ({
      name: `account-balance: a ${name} at 0 whose ${key} is ${JSON.stringify(value)}`,
      write: inactivated(name, { [key]: value }),
      refused: balance('rollup'),
      clean: { write: inactivated(name, { [key]: 0 }) },
    })),
  ),
];

const STANDING: Case[] = [
  ...(
    [
      ['AccountType', 'Bank'],
      ['AccountSubType', 'Travel'],
      ['Classification', 'Asset'],
    ] as const
  ).map(([key, value]): Case => ({
    name: `account-type: ${key} changed`,
    write: update('Account', stored('Account'), { Description: 'x', [key]: value }),
    refused: by('judgeAccountType', 'write:account-type')('changed'),
    clean: { write: update('Account', stored('Account'), { Description: 'x', [key]: stored('Account')[key] }) },
  })),
  ...['IncomeAccountRef', 'ExpenseAccountRef', 'AssetAccountRef'].flatMap((key): Case[] => {
    const refused = by('judgeItemAccounts', 'write:item-accounts')('changed');
    const clean = { write: update('Item', stored('Item'), { Sku: 'x', [key]: stored('Item')[key] }) };
    return [
      { name: `item-accounts: ${key} changed`, write: update('Item', stored('Item'), { Sku: 'x', [key]: { value: '78' } }), refused, clean },
      { name: `item-accounts: ${key} cleared`, write: update('Item', stored('Item'), { Sku: 'x' }, { clears: [key] }), refused, clean },
    ];
  }),
];

const masked = by('judgeMasked', 'write:masked')('masked');
const phone = { PrimaryPhone: { FreeFormNumber: '555' } };
const MASKED: Case[] = [
  ...(
    [
      ['update', phone],
      ['update', off],
      ['inactivate', off],
      ['restore', phone],
    ] as [string, Rec][]
  ).map(([op, fields]): Case => ({
    name: `masked: ${op} ${JSON.stringify(fields)} over a Vendor's TaxIdentifier`,
    write: update('Vendor', stored('Vendor', { TaxIdentifier: 'masked' }), fields, { op }),
    refused: masked,
    clean: { write: update('Vendor', stored('Vendor', { TaxIdentifier: '' }), fields, { op }) },
  })),
  ...['PrimaryTaxIdentifier', 'SecondaryTaxIdentifier'].map((key): Case => ({
    name: `masked: a full-record Customer update over ${key}; the sparse one passes`,
    write: update('Customer', stored('Customer', { [key]: 'masked' }), phone, { form: 'full-record' }),
    refused: masked,
    clean: { write: update('Customer', stored('Customer', { [key]: 'masked' }), phone) },
  })),
  { name: 'masked: a full-record Customer update with nothing masked', write: update('Customer', stored('Customer'), phone, { form: 'full-record' }) },
];

const RENAMES: Case[] = [
  { name: 'a vendor renamed', write: update('Vendor', stored('Vendor'), { DisplayName: 'Paper Mill Two' }) },
  { name: 'an account renamed', write: update('Account', stored('Account'), { Name: 'Software Two' }) },
];

// A rule that names an entity decides it alone (reviews/task-1.md T1-1, T1-2), and a name an object already has is no entity (T1-3).
const NAMED: Case[] = [
  {
    name: 'masked: a sparse Vendor update over TaxIdentifier',
    write: update('Vendor', stored('Vendor', { TaxIdentifier: 'masked' }), phone, { form: 'sparse' }),
    refused: masked,
    clean: { write: update('Vendor', stored('Vendor', { TaxIdentifier: '' }), phone, { form: 'sparse' }) },
  },
  { name: 'account-type: a Class update giving Classification passes', write: update('Class', klass, { Classification: 'Expense' }) },
  { name: 'item-accounts: an Account update giving IncomeAccountRef passes', write: update('Account', stored('Account'), { IncomeAccountRef: { value: '40' } }) },
  ...['constructor', 'toString', '__proto__', 'hasOwnProperty'].map((name): Case => ({
    name: `entity: ${name} is no entity, refused by judgeEntity alone`,
    write: { entity: name, op: 'update', fields: { Active: false, QtyOnHand: 1 }, form: 'sparse', after: { Id: '1', Active: false, QtyOnHand: 1 }, fetched: { Id: '1', Active: true } },
    refused: entity('entity'),
    clean: { write: update('Class', klass, off) },
  })),
];

export const CASES: Case[] = [...ENTITY, ...FIELD, ...CLOSED, ...INACTIVE, ...STANDING, ...MASKED, ...RENAMES, ...NAMED];

export const LOOKUPS: Lookup[] = [
  ...['Purchase', 'Account'].map((name): Lookup => ({
    name: `closed: no prefs for a ${name}`,
    judge: 'judgeClosed',
    reason: 'write:closed',
    write: createWhole(name),
    drop: 'accountingInfoPrefs',
    detail: { case: 'unread', read: 'accountingInfoPrefs' },
  })),
  { name: 'closed: no today for a create with no date', judge: 'judgeClosed', reason: 'write:closed', write: on(undefined), drop: 'today', detail: { case: 'unread', read: 'today' } },
  { name: 'inactive: no created', judge: 'judgeInactive', reason: 'write:inactive', write: inactivated('Class'), drop: 'created', detail: { case: 'unread', read: 'created' } },
  { name: 'inactive: no created, with confirmed', judge: 'judgeInactive', reason: 'write:inactive', write: inactivated('Class'), reads: { confirmed: true }, drop: 'created', detail: { case: 'unread', read: 'created' } },
];
