// Sanctuary Computer (quickbooks-mcp-436): 442's rules run on every reversal before anything is sent, contract 1.4 §27 ("it runs every
// rule"), through the started server: none posts to Accounts Receivable, credits a vendor with an open Stacks bill, or lands in a closed
// period. Each original is one the plan reverses; the rules alone refuse it.
import { describe, expect, it, jest } from '@jest/globals';
import type { Rec } from '../../../../../src/write/general/rules/index.js';
import { writeRig } from '../../../write-rig.js';
import { textOf, type undoFixture } from '../../settle/undo-rig.js';
import { CLOSE_DATE, KINDS, ORIGINALS, resultOf, reversing, type Kind } from './rig.js';

jest.setTimeout(30000);
const rig = writeRig();

const RECEIVABLE = 'reason: write:stacks-synced\n\nA line or the record posts to accounts receivable, which Stacks syncs; nothing was sent.';
const PAYABLE = 'reason: write:stacks-synced\n\nThe vendor has an open Stacks bill a payable posting could be applied to; nothing was sent.';
const UNNAMED = 'reason: write:stacks-synced\n\nA posting to accounts payable names no vendor; nothing was sent.';
const CLOSED = "reason: write:closed\n\nThe record's date is on or before the company's close date; nothing was sent.";
const VENDOR_ENTITY = { Type: 'Vendor', EntityRef: { value: '5101' } };
const journal = (side: string, account: string, detail: Rec = {}): Rec => ({ Id: account, DetailType: 'JournalEntryLineDetail', Amount: 80, JournalEntryLineDetail: { PostingType: side, AccountRef: { value: account }, ...detail } });
const expense = (account: string): Rec => ({ Id: '1', DetailType: 'AccountBasedExpenseLineDetail', Amount: 62, AccountBasedExpenseLineDetail: { AccountRef: { value: account } } });
const deposited = (account: string, detail: Rec = {}): Rec => ({ Id: '1', Amount: 100, DepositLineDetail: { AccountRef: { value: account }, ...detail } });

/** For each type: the original moved onto Accounts Receivable, and onto Accounts Payable, in a way the plan still reverses. */
const ON: Record<Kind, { receivable: Rec; payable: Rec; payableText: string }> = {
  journalentry: {
    receivable: { Line: [journal('Debit', '32', { Entity: { Type: 'Customer', EntityRef: { value: '5201' } } }), journal('Credit', '40')] },
    payable: { Line: [journal('Debit', '77'), journal('Credit', '33', { Entity: VENDOR_ENTITY })] },
    payableText: PAYABLE,
  },
  card: { receivable: { Line: [expense('32')] }, payable: { Line: [expense('33')] }, payableText: PAYABLE },
  credit: { receivable: { Line: [expense('32')] }, payable: { Line: [expense('33')] }, payableText: PAYABLE },
  // A cash or check line on either is the plan's to refuse (narrowed): the paying account is the rules'.
  cash: { receivable: { AccountRef: { value: '32' } }, payable: { AccountRef: { value: '33' } }, payableText: PAYABLE },
  transfer: { receivable: { FromAccountRef: { value: '32' } }, payable: { FromAccountRef: { value: '33' } }, payableText: UNNAMED },
  deposit: { receivable: { Line: [deposited('32')] }, payable: { Line: [deposited('33', { Entity: { value: '5101', type: 'Vendor' } })] }, payableText: PAYABLE },
};

function world(kind: Kind, over: Rec) {
  const u = reversing(rig, kind, over);
  u.g.books['account/32'] = { Account: { Id: '32', SyncToken: '0', AccountType: 'Accounts Receivable', AccountSubType: 'AccountsReceivable' } };
  u.g.books['account/33'] = { Account: { Id: '33', SyncToken: '0', AccountType: 'Accounts Payable', AccountSubType: 'AccountsPayable' } };
  // Vendor 5101 has an open Stacks bill.
  u.g.set({ onQuery: () => ({ QueryResponse: { Bill: [{ Id: '6290', DocNumber: 'Stacks_77', Balance: 100, VendorRef: { value: '5101' } }] } }) as any });
  return u;
}
type Result = ReturnType<typeof undoFixture>;
const refusedBy = async (u: ReturnType<typeof world>): Promise<string> => {
  const text = textOf((await u.undo()) as Result);
  expect(rig.posts()).toEqual([]);
  expect(u.g.intents()).toEqual([]);
  return text;
};

describe.each(KINDS)("442's rules on the reversal of a %s", (kind) => {
  it('posting to Accounts Receivable: write:stacks-synced', async () => {
    expect(await refusedBy(world(kind, ON[kind].receivable))).toBe(RECEIVABLE);
  });
  it('crediting a vendor with an open Stacks bill, or Accounts Payable for none: write:stacks-synced', async () => {
    expect(await refusedBy(world(kind, ON[kind].payable))).toBe(ON[kind].payableText);
  });
  it('dated in a closed period: write:closed', async () => {
    expect(await refusedBy(world(kind, { TxnDate: CLOSE_DATE }))).toBe(CLOSED);
  });
  it('as it ships, not refused', async () => {
    const u = world(kind, {});
    expect(resultOf((await u.undo()) as Result)).toBe('sent');
    expect(String(ORIGINALS[kind].stored.TxnDate) > CLOSE_DATE).toBe(true);
  });
  it('links nothing: what is sent holds no LinkedTxn at any depth (spec D7)', async () => {
    const u = world(kind, {});
    expect(resultOf((await u.undo()) as Result)).toBe('sent');
    expect(JSON.stringify(u.body())).not.toContain('LinkedTxn');
  });
});
