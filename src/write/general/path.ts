// Sanctuary Computer (quickbooks-mcp-433): the checked general write's path, contract 1.4 §24 General order (docs/contracts/quickbooks.md in
// Stacksbot): its steps in order, the first that refuses answering, and the send send.ts's. Nothing is sent before the receipt command has taken the intent.
// Changed by Sanctuary Computer (quickbooks-mcp-444): what a build step answers goes through one JSON round trip (asJson), and checkBuilt
// walks it for a symbol to any depth, an undo's clears held to the names it cleared (444 spec "How a clear travels", "The JSON round trip").
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { runInCall } from "../../clients/call-context.js";
import type { WriteConfig } from "../../clients/config.js";
import type { WriteRuntime } from "../../helpers/register-tool.js";
import { GuardRefusedError } from "../../http-guard.js";
import { canonicalJson } from "../canonical.js";
import type { ChangeTools } from "../change.js";
import { askIntent, askUndone, type GeneralEntity as EntityName, type GeneralIntent, type ReceiptDoor } from "../general-receipt.js";
import { sha256Hex } from "../guard-rules.js";
import type { Refusal } from "../pre-send.js";
import { forkReason, withTail } from "../results.js";
import { isId, isRecord } from "../rules.js";
import { readSweep } from "../sweep.js";
import type { Switch } from "../switch.js";
import { updateBody } from "./compare/form.js";
import { CLEAR, type Changes } from "./compare/record.js";
import { selfCheck } from "./compare/self-check.js";
import { declaredFields, pathOf, type BuildAnswer, type GeneralEntityDef } from "./family.js";
import { canonicalId, gatherReads, readById, readLinked, readPrefs } from "./reads.js";
import { afterWrite, firstRefusal, type Rec } from "./rules/index.js";
import { own } from "./rules/record.js";
import { sendGeneral } from "./send.js";
import { settlePending, turnOffBoth } from "./settle.js";
import { generalError } from "./texts.js";
import type { QboWriteParams } from "./tool.js";

/** Step 1: general writes are on only when the general switch is named and both switch files are there. */
export async function generalOn(sw: Switch, cfg: WriteConfig): Promise<boolean> {
  return cfg.generalWriteSwitch !== null && (await sw.isOn(cfg.writeSwitch)) && (await sw.isOn(cfg.generalWriteSwitch));
}

/** The server's parts, and its entities by name. `form` is a test's seam. */
export type PathDeps = {
  runtime: WriteRuntime;
  tools: ChangeTools;
  inGeneral: <T>(fn: () => Promise<T>) => Promise<T>;
  entities: ReadonlyMap<string, GeneralEntityDef>;
  form?: typeof updateBody;
};

const FORK_ERROR: Refusal = Object.freeze({ ok: false, reason: "fork-error" });

/** A refusal before the send, as the call answers it: a `write:` reason's text by its case, any other a 1.0 fork reason's. */
const refused = ({ reason, detail = {}, ...rest }: Refusal): CallToolResult =>
  reason.startsWith("write:") ? generalError(reason, detail.case ?? "", {}, { field: detail.field }) : forkReason({ ...rest, reason });

/**
 * The call's record with each id as QuickBooks stores it (spec D7): a reference's `value` and a link's `TxnId`, at any depth. What isn't an
 * id, such as a currency, stays.
 */
export function canonicalRefs(record: Rec): Rec {
  const fold = (value: unknown, key: string): unknown => {
    if (Array.isArray(value)) return value.map((item) => fold(item, key));
    if (!isRecord(value)) return value;
    const idKey = key.endsWith("Ref") ? "value" : key === "LinkedTxn" ? "TxnId" : undefined;
    return Object.fromEntries(Object.entries(value).map(([name, part]) => [name, name === idKey && isId(part) ? canonicalId(part) : fold(part, name)]));
  };
  return fold(record, "") as Rec;
}

/**
 * Each top-level value as JSON gives it back, a clear kept as it is; one JSON has no form for is left out. The checks, the form, the
 * self-check, the intent and the compare all read this, so they read what is sent.
 */
export function asJson(fields: Rec): Rec {
  return Object.fromEntries(
    Object.entries(fields).flatMap(([name, value]) => {
      if (value === CLEAR) return [[name, CLEAR]];
      const text = JSON.stringify(value);
      return text === undefined ? [] : [[name, JSON.parse(text)]];
    }),
  );
}

