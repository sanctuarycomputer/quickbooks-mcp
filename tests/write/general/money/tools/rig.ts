// Sanctuary Computer (quickbooks-mcp-435): 433's `generalWorld` serving the real money entities, one contract call at a time.
import { readFileSync } from 'fs';
import type { Rec } from '../../../../../src/write/general/family.js';
import { ENTITIES } from '../../../../../src/write/general/money/index.js';
import type { QboWriteParams } from '../../../../../src/write/general/tool.js';
import { fakePath } from '../../../../helpers/server.js';
import type { GeneralScript } from '../../receipt-rig.js';
import { generalCall, generalWorld, intentOk, type Rig } from '../../../write-rig.js';

export type Result = { content: { type: 'text'; text: string }[]; isError?: boolean };
export const MONEY = ['purchase', 'bill', 'billpayment', 'journalentry', 'transfer', 'deposit', 'vendorcredit'];
export const CLOSE_DATE = '2026-10-31';
/** A company keeping books in several currencies, its home one USD unless given. */
export const multi = (currency: Rec = { HomeCurrency: { value: 'USD' } }) => ({
  Preferences: { AccountingInfoPrefs: { BookCloseDate: CLOSE_DATE }, CurrencyPrefs: { MultiCurrencyEnabled: true, ...currency } },
});
export const FAILED = { answer: { status: 500, body: '{}' } } as any;
export const RECEIVABLE = { Account: { Id: '32', SyncToken: '0', AccountType: 'Accounts Receivable', AccountSubType: 'AccountsReceivable' } };

export const fixtureOf = (name: string): Result => JSON.parse(readFileSync(fakePath(`general/tool-results/qbo_write/${name}.json`), 'utf8'));
export const textOf = ({ content }: Result): string => content[0].text;
export const reasonOf = (result: Result): string => textOf(result).split('\n')[0];
export const resultOf = (result: Result): unknown => (result.isError === true ? reasonOf(result) : JSON.parse(textOf(result)).result);

/** A world the contract's call `name` is sent in, with `record` over its fields. QuickBooks stores what it is sent. */
export function moneyWorld(rig: Rig, name: string, record: Rec = {}, script: GeneralScript = {}) {
  const given = generalCall(name).params;
  const params = { ...given, record: { ...given.record, ...record } } as QboWriteParams;
  const g = generalWorld(rig, { intent: [intentOk(params)], ...script }, ENTITIES);
  g.stores();
  return {
    g,
    params,
    call: (): Promise<Result> => g.call(params),
    /** The bodies POSTed. */
    bodies: (): any[] => rig.posts().map((post) => JSON.parse(post.body)),
  };
}
