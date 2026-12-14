// Sanctuary Computer (quickbooks-mcp-442): the Stacks holds on money records (spec A1.3, A3.1, A3.2, A3.3, A3.7, A4.1, A4.2, A1.5 and
// A4.5 for these judges; plan P4 to P7, P9, P10, U1 and Review focus 1 to 3).
import { createWhole, deposited, expense, journal, pays, stored, update, type Case, type GeneralWrite, type Lookup, type Reads, type Rec, type Refusal } from './rig.js';

const by = (judge: string) => (name: string) => ({ judge, reason: 'write:stacks-synced', case: name });
const money = by('holdMoney');
const bill = by('holdBill');
const credits = by('holdCredits');
const deposit = by('holdDeposit');

const ref = (value: string): Rec => ({ value });
const vendor = (value: string): Rec => ({ value, type: 'Vendor' });
const note = { PrivateNote: 'memo' };

/** A refused write and its clean twin, under the same reads. */
const twin = (name: string, refused: Refusal, write: GeneralWrite, clean: GeneralWrite, reads?: Partial<Reads>): Case => ({
  name,
  write,
  reads,
  refused,
  clean: { write: clean, reads },
});

// A3.1: Accounts Receivable, and links to Stacks' invoices, payments and bills.
const RECEIVABLE: Case[] = [
  // FA2: an account the update gives is judged, over a stored one that is fine.
  twin('money: an update giving a Purchase a line on Accounts Receivable', money('receivable'), update('Purchase', stored('Purchase'), { Line: [expense('32')] }), update('Purchase', stored('Purchase'), { Line: [expense('10')] })),
  twin('money: an update giving a Purchase header Accounts Receivable', money('receivable'), update('Purchase', stored('Purchase'), { AccountRef: ref('32') }), update('Purchase', stored('Purchase'), { AccountRef: ref('20') })),
  // T5-2: a detail given as a list is looked into (plan P5).
  twin(
    'money: an Accounts Receivable account in a line detail given as a list',
    money('receivable'),
    createWhole('Purchase', { Line: [{ ...expense('77'), AccountBasedExpenseLineDetail: [{ AccountRef: ref('32') }] }] }),
    createWhole('Purchase', { Line: [{ ...expense('77'), AccountBasedExpenseLineDetail: [{ AccountRef: ref('77') }] }] }),
  ),
  ...(
    [
      ['Deposit', deposited],
      ['Purchase', expense],
      ['Bill', expense],
      ['VendorCredit', expense],
    ] as [string, (account: string) => Rec][]
  ).map(([entity, line]) => twin(`money: an Accounts Receivable line on a ${entity}`, money('receivable'), createWhole(entity, { Line: [line('32')] }), createWhole(entity, { Line: [line('77')] }))),
  twin(
    'money: an Accounts Receivable line on a Journal Entry',
    money('receivable'),
    createWhole('JournalEntry', { Line: [journal('32'), journal('10', { PostingType: 'Credit' })] }),
    createWhole('JournalEntry', { Line: [journal('77'), journal('10', { PostingType: 'Credit' })] }),
  ),
  twin('money: an Accounts Receivable account named 032 in the write, 32 in the read', money('receivable'), createWhole('Purchase', { Line: [expense('032')] }), createWhole('Purchase', { Line: [expense('077')] })),
];