/** Whether a symbol is anywhere in `fields`, to any depth, but a top-level clear of a name in `cleared`. Walked with a stack, each object once, so one that holds itself ends. */
function strays(fields: Rec, cleared: readonly string[]): boolean {
  const stack: unknown[] = Object.entries(fields).flatMap(([name, value]) => (value === CLEAR && cleared.includes(name) ? [] : [value]));
  const seen = new Set<object>();
  while (stack.length > 0) {
    const next = stack.pop();
    if (typeof next === "symbol") return true;
    if (next === null || typeof next !== "object" || seen.has(next)) continue;
    seen.add(next);
    for (const value of Object.values(next)) stack.push(value);
  }
  return false;
}

const MAX_FIELDS = 100;
const INCLUDE = canonicalJson({ include: "donotupdateaccountontxns" });
/**
 * Step 7's checks of what a build step answered, before anything rests on it: a break of its own rules is fork-error. A symbol is read on
 * the answer as given, which JSON would drop: only a top-level clear of each name in `cleared`, which an undo's plan cleared, is taken, and
 * each of those must still be one after the round trip. An answer JSON refuses, as one that holds itself, is fork-error too. The rest is read after the round trip, so a top-level undefined alone still leaves a create nothing to make.
 */
export function checkBuilt(def: GeneralEntityDef, op: "create" | "update", { fields: raw, query }: Extract<BuildAnswer, { ok: true }>, cleared: readonly string[] = []): Refusal | null {
  let fields: Rec;
  try {
    if (strays(raw, cleared)) return FORK_ERROR;
    fields = asJson(raw);
  } catch {
    return FORK_ERROR;
  }
  if (!cleared.every((name) => own(fields, name) === CLEAR)) return FORK_ERROR;
  const names = Object.keys(fields);
  const asked = canonicalJson(query) === (def.entity === "Item" && op === "update" ? INCLUDE : "{}");
  const declared = declaredFields(def);
  const known = names.every((name) => declared.includes(name));
  if (!asked || !known || names.length > MAX_FIELDS) return FORK_ERROR;
  return op === "create" && names.length === 0 ? { ok: false, reason: "write:noop" } : null;
}

/** What the receipt command is asked to hold (§28): the changed fields alone, with their values before and after. */
export function intentFor(op: "create" | "update", entity: EntityName, id: string | null, syncToken: string | null, fetched: Rec | null, changes: Changes, reason: string): GeneralIntent {
  // The default sort is by code unit.
  const fields = Object.keys(changes).sort();
  const before = Object.fromEntries(fields.flatMap((field) => (own(fetched ?? {}, field) === undefined ? [] : [[field, fetched?.[field]]])));
  // A cleared field has no value after, and hashes as null.
  const after = Object.fromEntries(fields.flatMap((field) => (changes[field] === CLEAR ? [] : [[field, changes[field]]])));
  const digests = Object.fromEntries(fields.map((field) => [field, sha256Hex(canonicalJson(own(after, field) ?? null))]));
  return { entity, op, id, sync_token: syncToken, fields, before, after, digests, reason, undo_of: null };
}

/** The most bytes one pending item may be, so that five fit an answer: floor((1,048,576 - 64) / 5), receipt-cmd.ts's limit less the answer's own. */
export const PENDING_ITEM_MAX = 209_702;
/** What an item holds beside its intent and its key, at most. */
const ITEM_REST = 512;
/** Whether `pending` could list this intent beside four as large (spec D9). `key` is its attempt key at its longest. */
export function intentFits(company: string, intent: GeneralIntent, key: string): boolean {
  const bytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value));
  return bytes({ cmd: "intent", company, family: "general", ...intent }) + 2 * bytes(key) + ITEM_REST <= PENDING_ITEM_MAX;
}

type Call = { company: string; params: QboWriteParams; def: GeneralEntityDef; door: ReceiptDoor };

