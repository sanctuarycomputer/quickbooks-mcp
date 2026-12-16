// Sanctuary Computer (quickbooks-mcp-444): what the settle tests share: a pending create as the ledger lists it, books that answer a
// settle's query by reading its statement, and a started world to run settlePending in.
import { existsSync, writeFileSync } from 'fs';
import { join } from 'path';
import { currentCall } from '../../../../src/clients/call-context.js';
import { canonicalJson, sha256Hex } from '../../../../src/write/canonical.js';
import type { GeneralAttempt, GeneralIntentLine } from '../../../../src/write/general-receipt.js';
import type { GeneralEntityDef } from '../../../../src/write/general/family.js';
import { settlePending, turnOffBoth } from '../../../../src/write/general/settle.js';
import type { Rec } from '../../../../src/write/general/rules/index.js';
import type { WriteKit } from '../../../../src/write/kit.js';
import { contractEntity, generalCall, STAMP_NOW, world, type Rig } from '../../write-rig.js';
import type { GeneralScript } from '../receipt-rig.js';

export const MINUTE = 60_000;
export const OK = { answer: { ok: true, notion: true } };

type Unanswered = { minutes?: number; at?: string; op?: 'create' | 'reverse'; undo_of?: string | null; n?: number; result?: 'unknown' | null; body?: Rec };
/**
 * A create or a reversal the ledger lists with no outcome, or `unknown`: the record of `name`'s contract call (`vendor-create`), or
 * `body` in its place, `minutes` before the rig's clock, or at `at`.
 */
export function unanswered(name: string, { minutes = 20, at, op = 'create', undo_of = null, n = 1, result = 'unknown', body }: Unanswered = {}): GeneralAttempt {
  const { entity, ...given } = (body === undefined ? generalCall(name).params.record : { entity: name, ...body }) as Rec & { entity: string };
  const fields = Object.keys(given).sort();
  const intent: GeneralIntentLine = {
    v: '1.4',
    kind: 'intent',
    family: 'general',
    key: `quickbooks-write:garden3d:g:${entity.toLowerCase()}:new:0:${n}`,
    n,
    at: at ?? new Date(STAMP_NOW - minutes * MINUTE).toISOString(),
    company: 'garden3d',
    entity,
    op,
    id: null,
    sync_token: null,
    fields,
    before: {},
    after: given,
    digests: Object.fromEntries(fields.map((field) => [field, sha256Hex(canonicalJson(given[field]))])),
    reason: 'r',
    undo_of,
  } as GeneralIntentLine;
  return { intent, result, id_after: null, sync_token_after: null, settled_by: null };
}

/** A record QuickBooks made: `body` with what it adds, created at `made`. */
export const madeRecord = (body: Rec, id: string, made: string, over: Rec = {}): Rec => ({
  ...structuredClone(body),
  Id: id,
  SyncToken: '0',
  domain: 'QBO',
  sparse: false,
  MetaData: { CreateTime: made, LastUpdatedTime: made },
  ...over,
});

const STATEMENT = /^select \* from ([A-Za-z]+) where (Active IN \(true, false\) and )?MetaData\.CreateTime >= '([^']+)' and MetaData\.CreateTime <= '([^']+)' startposition ([0-9]+) maxresults ([0-9]+)$/;
/**
 * QuickBooks' answer to a settle's query, read from its statement: the entity's records whose `MetaData.CreateTime` the two bounds hold,
 * an inactive one only with the `Active` clause; a statement of any other form finds nothing. `statements` is what was asked.
 */
export function madeBooks(records: Record<string, Record<string, any>[]>) {
  const statements: string[] = [];
  const onQuery = (statement: string): any => {
    statements.push(statement);
    const parts = STATEMENT.exec(statement);
    // Another read of the call's own, such as a Customer create's names: none held.
    if (parts === null) return { QueryResponse: {}, time: '2026-11-18T07:00:00.000-08:00' };
    const [, entity, active, from, to, start, max] = parts;
    const held = (records[entity] ?? []).filter((record) => {
      const made = Date.parse(record.MetaData.CreateTime);
      return made >= Date.parse(from) && made <= Date.parse(to) && (active !== undefined || record.Active !== false);
    });
    return { QueryResponse: { [entity]: held.slice(Number(start) - 1, Number(start) - 1 + Number(max)) }, time: '2026-11-18T07:00:00.000-08:00' };
  };
  return { onQuery, statements };
}

/** A started world with both switch files there, its clock `now()` unless the kit gives one, and what a settle needs of it. */
export async function settling(rig: Rig, intents: GeneralAttempt[], script: GeneralScript = {}, kit: Partial<WriteKit> = {}, defs: GeneralEntityDef[] = ['Purchase', 'Vendor', 'Customer', 'Bill', 'JournalEntry'].map((name) => contractEntity(name))) {
  const w = world(rig, {}, { general: { pending: [{ answer: { ok: true, intents } }], ...script } });
  const generalPath = join(w.dir, 'general-write-enabled');
  writeFileSync(generalPath, '');
  w.env.QBO_GENERAL_WRITE_SWITCH = generalPath;
  const clock = { now: STAMP_NOW };
  const { mode, runtime } = await w.start({ wall: () => clock.now, ...kit });
  const entities = new Map(defs.map((def) => [def.entity, def]));
  let failure: unknown = 'not run';
  const run = () =>
    rig.inCall(() =>
      mode.inGeneral(async () => {
        const out = await settlePending({ company: 'garden3d', door: { cfg: runtime.cfg, kit: mode.kit }, wall: mode.kit.wall, entities, turnOffBoth: () => turnOffBoth(mode.sw, mode.kit, runtime.cfg) });
        failure = currentCall()!.failure;
        return out;
      }),
    );
  const requests = (): Rec[] => w.general.requests() as Rec[];
  return {
    w,
    clock,
    run,
    files: () => [w.switchPath, generalPath].map((path) => existsSync(path)),
    cmds: () => requests().map(({ cmd }) => cmd),
    outcomes: () => requests().filter(({ cmd }) => cmd === 'outcome'),
    created: () => requests().filter(({ cmd }) => cmd === 'created'),
    failure: () => failure,
  };
}

/** The outcome request a read records for `attempt`. */
export const readOutcome = (attempt: GeneralAttempt, over: Rec): Rec => ({
  cmd: 'outcome',
  company: 'garden3d',
  family: 'general',
  key: attempt.intent.key,
  result: 'failed',
  id_after: null,
  sync_token_after: null,
  settled_by: 'read',
  diff: null,
  error: null,
  note: null,
  ...over,
});