const linkOn = (TxnType: string, TxnId: string): Rec => ({ LinkedTxn: [{ TxnId, TxnType }] });
const LINKS: Case[] = [
  // FA3: every link is judged, not the first alone.
  twin(
    'money: a Bill whose second link is to an Invoice',
    money('linked'),
    createWhole('Bill', { LinkedTxn: [{ TxnId: '902', TxnType: 'Bill' }, { TxnId: '5', TxnType: 'Invoice' }] }),
    createWhole('Bill', { LinkedTxn: [{ TxnId: '902', TxnType: 'Bill' }, { TxnId: '901', TxnType: 'Bill' }] }),
  ),
  twin(
    'money: a given Bill Payment whose second line links an Expense',
    money('link-type'),
    update('BillPayment', stored('BillPayment'), { Line: [pays(100, ['Bill', '902']), pays(0, ['Expense', '9'])] }),
    update('BillPayment', stored('BillPayment'), { Line: [pays(100, ['Bill', '902']), pays(0, ['VendorCredit', '9'])] }),
  ),
  // FA4: a create's lines are held to the three types too.
  twin(
    'money: a created Bill Payment line linking an Expense',
    money('link-type'),
    createWhole('BillPayment', { Line: [pays(100, ['Bill', '902']), pays(0, ['Expense', '9'])] }),
    createWhole('BillPayment', { Line: [pays(100, ['Bill', '902']), pays(0, ['VendorCredit', '9'])] }),
  ),
  // T5-3, T5-4: only a money record's links are held, and only the lines a Bill Payment's call gives are held to the three types.
  { name: 'money: a Vendor carrying a LinkedTxn to an Invoice passes: a list record is no money record', write: createWhole('Vendor', linkOn('Invoice', '5')) },
  { name: 'money: a Deposit line the call gives linking a SalesReceipt passes', write: createWhole('Deposit', { Line: [{ ...deposited('77'), ...linkOn('SalesReceipt', '5') }] }) },
  { name: 'money: a Bill Payment given a record-level link of type Expense passes', write: update('BillPayment', stored('BillPayment'), linkOn('Expense', '5')) },
  twin('money: a Bill linking an Invoice on the record', money('linked'), createWhole('Bill', linkOn('Invoice', '5')), createWhole('Bill')),
  twin('money: a Bill linking a Payment on the record', money('linked'), createWhole('Bill', linkOn('Payment', '5')), createWhole('Bill')),
  twin('money: a Deposit line linking a Payment', money('linked'), createWhole('Deposit', { Line: [{ ...deposited('77'), ...linkOn('Payment', '5') }] }), createWhole('Deposit')),
  twin('money: a Deposit line linking an Invoice', money('linked'), createWhole('Deposit', { Line: [{ ...deposited('77'), ...linkOn('Invoice', '5') }] }), createWhole('Deposit')),
  twin('money: a link of TxnType invoice', money('linked'), createWhole('Bill', linkOn('invoice', '5')), createWhole('Bill')),
  twin('money: a link of TxnType " Invoice ", spaced', money('linked'), createWhole('Bill', linkOn(' Invoice ', '5')), createWhole('Bill')),
  twin('money: a stored Purchase link of TxnType " Bill " to Stacks bill 903', money('linked-bill'), update('Purchase', stored('Purchase', linkOn(' Bill ', '903')), note), update('Purchase', stored('Purchase', linkOn(' Bill ', '902')), note)),
  twin('money: a Bill Payment line linking a Stacks bill', money('linked-bill'), createWhole('BillPayment', { Line: [pays(100, ['Bill', '903'])] }), createWhole('BillPayment')),
  twin('money: a Purchase linking a Stacks bill on the record', money('linked-bill'), createWhole('Purchase', linkOn('Bill', '903')), createWhole('Purchase', linkOn('Bill', '902'))),
  twin('money: a link to a bill whose PrivateNote starts garden3d invoice', money('linked-bill'), createWhole('BillPayment', { Line: [pays(100, ['Bill', '904'])] }), createWhole('BillPayment')),
  ...[' Bill', 'Expense'].map((type) =>
    twin(
      `money: a given Bill Payment link of type ${JSON.stringify(type)}`,
      money('link-type'),
      update('BillPayment', stored('BillPayment'), { Line: [pays(100, [type, '902'])] }),
      update('BillPayment', stored('BillPayment'), { Line: [pays(100, ['Bill', '902'])] }),
    ),
  ),
  {
    name: 'money: a stored link of type Expense passes a memo edit',
    write: update('BillPayment', stored('BillPayment', { Line: [pays(100, ['Bill', '902']), pays(10, ['Expense', '7'])] }), note),
  },
  { name: 'money: a link to an ordinary Bill passes', write: createWhole('BillPayment') },
  { name: 'money: given links of type bill, VendorCredit and JOURNALENTRY pass', write: update('BillPayment', stored('BillPayment'), { Line: [pays(100, ['bill', '902']), pays(0, ['VendorCredit', '7']), pays(0, ['JOURNALENTRY', '8'])] }) },
  // Plan P4: one object stands for a list of it.
  twin(
    'money: a stored line whose LinkedTxn is one object naming an Invoice',
    money('linked'),
    update('Purchase', stored('Purchase', { Line: [{ ...expense('77'), LinkedTxn: { TxnId: '5', TxnType: 'Invoice' } }] }), note),
    update('Purchase', stored('Purchase'), note),
  ),
  // T3-3: a Line that is one object is read as a list of it, for its links and its accounts.
  twin(
    'money: a stored Line that is one object linking an Invoice',
    money('linked'),
    update('Purchase', stored('Purchase', { Line: { ...expense('77'), ...linkOn('Invoice', '5') } }), note),
    update('Purchase', stored('Purchase', { Line: expense('77') }), note),
  ),
  twin('money: a Line that is one object on Accounts Receivable', money('receivable'), createWhole('Purchase', { Line: expense('32') }), createWhole('Purchase', { Line: expense('77') })),
  // T3-1: the stored record is judged too; each write changes the held part away.
  twin(
    'money: a stored Bill Payment line on Stacks bill 903 replaced by one on 902',
    money('linked-bill'),
    update('BillPayment', stored('BillPayment', { Line: [pays(100, ['Bill', '903'])] }), { Line: [pays(100, ['Bill', '902'])] }),
    update('BillPayment', stored('BillPayment'), { Line: [pays(100, ['Bill', '902'])] }),
  ),
  twin('money: a stored link to an Invoice on the record, cleared', money('linked'), update('Purchase', stored('Purchase', linkOn('Invoice', '5')), { LinkedTxn: [] }), update('Purchase', stored('Purchase'), { LinkedTxn: [] })),
  // T3-2, spec D10: a given link typed bill in any case has its bill read.
  ...['bill', 'BILL'].map((type) =>
    twin(
      `money: a given Bill Payment line of type ${type} on Stacks bill 903`,
      money('linked-bill'),
      update('BillPayment', stored('BillPayment'), { Line: [pays(100, [type, '903'])] }),
      update('BillPayment', stored('BillPayment'), { Line: [pays(100, [type, '902'])] }),
    ),
  ),
];