/** Steps 4 to 10, in the call. */
async function steps({ company, params, def, door }: Call, deps: PathDeps): Promise<CallToolResult> {
  const { op, reason, sync_token: given } = params;
  const { cfg } = deps.runtime;
  const { sw, kit } = deps.tools;
  const entity = def.entity as EntityName;
  const id = op === "update" ? canonicalId(params.id as string) : null;
  const { entity: _named, ...record } = params.record;
  const fields = canonicalRefs(record);

  // Step 4.
  const read = await readPrefs();
  if (!read.ok) return refused(read);
  let fetched: Rec | null = null;
  if (id !== null) {
    const got = await readById(pathOf(entity), id);
    if (got.kind === "missing") return generalError("write:not-found", "", {});
    if (got.kind === "failed") return forkReason(got.failure);
    fetched = got.record;
  }
  const write = { entity, op, fields, form: def.updateForm, after: afterWrite(fetched, fields, []), fetched };
  const gathered = await gatherReads(write, { accountingInfoPrefs: read.accountingInfoPrefs }, { company, door, wall: kit.wall, entity: def });
  if (!gathered.ok) return refused(gathered);

  // Step 5.
  const rule = firstRefusal(write, gathered.reads);
  if (rule !== null) return refused({ ok: false, ...rule });
  const linked = await readLinked(fields);
  if (linked !== null) return refused(linked);
  if (id !== null) {
    const asked = await askUndone(door, company, { entity, id });
    if (!asked.ok) return generalError("write:receipt-failed", "", {});
    if (asked.undone) return generalError("write:already-undone", "", {});
  }

  // Step 6.
  if (fetched !== null && fetched.SyncToken !== given) return generalError("write:stale", "before-send", {});

  // Step 7.
  // Copies, so a step that writes on what it is given can't change what its body is checked against.
  const step = await def.build({ op, fields: structuredClone(fields), fetched: structuredClone(fetched), prefs: read.prefs, readById });
  if (!step.ok) return refused(step);
  const broken = checkBuilt(def, op, step);
  if (broken !== null) return refused(broken);
  // What is sent is JSON: everything after reads the step's answer as JSON gives it back.
  const present = asJson(step.fields);
  let changes: Changes = present;
  let body = present;
  if (fetched !== null) {
    const built = (deps.form ?? updateBody)({ fetched, changes: present, form: def.updateForm });
    if (!built.ok) return generalError("write:noop", "", {});
    changes = built.changes;
    body = built.body;
    // Step 8.
    if (!selfCheck({ body: built.body, fetched, changes, form: def.updateForm }).same) return generalError("write:diff", "", {});
  }

  // Step 9. The switches again: this call's own settle may have turned them off.
  if (!(await generalOn(sw, cfg))) return generalError("write:disabled", "", {});
  const intent = intentFor(op, entity, id, given ?? null, fetched, changes, reason);
  const longest = `quickbooks-write:${company}:g:${pathOf(entity)}:${id ?? "new"}:${given ?? "0"}:${"9".repeat(16)}`;
  if (!intentFits(company, intent, longest)) return generalError("write:size", "receipt", {});
  const asked = await askIntent(door, company, intent);
  if (!asked.ok) {
    if (asked.key !== undefined) return generalError("write:receipt-failed", "appended", { receipt: asked.key });
    // `write:busy` is an undo's alone, so here it is an answer off its row.
    return generalError(asked.reason === "write:busy" ? "write:receipt-failed" : asked.reason, "", {});
  }
  return sendGeneral({ runtime: deps.runtime, tools: deps.tools, company, entity: def, op, fetched, changes, body, key: asked.key, clearing: false });
}

/** One `qbo_write` call, its params checked already (step 2, the SDK's). */
export async function runGeneral(company: string, params: QboWriteParams, deps: PathDeps): Promise<CallToolResult> {
  const { runtime, tools, entities } = deps;
  const { cfg } = runtime;
  const { sw, kit } = tools;
  // Step 1: no call is open, and nothing is asked of anything.
  if (!(await readSweep(cfg.sweepStamp, kit.wall))) return generalError("write:sweep", "", {});
  if (!(await generalOn(sw, cfg))) return generalError("write:disabled", "", {});
  const def = entities.get(params.record.entity);
  if (def === undefined) return generalError("write:entity", "entity", {});
  const door: ReceiptDoor = { cfg, kit };
  return deps.inGeneral(() =>
    runInCall(company, async () => {
      const failure = await runtime.companies.prepareCall(company);
      if (failure !== null) return forkReason(failure);
      // Step 3.
      const settled = await settlePending({ company, door, wall: kit.wall, entities, turnOffBoth: () => turnOffBoth(sw, kit, cfg) });
      if (!settled.ok) return refused(settled);
      let result: CallToolResult;
      try {
        result = await steps({ company, params, def, door }, deps);
      } catch (e) {
        result = e instanceof GuardRefusedError && e.rule === "query-limit" ? generalError("write:query-limit", "", {}) : refused(FORK_ERROR);
      }
      // A switch file the settle couldn't delete is told whatever the call answers.
      return settled.tail === undefined ? result : withTail(result, settled.tail);
    }),
  );
}
