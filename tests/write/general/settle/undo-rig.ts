// Sanctuary Computer (quickbooks-mcp-444): what the undo entry's tests share: an attempt as `lookup` answers it, the three kinds of undo
// contract 1.4's fixtures show, and a general world that enters the path by `runUndo` as 443's tool will.
import { existsSync, readFileSync } from 'fs';
import { canonicalJson, sha256Hex } from '../../../../src/write/canonical.js';
import { CLEAR } from '../../../../src/write/general/compare/record.js';
import type { GeneralEntityDef } from '../../../../src/write/general/family.js';
import { runUndo, type UndoParams, type UndoPlan } from '../../../../src/write/general/path.js';
import type { Rec } from '../../../../src/write/general/rules/index.js';
import { fakePath } from '../../../helpers/server.js';
import { generalWorld, STAMP_NOW, type GeneralWorld, type Rig, type WriteServer } from '../../write-rig.js';
import type { GeneralScript } from '../receipt-rig.js';
import { MINUTE } from './settle-rig.js';

export const digestsOf = (after: Rec, fields: readonly string[]): Record<string, string> => Object.fromEntries(fields.map((field) => [field, sha256Hex(canonicalJson(after[field] ?? null))]));

export type Told = {
  entity?: string;
  op?: 'create' | 'update' | 'inactivate' | 'restore' | 'reverse';
  id?: string | null;
  token?: string | null;
  n?: number;
  minutes?: number;
  before?: Rec;
  after?: Rec;
  undo_of?: string | null;
  result?: string | null;
  id_after?: string | null;
  sync_token_after?: string | null;
  settled_by?: 'read' | null;
};
/** An attempt as `pending` lists it: by default 433's payee fill of Purchase 6101, sent a day ago. */
export function attemptOf({ entity = 'Purchase', op = 'update', n = 1, minutes = 1440, undo_of = null, ...told }: Told = {}): Rec & { intent: Rec & { key: string } } {
  const makes = op === 'create' || op === 'reverse';
  const { id = makes ? null : '6101', token = makes ? null : '5', before = {}, after = { EntityRef: { value: '5101', type: 'Vendor' } }, result = 'sent' } = told;
  const landed = result === 'sent' || result === 'sent-diff';
  const { id_after = makes && landed ? '5102' : null, sync_token_after = landed ? '6' : null, settled_by = null } = told;
  const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  const intent = {
    v: '1.4',
    kind: 'intent',
    family: 'general',
    key: `quickbooks-write:garden3d:g:${entity.toLowerCase()}:${id ?? 'new'}:${token ?? '0'}:${n}`,
    n,
    at: new Date(STAMP_NOW - minutes * MINUTE).toISOString(),
    company: 'garden3d',
    entity,
    op,
    id,
    sync_token: token,
    fields,
    before,
    after,
    digests: digestsOf(after, fields),
    reason: 'r',
    undo_of,
  };
  return { intent, result, id_after, sync_token_after, settled_by };
}
/** `lookup`'s ok answer of it. */
export const found = (attempt: Rec): { answer: unknown } => ({ answer: { ok: true, ...attempt } });
export const keyOf = (attempt: { intent: { key: string } }): string => attempt.intent.key;
/** The ok answer to an undo's intent. */
export const taken = (key: string): { answer: unknown } => ({ answer: { ok: true, key, n: Number(key.split(':')[6]) } });
export const paramsOf = (attempt: { intent: { key: string } }, over: Partial<UndoParams> = {}): UndoParams => ({ receipt: keyOf(attempt), reason: 'Fixture write for contract 1.4', ...over });

type Result = { content: { type: 'text'; text: string }[]; isError?: boolean };
export const undoFixture = (name: string): Result => JSON.parse(readFileSync(fakePath(`general/tool-results/qbo_undo_write/${name}.json`), 'utf8')) as Result;
export const textOf = ({ content }: Result): string => content[0].text;
export const reasonOf = (result: Result): string => textOf(result).split('\n')[0];
export const lineOf = (result: Result): Rec => JSON.parse(textOf(result)) as Rec;