// A1.3: an update with no Line is judged on the lines it keeps.
const KEPT: Case[] = ((): Case[] => {
  const onReceivable = stored('JournalEntry', { Line: [journal('32'), journal('10', { PostingType: 'Credit' })] });
  const write = update('JournalEntry', onReceivable, note);
  const noLine = Object.fromEntries(Object.entries(write.after).filter(([key]) => key !== 'Line'));
  return [
    twin('money: a sparse Journal Entry memo edit over a stored Accounts Receivable line', money('receivable'), write, update('JournalEntry', stored('JournalEntry'), note)),
    twin('money: the same, its after with no Line', money('receivable'), { ...write, after: noLine }, update('JournalEntry', stored('JournalEntry'), note)),
    // Plan P5: an account under a detail of any name.
    twin(
      'money: a stored Purchase line on 32 under OtherLineDetail',
      money('receivable'),
      update('Purchase', stored('Purchase', { Line: [{ Id: '1', Amount: 100, DetailType: 'OtherLineDetail', OtherLineDetail: { AccountRef: ref('32') } }] }), note),
      update('Purchase', stored('Purchase', { Line: [{ Id: '1', Amount: 100, DetailType: 'OtherLineDetail', OtherLineDetail: { AccountRef: ref('77') } }] }), note),
    ),
  ];
})();

// A4.1: the header accounts.
const header = (entity: string, over: Rec, plain: Rec, found: Refusal, what: string): Case => twin(`${found.judge}: ${what}`, found, createWhole(entity, over), createWhole(entity, plain));
const HEADERS: Case[] = [
  header('Deposit', { DepositToAccountRef: ref('32') }, {}, money('receivable'), 'a Deposit to Accounts Receivable'),
  header('Deposit', { CashBack: { AccountRef: ref('32'), Amount: 5 } }, { CashBack: { AccountRef: ref('10'), Amount: 5 } }, money('receivable'), "a Deposit's CashBack on Accounts Receivable"),
  header('Purchase', { AccountRef: ref('32') }, {}, money('receivable'), 'a Purchase paid from Accounts Receivable'),
  header('BillPayment', { CheckPayment: { BankAccountRef: ref('32') } }, {}, money('receivable'), "a Bill Payment's bank on Accounts Receivable"),
  header(
    'BillPayment',
    { PayType: 'CreditCard', CheckPayment: undefined, CreditCardPayment: { CCAccountRef: ref('32') } },
    { PayType: 'CreditCard', CheckPayment: undefined, CreditCardPayment: { CCAccountRef: ref('20') } },
    money('receivable'),
    "a Bill Payment's card on Accounts Receivable",
  ),
  header('Transfer', { FromAccountRef: ref('32') }, {}, money('receivable'), 'a Transfer from Accounts Receivable'),
  header('Transfer', { ToAccountRef: ref('32') }, {}, money('receivable'), 'a Transfer to Accounts Receivable'),
  header('Transfer', { FromAccountRef: ref('33') }, {}, credits('payable-unnamed'), 'a Transfer from Accounts Payable'),
  header('Transfer', { ToAccountRef: ref('33') }, {}, credits('payable-unnamed'), 'a Transfer to Accounts Payable'),
  header('Deposit', { DepositToAccountRef: ref('38') }, {}, deposit('bad-debt'), 'a Deposit to a bad-debt account'),
  header('Deposit', { CashBack: { AccountRef: ref('38'), Amount: 5 } }, { CashBack: { AccountRef: ref('10'), Amount: 5 } }, deposit('bad-debt'), "a Deposit's CashBack on a bad-debt account"),
];

