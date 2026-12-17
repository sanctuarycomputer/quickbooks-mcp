// Sanctuary Computer (quickbooks-mcp-434): 433's `generalWorld` serving the real list entities, one contract call at a time.
import { readFileSync } from 'fs';
import type { Rec } from '../../../../src/write/general/family.js';
import { ENTITIES } from '../../../../src/write/general/list/index.js';
import type { QboWriteParams } from '../../../../src/write/general/tool.js';
import { fakePath } from '../../../helpers/server.js';
import { generalCall, generalWorld, intentOk, type Rig } from '../../write-rig.js';
import type { GeneralScript } from '../receipt-rig.js';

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
    /** Each POST's query, without its `minorversion` and `requestid` (an update's `operation` kept). */
    queries: (): Record<string, string>[] =>
      rig.posts().map(({ path }) => Object.fromEntries([...new URL(path!, 'https://q').searchParams].filter(([key]) => key !== 'minorversion' && key !== 'requestid'))),
  };
}

/** No intent asked, and nothing sent. */
export function nothingSent(rig: Rig, g: { cmds(): string[] }): void {
  if (g.cmds().includes('intent') || rig.posts().length > 0) throw new Error(`sent: ${JSON.stringify([g.cmds(), rig.posts().length])}`);
}