/** The three kinds as the fixtures have them: the attempt, what its undo's plan answers, the undo's own key, and what QuickBooks stores. */
export const KINDS = {
  restore: {
    attempt: attemptOf(),
    plan: { ok: true, fields: { EntityRef: CLEAR } },
    key: 'quickbooks-write:garden3d:g:purchase:6101:6:1',
    // The rig counts on from the edited record's SyncToken 6 (quickbooks-mcp-391).
    over: {},
    fixture: 'restore-sent',
  },
  inactivate: {
    attempt: attemptOf({ entity: 'Vendor', op: 'create', after: { DisplayName: 'Fixture Vendor Two' }, sync_token_after: '0' }),
    plan: { ok: true, fields: { Active: false } },
    key: 'quickbooks-write:garden3d:g:vendor:5102:0:1',
    over: { SyncToken: '1', DisplayName: 'Fixture Vendor Two (deleted)' },
    fixture: 'inactivate-sent',
  },
  reverse: {
    attempt: attemptOf({ op: 'create', n: 3, after: { TxnDate: '2026-12-01' }, id_after: '6102', sync_token_after: '0' }),
    plan: {
      ok: true,
      entity: 'JournalEntry',
      fields: {
        TxnDate: '2026-12-01',
        PrivateNote: 'Reverses Purchase 6102 (Stacksbot, quickbooks-write:garden3d:g:purchase:new:0:3)',
        Line: [
          { DetailType: 'JournalEntryLineDetail', Amount: 42, JournalEntryLineDetail: { PostingType: 'Credit', AccountRef: { value: '77' } } },
          { DetailType: 'JournalEntryLineDetail', Amount: 42, JournalEntryLineDetail: { PostingType: 'Debit', AccountRef: { value: '35' } } },
        ],
      },
    },
    key: 'quickbooks-write:garden3d:g:journalentry:new:0:3',
    over: { Id: '6404' },
    fixture: 'reverse-purchase-cash-sent',
  },
} as const;
export type Kind = keyof typeof KINDS;
/** The records the undos act on, as QuickBooks holds them now. */
export const VENDOR_5102: Rec = { Id: '5102', SyncToken: '0', DisplayName: 'Fixture Vendor Two', Active: true, Balance: 0 };
export const PURCHASE_6102: Rec = {
  Id: '6102',
  SyncToken: '0',
  TxnDate: '2026-12-01',
  PaymentType: 'Cash',
  AccountRef: { value: '35' },
  Line: [{ Id: '1', DetailType: 'AccountBasedExpenseLineDetail', Amount: 42, AccountBasedExpenseLineDetail: { AccountRef: { value: '77' } } }],
};

/** A general world whose `undo` and `call` share one server, started by whichever runs first. */
export function undoWorld(rig: Rig, script: GeneralScript, defs: readonly GeneralEntityDef[] = []): GeneralWorld & { undo(params: UndoParams, plan: UndoPlan): Promise<any> } {
  const g = generalWorld(rig, script, defs);
  const { start } = g;
  let server: WriteServer | undefined;
  // `call` starts by `g.start` too.
  g.start = async (kit) => (server = await start(kit));
  g.books['vendor/5102'] = { Vendor: VENDOR_5102 };
  g.books['purchase/6102'] = { Purchase: PURCHASE_6102 };
  g.edit('Purchase', { SyncToken: '6', EntityRef: { value: '5101', type: 'Vendor' } });
  return Object.assign(g, {
    undo: async (params: UndoParams, plan: UndoPlan): Promise<any> => {
      const { mode, runtime } = server ?? (await g.start());
      const { registry, sw, kit } = mode;
      const result = await runUndo('garden3d', params, plan, { runtime, tools: { registry, sw, kit }, inGeneral: mode.inGeneral, entities: g.entities });
      // For the rig's token collector, as a client's results are.
      rig.results.push(result);
      return result;
    },
  });
}

/** A world ready to undo `kind`, its plan's calls kept. `script` goes over its own. */
export function undoing(rig: Rig, kind: Kind, script: GeneralScript = {}, { defs = [], params = {}, attempt = KINDS[kind].attempt as Rec & { intent: Rec & { key: string } }, plan }: { defs?: GeneralEntityDef[]; params?: Partial<UndoParams>; attempt?: Rec & { intent: Rec & { key: string } }; plan?: UndoPlan } = {}) {
  const { key, over, plan: answer } = KINDS[kind];
  const g = undoWorld(rig, { lookup: [found(attempt)], created: [{ answer: { ok: true, created: true, settled_by: null } }], intent: [taken(key)], ...script }, defs);
  g.stores(over);
  const given: Parameters<UndoPlan>[0][] = [];
  const planned: UndoPlan = async (input) => {
    given.push(input);
    return (plan ?? (async () => answer as Awaited<ReturnType<UndoPlan>>))(input);
  };
  const files = (): boolean[] => [g.switchPath, g.generalPath].map((path) => existsSync(path));
  return { g, given, files, key, run: (): Promise<any> => g.undo(paramsOf(attempt, params), planned) };
}