// A3.2, A4.2, plan P9.
const BILLS: Case[] = [
  // FA5: both prefixes are matched in the case the contract writes them in, as Stacks matches them.
  { name: 'bill: a Bill created with DocNumber stacks_12 passes', write: createWhole('Bill', { DocNumber: 'stacks_12' }) },
  { name: 'bill: a Bill created with PrivateNote "Garden3d invoice 7" passes', write: createWhole('Bill', { PrivateNote: 'Garden3d invoice 7' }) },
  // T5-4: Stacks_ and garden3d invoice must start the field.
  { name: 'bill: a Bill created with DocNumber A-Stacks_12 passes', write: createWhole('Bill', { DocNumber: 'A-Stacks_12' }) },
  { name: 'bill: a Bill created with PrivateNote "see garden3d invoice 7" passes', write: createWhole('Bill', { PrivateNote: 'see garden3d invoice 7' }) },
  twin('bill: a Bill created with DocNumber Stacks_12', bill('doc-number'), createWhole('Bill', { DocNumber: 'Stacks_12' }), createWhole('Bill')),
  twin('bill: a Bill created with DocNumber " Stacks_12"', bill('doc-number'), createWhole('Bill', { DocNumber: ' Stacks_12' }), createWhole('Bill')),
  twin('bill: a Bill created with PrivateNote " garden3d invoice 7"', bill('private-note'), createWhole('Bill', { PrivateNote: ' garden3d invoice 7' }), createWhole('Bill')),
  twin('bill: an update of a stored Stacks_ bill', bill('doc-number'), update('Bill', stored('Bill', { DocNumber: 'Stacks_12' }), note), update('Bill', stored('Bill'), note)),
  twin('bill: an update of a stored garden3d invoice bill', bill('private-note'), update('Bill', stored('Bill', { PrivateNote: 'garden3d invoice 7' }), { DocNumber: 'A-2' }), update('Bill', stored('Bill'), { DocNumber: 'A-2' })),
  // T3-1: a held bill given its part away is still held.
  twin('bill: a stored Stacks_12 bill given DocNumber A-2', bill('doc-number'), update('Bill', stored('Bill', { DocNumber: 'Stacks_12' }), { DocNumber: 'A-2' }), update('Bill', stored('Bill'), { DocNumber: 'A-2' })),
  twin('bill: a stored garden3d invoice bill given another PrivateNote', bill('private-note'), update('Bill', stored('Bill', { PrivateNote: 'garden3d invoice 7' }), note), update('Bill', stored('Bill'), note)),
  twin('bill: an update giving DocNumber Stacks_12', bill('doc-number'), update('Bill', stored('Bill'), { DocNumber: 'Stacks_12' }), update('Bill', stored('Bill'), { DocNumber: 'A-2' })),
  twin('bill: an update giving PrivateNote garden3d invoice 7', bill('private-note'), update('Bill', stored('Bill'), { PrivateNote: 'garden3d invoice 7' }), update('Bill', stored('Bill'), note)),
  { name: 'bill: a Purchase with DocNumber Stacks_12 passes', write: createWhole('Purchase', { DocNumber: 'Stacks_12' }) },
];

// A3.3: for vendor 55, with an open Stacks bill; each passes for vendor 56, whose Stacks bill is paid.
const forVendor = (id: string, make: (vendorId: string) => GeneralWrite, found: string, what: string, reads?: Partial<Reads>): Case =>
  twin(`credits: ${what}`, credits(found), make(id), make('56'), reads);
const paying = (TotalAmt: unknown, ...Line: Rec[]) => (vendorId: string): GeneralWrite => createWhole('BillPayment', { VendorRef: ref(vendorId), TotalAmt, Line });

