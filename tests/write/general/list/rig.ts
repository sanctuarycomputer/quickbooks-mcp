// Sanctuary Computer (quickbooks-mcp-434): 433's `generalWorld` serving the real list entities, one contract call at a time.
import { readFileSync } from 'fs';
import type { Rec } from '../../../../src/write/general/family.js';
import { ENTITIES } from '../../../../src/write/general/list/index.js';
import type { QboWriteParams } from '../../../../src/write/general/tool.js';
import { fakePath } from '../../../helpers/server.js';
import { REAL_FAMILIES } from '../../../../src/write/general/registry.js';
import { generalCall, generalWorld, intentOk, type Rig } from '../../write-rig.js';
import type { GeneralScript } from '../receipt-rig.js';
import { undoTool } from '../undo/tool-rig.js';

export type Result = { content: { type: 'text'; text: string }[]; isError?: boolean };
export const LIST = ['vendor', 'customer', 'account', 'class', 'item'];

export const fixtureOf = (name: string): Result => JSON.parse(readFileSync(fakePath(`general/tool-results/qbo_write/${name}.json`), 'utf8'));
export const textOf = ({ content }: Result): string => content[0].text;
/** A refusal's header block: its text under it is free (contract §5 Errors, §23). */
export const blockOf = (result: Result): string => textOf(result).split('\n\n')[0];
export const resultOf = (result: Result): unknown => (result.isError === true ? textOf(result).split('\n')[0] : JSON.parse(textOf(result)).result);

/**
 * A world the contract's call `name` is sent in, with `record` over its fields. QuickBooks stores what it is sent. The intent's answer is
 * the receipt command's ok one for this call: the default general script asks none.
 */
export function listWorld(rig: Rig, name: string, record: Rec = {}, script: GeneralScript = {}) {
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
    queries: (): Record<string, string>[] => queriesOf(rig),
  };
}

/** Each POST's query, without its `minorversion` and `requestid` (an update's `operation` kept). */
export const queriesOf = (rig: Rig): Record<string, string>[] =>
  rig.posts().map(({ path }) => Object.fromEntries([...new URL(path!, 'https://q').searchParams].filter(([key]) => key !== 'minorversion' && key !== 'requestid')));

/** An Item a list create made, as QuickBooks holds it: the invoices read needs its CreateTime. */
export const ITEM_5502: Rec = { Id: '5502', SyncToken: '0', Name: 'Fixture Service Two', Type: 'Service', IncomeAccountRef: { value: '40' }, Active: true, MetaData: { CreateTime: '2026-12-01T09:00:00-08:00' } };

/** No intent asked, and nothing sent. */
export function nothingSent(rig: Rig, g: { cmds(): string[] }): void {
  if (g.cmds().includes('intent') || rig.posts().length > 0) throw new Error(`sent: ${JSON.stringify([g.cmds(), rig.posts().length])}`);
}

type Attempt = Parameters<typeof undoTool>[1];
/**
 * The undo of `attempt` through `qbo_undo_write` with the families as they ship, `stored` the record QuickBooks holds now. QuickBooks
 * answers the one POST with the body (a sparse one over the stored record), the next SyncToken and `rename` on top: each is answered whole.
 */
export function listUndo(rig: Rig, attempt: Attempt, key: string, stored: Rec, script: GeneralScript = {}, rename: Rec = {}) {
  const u = undoTool(rig, attempt, key, script, REAL_FAMILIES);
  const entity = attempt.intent.entity as string;
  u.g.books[`${entity.toLowerCase()}/${stored.Id as string}`] = { [entity]: stored };
  u.g.set({
    post: (call) => {
      const body = JSON.parse(call.body) as Rec;
      // A whole body replaces the record, so a field it leaves out is gone; a sparse one changes only its own.
      const answer = { ...(body.sparse === false ? {} : stored), ...body, SyncToken: String(Number(stored.SyncToken) + 1), domain: 'QBO', sparse: false, ...rename };
      return { status: 200, body: JSON.stringify({ [entity]: answer, time: '2026-11-18T07:00:00.000-08:00' }) };
    },
  });
  return u;
}

/** The undo's answer is an error, with no intent asked and nothing sent. */
export async function refused(rig: Rig, u: ReturnType<typeof listUndo>): Promise<Result> {
  const result = (await u.undo()) as Result;
  if (result.isError !== true) throw new Error(`not refused: ${textOf(result)}`);
  nothingSent(rig, u.g);
  return result;
}