const CREDITS: Case[] = [
  // FA1, FB1, d-20261214-005929814-supervisor: the stored payment and its own vendor are judged too.
  forVendor('55', (v) => update('BillPayment', stored('BillPayment', { VendorRef: ref(v), TotalAmt: 110 }), { TotalAmt: 100 }), 'overpaid', 'a stored over-payment whose total the update lowers to fit'),
  twin(
    'credits: a stored over-payment of vendor 55 given vendor 56',
    credits('overpaid'),
    update('BillPayment', stored('BillPayment', { VendorRef: ref('55'), TotalAmt: 110 }), { VendorRef: ref('56') }),
    update('BillPayment', stored('BillPayment', { VendorRef: ref('55') }), { VendorRef: ref('56') }),
  ),
  // FA2: what an update gives is judged, for the vendor of the record it stands on.
  twin(
    'credits: an over-payment of vendor 56 given vendor 55',
    credits('overpaid'),
    update('BillPayment', stored('BillPayment', { VendorRef: ref('56'), TotalAmt: 110 }), { VendorRef: ref('55') }),
    update('BillPayment', stored('BillPayment', { VendorRef: ref('56'), TotalAmt: 110 }), { VendorRef: ref('57') }),
  ),
  twin('credits: a stored VendorCredit of vendor 57 given vendor 55', credits('vendor-credit'), update('VendorCredit', stored('VendorCredit'), { VendorRef: ref('55') }), update('VendorCredit', stored('VendorCredit'), { VendorRef: ref('56') })),
  forVendor('55', (v) => update('Purchase', stored('Purchase', { EntityRef: vendor(v) }), { Line: [expense('33')] }), 'payable', 'an update giving a Purchase a line on Accounts Payable'),
  forVendor('55', (v) => update('Purchase', stored('Purchase', { EntityRef: vendor(v), Line: [expense('33')] }), { EntityRef: vendor('56') }), 'payable', 'a stored Purchase line on Accounts Payable, its payee changed to 56'),
  // T6-1: and the payee an update gives is judged for the line that stays.
  twin(
    'credits: a stored Purchase line on Accounts Payable paid to 56, its payee changed to 55',
    credits('payable'),
    update('Purchase', stored('Purchase', { EntityRef: vendor('56'), Line: [expense('33')] }), { EntityRef: vendor('55') }),
    update('Purchase', stored('Purchase', { EntityRef: vendor('56'), Line: [expense('33')] }), { EntityRef: vendor('57') }),
  ),
  // FA3: every account, line, bill and Stacks bill is judged, not the first alone.
  forVendor(
    '55',
    (v) => createWhole('JournalEntry', { Line: [journal('33', { Entity: { Type: 'Vendor', EntityRef: ref('56') } }), journal('33', { PostingType: 'Credit', Entity: { Type: 'Vendor', EntityRef: ref(v) } })] }),
    'payable',
    'a second Journal Entry line on Accounts Payable',
  ),
  forVendor('55', paying(110, pays(100, ['Bill', '902']), pays(10, ['Bill', '901'], ['VendorCredit', '7'])), 'overpaid', 'a second line linking a Bill and a VendorCredit'),
  forVendor('55', paying(120, pays(100, ['Bill', '902']), pays(20, ['Bill', '901'])), 'overpaid', 'a second bill given more than its balance'),
  ((): Case => {
    const reads = (Balance: number): Partial<Reads> => ({ stacksBills: new Map([['57', [{ Id: '903', Balance: 0 }, { Id: '904', Balance }]]]) });
    const write = createWhole('VendorCredit');
    return { name: 'credits: a VendorCredit for a vendor whose second Stacks bill is open', write, reads: reads(40), refused: credits('vendor-credit'), clean: { write, reads: reads(0) } };
  })(),
  // T5-1: a line gives only the bill it links; what a stored line gave bill 902 is no room on bill 901.
  ((): Case => {
    const moved = (fields: Rec): GeneralWrite => update('BillPayment', stored('BillPayment', { VendorRef: ref('55') }), fields);
    return twin(
      'credits: a stored payment of 100 on bill 902 moved to bill 901, its balance 10',
      credits('overpaid'),
      moved({ Line: [pays(100, ['Bill', '901'])] }),
      moved({ TotalAmt: 10, Line: [pays(10, ['Bill', '901'])] }),
    );
  })(),
  { name: 'credits: two bills each paid within its own balance pass', write: paying(110, pays(100, ['Bill', '902']), pays(10, ['Bill', '901']))('55') },
  // T5-2: an amount given as text is no number; a Transfer names no vendor, whatever it carries.
  forVendor('55', paying('100', pays(100, ['Bill', '902'])), 'overpaid', 'a TotalAmt given as the text 100'),
  twin('credits: a Transfer on Accounts Payable with a VendorRef names no vendor', credits('payable-unnamed'), createWhole('Transfer', { FromAccountRef: ref('33'), VendorRef: ref('57') }), createWhole('Transfer', { VendorRef: ref('57') })),
  // T5-3: a list record is no money record, whatever accounts it carries.
  { name: 'credits: a Customer carrying a Line on Accounts Payable passes: a list record is no money record', write: createWhole('Customer', { Line: [expense('33')] }) },
  // T5-4: the payee's kind, trimmed and in any case, on a line's Entity and on a Purchase.
  forVendor('55', (v) => createWhole('JournalEntry', { Line: [journal('33', { Entity: { Type: ' Vendor ', EntityRef: ref(v) } }), journal('10', { PostingType: 'Credit' })] }), 'payable', 'a Journal Entry line on Accounts Payable whose Entity is typed " Vendor "'),
  forVendor('55', (v) => createWhole('Purchase', { EntityRef: { value: v, type: ' Vendor ' }, Line: [expense('33')] }), 'payable', 'an Accounts Payable line on a Purchase whose payee is typed " Vendor "'),
  forVendor('55', (v) => createWhole('Purchase', { EntityRef: { value: v, type: 'VENDOR' }, Line: [expense('33')] }), 'payable', 'an Accounts Payable line on a Purchase whose payee is typed VENDOR'),
  // T5-4: only a line linking a bill is refused for linking more than one.
  { name: 'credits: a credit line linking two VendorCredits, beside a Bill line, passes', write: paying(70, pays(100, ['Bill', '902']), pays(30, ['VendorCredit', '7'], ['VendorCredit', '8']))('55') },
  forVendor('55', (v) => createWhole('VendorCredit', { VendorRef: ref(v) }), 'vendor-credit', 'a VendorCredit'),
  // T3-1: the stored vendor is judged too.
  twin(
    'credits: a stored VendorCredit of vendor 55 given vendor 56',
    credits('vendor-credit'),
    update('VendorCredit', stored('VendorCredit', { VendorRef: ref('55') }), { VendorRef: ref('56') }),
    update('VendorCredit', stored('VendorCredit'), { VendorRef: ref('56') }),
  ),
  forVendor('58', (v) => createWhole('VendorCredit', { VendorRef: ref(v) }), 'vendor-credit', 'a VendorCredit for a vendor whose Stacks bill has no Balance'),
  forVendor('55', (v) => createWhole('Purchase', { EntityRef: vendor(v), Line: [expense('33')] }), 'payable', 'an Accounts Payable line on a Purchase'),
  forVendor('55', (v) => createWhole('Deposit', { Line: [deposited('33', { Entity: vendor(v) })] }), 'payable', 'an Accounts Payable line on a Deposit'),
  forVendor('55', (v) => createWhole('Deposit', { Line: [deposited('33', { Entity: { value: v, type: 'VENDOR' } })] }), 'payable', 'a Deposit line on Accounts Payable for a payee typed VENDOR'),
  forVendor('55', (v) => update('Deposit', stored('Deposit', { Line: [deposited('33', { Entity: { value: v, type: 'VENDOR' } })] }), note), 'payable', 'a stored Deposit line on Accounts Payable for a payee typed VENDOR'),
  forVendor(
    '55',
    (v) => createWhole('JournalEntry', { Line: [journal('33', { Entity: { Type: 'Vendor', EntityRef: ref(v) } }), journal('10', { PostingType: 'Credit' })] }),
    'payable',
    'an Accounts Payable line on a Journal Entry',
  ),
  forVendor(
    '55',
    (v) => createWhole('JournalEntry', { Line: [journal('33', { Entity: { Type: 'VENDOR', EntityRef: ref(v) } }), journal('10', { PostingType: 'Credit' })] }),
    'payable',
    'a Journal Entry line on Accounts Payable whose Entity is typed VENDOR',
  ),
  forVendor('55', (v) => createWhole('JournalEntry', { Line: [journal('33', { Entity: { type: 'Vendor', EntityRef: ref(v) } }), journal('10', { PostingType: 'Credit' })] }), 'payable', 'a Journal Entry line on Accounts Payable whose Entity is typed in lower case'),
  forVendor('55', (v) => createWhole('JournalEntry', { Line: [journal('33', { Entity: { EntityRef: vendor(v) } }), journal('10', { PostingType: 'Credit' })] }), 'payable', 'a Journal Entry line on Accounts Payable whose EntityRef alone is typed'),
  forVendor('55', (v) => createWhole('Bill', { VendorRef: ref(v), Line: [expense('33')] }), 'payable', 'an Accounts Payable line on a Bill'),
  forVendor('55', (v) => createWhole('BillPayment', { VendorRef: ref(v), CheckPayment: { BankAccountRef: ref('33') } }), 'payable', "a Bill Payment's bank on Accounts Payable"),
  twin('credits: a Deposit line on Accounts Payable with no vendor', credits('payable-unnamed'), createWhole('Deposit', { Line: [deposited('33')] }), createWhole('Deposit')),
  twin(
    'credits: a Deposit line on Accounts Payable for a customer',
    credits('payable-unnamed'),
    createWhole('Deposit', { Line: [deposited('33', { Entity: { value: '201', type: 'Customer' } })] }),
    createWhole('Deposit'),
  ),
  twin('credits: a Purchase on Accounts Payable paid to a customer', credits('payable-unnamed'), createWhole('Purchase', { EntityRef: { value: '201', type: 'Customer' }, Line: [expense('33')] }), createWhole('Purchase', { EntityRef: { value: '201', type: 'Customer' } })),
  forVendor('55', paying(110, pays(100, ['Bill', '902'])), 'overpaid', 'a Bill Payment over its lines'),
  forVendor('55', paying(110, pays(60, ['Bill', '901']), pays(50, ['Bill', '902'])), 'overpaid', 'a Bill Payment within its total but over one bill'),
  forVendor('55', paying(120, pays(60, ['Bill', '902']), pays(60, ['Bill', '902'])), 'overpaid', 'one bill on two lines, 60 and 60 on a balance of 100'),
  twin('credits: one bill on two lines of 50, total 100, passes beside its twin of 60', credits('overpaid'), paying(120, pays(60, ['Bill', '902']), pays(60, ['Bill', '902']))('55'), paying(100, pays(50, ['Bill', '902']), pays(50, ['Bill', '902']))('55')),
  forVendor('55', paying(100, pays(100, ['Bill', '902'], ['VendorCredit', '7'])), 'overpaid', 'a line linking a Bill and a VendorCredit'),
  forVendor('55', paying(100, pays(100, ['Bill', '902'], ['Bill', '901'])), 'overpaid', 'a line linking two Bills'),
  // U1, plan P6: a credit line adds nothing to what the bills take, and a negative one makes no room.
  twin('credits: a Bill line of 100, a credit line of 30, total 100', credits('overpaid'), paying(100, pays(100, ['Bill', '902']), pays(30, ['VendorCredit', '7']))('55'), paying(70, pays(100, ['Bill', '902']), pays(30, ['VendorCredit', '7']))('55')),
  twin('credits: a Bill line of 100, a credit line of -30, total 101', credits('overpaid'), paying(101, pays(100, ['Bill', '902']), pays(-30, ['VendorCredit', '7']))('55'), paying(100, pays(100, ['Bill', '902']), pays(-30, ['VendorCredit', '7']))('55')),
  forVendor('55', paying('x', pays(100, ['Bill', '902'])), 'overpaid', 'a TotalAmt that is no number'),
  forVendor('55', paying(100, pays('x', ['Bill', '902'])), 'overpaid', 'a line Amount that is no number'),
  forVendor('55', paying(100, pays(100, ['Bill', '902']), pays('x', ['VendorCredit', '7'])), 'overpaid', 'a credit line Amount that is no number'),
  // T3-4: an amount whose cents are no safe number can't be shown to fit.
  forVendor('55', paying(1e308, pays(1e308, ['Bill', '902']), pays(-1e308, ['Bill', '902'])), 'overpaid', 'amounts whose cents are past a safe number'),
  // T3-8: finite cents past a safe integer; the bill's balance is as large, so nothing else refuses it.
  forVendor('55', paying(1e14, pays(1e14, ['Bill', '902'])), 'overpaid', 'an amount of 1e14, its cents finite but past a safe integer', { linkedBills: new Map([['902', { Id: '902', Balance: 1e14 }]]) }),
  forVendor('55', paying(100, pays(100, ['Bill', '905'])), 'overpaid', "a linked bill's Balance that is no number"),
  forVendor('55', paying(100.006, pays(100, ['Bill', '902'])), 'overpaid', 'a TotalAmt over by a cent'),
  { name: 'credits: a total within its bills, to the cent, passes', write: paying(100.004, pays(100.001, ['Bill', '902']))('55') },
  // Review focus 1: a payment update that changes only Line is judged on the stored TotalAmt too.
  ((): Case => {
    const reads = { linkedBills: new Map([['902', { Id: '902', Balance: 0 }]]) };
    const applied = stored('BillPayment', { VendorRef: ref('55') });
    return twin(
      'credits: an update giving a line of 50 under a stored TotalAmt of 100; giving 100, what it already applies, passes',
      credits('overpaid'),
      update('BillPayment', applied, { Line: [pays(50, ['Bill', '902'])] }),
      update('BillPayment', applied, { Line: [pays(100, ['Bill', '902'])] }),
      reads,
    );
  })(),
  ((): Case => {
    const reads = { linkedBills: new Map([['902', { Id: '902', Balance: 0 }]]) };
    const again = (Line: Rec[]): GeneralWrite => update('BillPayment', stored('BillPayment', { VendorRef: ref('56'), Line }), { VendorRef: ref('55'), Line: [pays(100, ['Bill', '902'])] });
    return twin('credits: a stored line whose Amount is no number gives its bill nothing back', credits('overpaid'), again([pays('x', ['Bill', '902'])]), again([pays(100, ['Bill', '902'])]), reads);
  })(),
  ((): Case => {
    const reads = { linkedBills: new Map([['902', { Id: '902', Balance: 0 }], ['901', { Id: '901', Balance: 0 }]]) };
    const again = (Line: Rec[]): GeneralWrite => update('BillPayment', stored('BillPayment', { VendorRef: ref('56'), Line }), { VendorRef: ref('55'), Line: [pays(100, ['Bill', '902'])] });
    return twin('credits: a stored line linking two Bills gives neither its amount back', credits('overpaid'), again([pays(100, ['Bill', '902'], ['Bill', '901'])]), again([pays(100, ['Bill', '902'])]), reads);
  })(),
];

// A3.7.
const DEBTS: Case[] = [
  twin('deposit: an update giving a Deposit a line on a bad-debt account', deposit('bad-debt'), update('Deposit', stored('Deposit'), { Line: [deposited('38')] }), update('Deposit', stored('Deposit'), { Line: [deposited('10')] })),
  twin('deposit: a Deposit line on a bad-debt account', deposit('bad-debt'), createWhole('Deposit', { Line: [deposited('38')] }), createWhole('Deposit')),
  { name: 'deposit: a Purchase line on a bad-debt account passes', write: createWhole('Purchase', { Line: [expense('38')] }) },
  { name: 'deposit: a Bill line on a bad-debt account passes', write: createWhole('Bill', { Line: [expense('38')] }) },
  { name: 'deposit: a Journal Entry line on a bad-debt account passes', write: createWhole('JournalEntry', { Line: [journal('38'), journal('10', { PostingType: 'Credit' })] }) },
  // A4.5: nothing to look up.
  { name: 'deposit: a Deposit line with no AccountRef passes', write: createWhole('Deposit', { Line: [{ Amount: 100, DetailType: 'DepositLineDetail', DepositLineDetail: {} }] }) },
  { name: 'deposit: a Deposit line whose AccountRef is null passes', write: createWhole('Deposit', { Line: [deposited('77', { AccountRef: null })] }) },
  { name: 'money: a Purchase with no Line passes on its header', write: createWhole('Purchase', { Line: undefined }) },
];

export const CASES: Case[] = [...RECEIVABLE, ...LINKS, ...KEPT, ...HEADERS, ...BILLS, ...CREDITS, ...DEBTS];

const lookup = (judge: string, name: string, write: GeneralWrite, drop: Lookup['drop'], detail: Record<string, string>, reads?: Partial<Reads>): Lookup => ({
  name: `${judge}: ${name}`,
  judge,
  reason: 'write:stacks-synced',
  write,
  drop,
  detail,
  reads,
});
const purchase = createWhole('Purchase');

export const LOOKUPS: Lookup[] = [
  ...['holdMoney', 'holdCredits'].flatMap((judge) => [
    lookup(judge, 'no accounts', purchase, 'accounts', { case: 'unread', read: 'accounts', ids: '10,77' }),
    lookup(judge, 'account 77 not held', purchase, ['accounts', '77'], { case: 'unread', read: 'accounts', ids: '77' }),
    lookup(judge, 'account 99 held as null', createWhole('Purchase', { Line: [expense('99')] }), undefined, { case: 'missing' }),
    lookup(judge, 'an account reference x1', createWhole('Purchase', { Line: [expense('x1')] }), undefined, { case: 'reference' }),
    lookup(judge, 'no linkedBills', createWhole('BillPayment'), 'linkedBills', { case: 'unread', read: 'linkedBills', ids: '902' }),
    lookup(judge, 'bill 906 held as null', createWhole('BillPayment', { Line: [pays(100, ['Bill', '906'])] }), undefined, { case: 'missing' }),
    // T3-2: a link typed bill in lower case has its bill asked for.
    lookup(judge, 'a link of type bill, no linkedBills', createWhole('BillPayment', { Line: [pays(100, ['bill', '902'])] }), 'linkedBills', { case: 'unread', read: 'linkedBills', ids: '902' }),
    // T3-1: a stored line's bill is asked for too.
    lookup(
      judge,
      'a stored line on 901 not held, the write giving 902',
      update('BillPayment', stored('BillPayment', { Line: [pays(10, ['Bill', '901'])] }), { Line: [pays(100, ['Bill', '902'])] }),
      ['linkedBills', '901'],
      { case: 'unread', read: 'linkedBills', ids: '901' },
    ),
    // T6-2: and the bill a given line links, over a stored one that is held.
    lookup(
      judge,
      'a given line on 901 not held, the stored one on 902',
      update('BillPayment', stored('BillPayment'), { TotalAmt: 10, Line: [pays(10, ['Bill', '901'])] }),
      ['linkedBills', '901'],
      { case: 'unread', read: 'linkedBills', ids: '901' },
    ),
    lookup(judge, 'a bill link to x1', createWhole('BillPayment', { Line: [pays(100, ['Bill', 'x1'])] }), undefined, { case: 'reference' }),
  ]),
  lookup('holdMoney', 'bill 902 not held, beside 901', createWhole('BillPayment', { Line: [pays(10, ['Bill', '901']), pays(90, ['Bill', '902'])] }), ['linkedBills', '902'], { case: 'unread', read: 'linkedBills', ids: '902' }),
  lookup('holdCredits', 'no stacksBills for a VendorCredit', createWhole('VendorCredit', { VendorRef: ref('55') }), 'stacksBills', { case: 'unread', read: 'stacksBills', ids: '55' }),
  lookup('holdCredits', 'vendor 55 not held', createWhole('VendorCredit', { VendorRef: ref('55') }), ['stacksBills', '55'], { case: 'unread', read: 'stacksBills', ids: '55' }),
  lookup('holdCredits', 'no stacksBills for an Accounts Payable line', createWhole('Purchase', { EntityRef: vendor('55'), Line: [expense('33')] }), 'stacksBills', { case: 'unread', read: 'stacksBills', ids: '55' }),
  lookup(
    'holdCredits',
    "a stored over-payment's vendor 55 not held, the write giving 56",
    update('BillPayment', stored('BillPayment', { VendorRef: ref('55'), TotalAmt: 110 }), { VendorRef: ref('56'), TotalAmt: 100 }),
    ['stacksBills', '55'],
    { case: 'unread', read: 'stacksBills', ids: '55' },
  ),
  lookup('holdCredits', 'no stacksBills for an over-payment', paying(110, pays(100, ['Bill', '902']))('55'), 'stacksBills', { case: 'unread', read: 'stacksBills', ids: '55' }),
  lookup('holdCredits', 'a VendorCredit with no vendor', createWhole('VendorCredit', { VendorRef: undefined }), undefined, { case: 'reference' }),
  lookup('holdDeposit', 'no accounts', createWhole('Deposit'), 'accounts', { case: 'unread', read: 'accounts', ids: '10,77' }),
  lookup('holdDeposit', 'account 99 held as null', createWhole('Deposit', { Line: [deposited('99')] }), undefined, { case: 'missing' }),
  lookup('holdDeposit', 'an account reference x1', createWhole('Deposit', { DepositToAccountRef: ref('x1') }), undefined, { case: 'reference' }),
];

/** Plan P7: nothing to hold asks for no Stacks bills. */
export const NO_ASK: { name: string; write: GeneralWrite }[] = [
  { name: 'a Purchase on an expense account', write: purchase },
  { name: 'a Bill Payment within its bills', write: createWhole('BillPayment') },
];
