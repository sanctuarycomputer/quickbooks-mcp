// Sanctuary Computer (quickbooks-mcp-433): the checked general write's path, contract 1.4 §24 General order (docs/contracts/quickbooks.md in
// Stacksbot): its steps in order, the first that refuses answering, and the send send.ts's. Nothing is sent before the receipt command has taken the intent.
// Changed by Sanctuary Computer (quickbooks-mcp-444): what a build step answers goes through one JSON round trip (asJson), and checkBuilt
// walks it for a symbol to any depth, an undo's clears held to the names it cleared (444 spec "How a clear travels", "The JSON round trip").
// runUndo enters an undo: its own checks, then the steps a write goes through (carry), without the switches, the cap or a caller's token.
// Changed by Sanctuary Computer (quickbooks-mcp-528): runUndo says writes were switched off only when a turnOff of its settles deleted a
// file, and ends with a sentence at most once (444 finals FA5, FB1, FB2).
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { runInCall } from "../../clients/call-context.js";
import type { WriteConfig } from "../../clients/config.js";
import type { WriteRuntime } from "../../helpers/register-tool.js";
import { GuardRefusedError } from "../../http-guard.js";
import { canonicalJson } from "../canonical.js";
import type { ChangeTools } from "../change.js";
import { askIntent, askLookup, askOutcome, askUndone, type GeneralAttempt, type GeneralEntity as EntityName, type GeneralIntent, type ReceiptDoor } from "../general-receipt.js";
import { sha256Hex } from "../guard-rules.js";
import type { Refusal } from "../pre-send.js";
import { forkReason, SWITCH_TAIL, withTail, withTailOnce } from "../results.js";
import { isId, isRecord } from "../rules.js";
import { readSweep } from "../sweep.js";
import type { Switch } from "../switch.js";
import { updateBody } from "./compare/form.js";
import { CLEAR, type Changes } from "./compare/record.js";
import { selfCheck } from "./compare/self-check.js";
import { declaredFields, pathOf, type BuildAnswer, type ById, type GeneralEntityDef, type Prefs } from "./family.js";
import { canonicalId, gatherReads, readById, readLinked, readPrefs } from "./reads.js";
import { afterWrite, firstRefusal, type Rec } from "./rules/index.js";
import { isMoney, own } from "./rules/record.js";
import { sendGeneral } from "./send.js";
import { isSound } from "./settle/depth.js";
import { isOld, settleOne, settlePending, turnOffBoth, type SettleContext, type Switches } from "./settle.js";
import { generalError, type GeneralChange } from "./texts.js";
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
export function checkBuilt(def: GeneralEntityDef, op: "create" | "update", { fields: raw, query }: Extract<BuildAnswer, { ok: true }>, cleared: readonly string[]): Refusal | null {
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
export function intentFor(
  op: GeneralIntent["op"],
  entity: EntityName,
  id: string | null,
  syncToken: string | null,
  fetched: Rec | null,
  changes: Changes,
  reason: string,
  undoOf: string | null = null,
): GeneralIntent {
  // The default sort is by code unit.
  const fields = Object.keys(changes).sort();
  const before = Object.fromEntries(fields.flatMap((field) => (own(fetched ?? {}, field) === undefined ? [] : [[field, fetched?.[field]]])));
  // A cleared field has no value after, and hashes as null.
  const after = Object.fromEntries(fields.flatMap((field) => (changes[field] === CLEAR ? [] : [[field, changes[field]]])));
  const digests = Object.fromEntries(fields.map((field) => [field, sha256Hex(canonicalJson(own(after, field) ?? null))]));
  return { entity, op, id, sync_token: syncToken, fields, before, after, digests, reason, undo_of: undoOf };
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

/**
 * One write to take through the shared steps: `as` is its own op, an undo's included, `id`, `given` (the SyncToken) and `fetched` null when
 * it makes a record. `undo` holds the receipt it undoes, whether its `confirm_id` matched, and a reversal's second read of its original.
 */
type Act = {
  company: string;
  door: ReceiptDoor;
  def: GeneralEntityDef;
  as: GeneralChange["op"];
  id: string | null;
  given: string | null;
  fields: Rec;
  fetched: Rec | null;
  read: { prefs: Prefs; accountingInfoPrefs: Rec };
  reason: string;
  undo: null | { of: string; confirmed: boolean; again: (() => Promise<Refusal | null>) | null };
};

/** Copies, so a step that writes on what it is given can't change what its body is checked against. A clear has no copy: it is itself. */
const copied = (fields: Rec): Rec => Object.fromEntries(Object.entries(fields).map(([name, value]) => [name, value === CLEAR ? CLEAR : structuredClone(value)]));

/** Steps 4, the rules' reads, to 10. A qbo_write clears nothing: its fields are the call's JSON. */
async function carry({ company, door, def, as, id, given, fields, fetched, read, reason, undo }: Act, deps: PathDeps): Promise<CallToolResult> {
  const { cfg } = deps.runtime;
  const { sw, kit } = deps.tools;
  const entity = def.entity as EntityName;
  const op = fetched === null ? "create" : "update";
  const cleared = Object.keys(fields).filter((name) => fields[name] === CLEAR);
  const values = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== CLEAR));

  // Step 4.
  // As updateBody decides it: only a clear of a field the record has needs the whole record.
  const form = fetched !== null && cleared.some((name) => own(fetched, name) !== undefined) ? "full-record" : def.updateForm;
  const write = { entity, op: as, fields: values, form, after: afterWrite(fetched, values, cleared), fetched };
  const base = { accountingInfoPrefs: read.accountingInfoPrefs, ...(undo?.confirmed === true ? { confirmed: true } : {}) };
  const gathered = await gatherReads(write, base, { company, door, wall: kit.wall, entity: def });
  if (!gathered.ok) return refused(gathered);

  // Step 5.
  const rule = firstRefusal(write, gathered.reads);
  if (rule !== null) return refused({ ok: false, ...rule });
  const linked = await readLinked(values);
  if (linked !== null) return refused(linked);
  // An undo asked this of its attempt already, and its SyncToken is the one just read.
  if (undo === null && id !== null) {
    const asked = await askUndone(door, company, { entity, id });
    if (!asked.ok) return generalError("write:receipt-failed", "", {});
    if (asked.undone) return generalError("write:already-undone", "", {});
  }

  // Step 6.
  if (undo === null && fetched !== null && fetched.SyncToken !== given) return generalError("write:stale", "before-send", {});

  // Step 7.
  const step = await def.build({ op, fields: copied(fields), fetched: structuredClone(fetched), prefs: read.prefs, readById });
  if (!step.ok) return refused(step);
  const broken = checkBuilt(def, op, step, cleared);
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

  // Step 9. The switches again: this call's own settle may have turned them off. An undo runs without them.
  if (undo === null && !(await generalOn(sw, cfg))) return generalError("write:disabled", "", {});
  const intent = intentFor(as, entity, id, given, fetched, changes, reason, undo?.of);
  const longest = `quickbooks-write:${company}:g:${pathOf(entity)}:${id ?? "new"}:${given ?? "0"}:${"9".repeat(16)}`;
  if (!intentFits(company, intent, longest)) return generalError("write:size", "receipt", {});
  const asked = await askIntent(door, company, intent);
  if (!asked.ok) {
    if (asked.key !== undefined) return generalError("write:receipt-failed", "appended", { receipt: asked.key });
    // `write:busy` is an undo's alone, and an undo is never counted by the cap: the other's is an answer off its row.
    const offRow = undo === null ? "write:busy" : "write:cap";
    return generalError(asked.reason === offRow ? "write:receipt-failed" : asked.reason, undo === null ? "" : "undo", {});
  }
  const { key } = asked;
  // A reversal has no SyncToken QuickBooks could refuse, so its original is read once more.
  const moved = undo === null || undo.again === null ? null : await undo.again();
  if (moved !== null) {
    // A refused undo doesn't stand, so it can be asked again. Not recorded, it stays pending for a settle.
    await askOutcome(door, company, key, { result: "refused", id_after: null, sync_token_after: null, settled_by: null, diff: null, error: null, note: null });
    return moved.reason === CHANGED.reason ? generalError(moved.reason, "reversal", { receipt: key }) : refused(moved);
  }
  const clearing = def.updateForm === "sparse" && Object.values(changes).includes(CLEAR);
  return sendGeneral({ runtime: deps.runtime, tools: deps.tools, company, entity: def, op, as, undoOf: intent.undo_of, fetched, changes, body, key, clearing });
}

type Call = { company: string; params: QboWriteParams; def: GeneralEntityDef; door: ReceiptDoor };

/** `qbo_write`'s steps 4 to 10, in the call. */
async function steps({ company, params, def, door }: Call, deps: PathDeps): Promise<CallToolResult> {
  const { op, reason, sync_token: given = null } = params;
  const id = op === "update" ? canonicalId(params.id as string) : null;
  const { entity: _named, ...record } = params.record;

  const read = await readPrefs();
  if (!read.ok) return refused(read);
  let fetched: Rec | null = null;
  if (id !== null) {
    const got = await readById(pathOf(def.entity), id);
    if (got.kind === "missing") return generalError("write:not-found", "", {});
    if (got.kind === "failed") return forkReason(got.failure);
    fetched = got.record;
  }
  return carry({ company, door, def, as: op, id, given, fields: canonicalRefs(record), fetched, read, reason, undo: null }, deps);
}

/** Opens the company's call in general mode: `fn` runs once its token is there. */
const opened = (company: string, { runtime, inGeneral }: PathDeps, fn: () => Promise<CallToolResult>): Promise<CallToolResult> =>
  inGeneral(() =>
    runInCall(company, async () => {
      const failure = await runtime.companies.prepareCall(company);
      return failure === null ? fn() : forkReason(failure);
    }),
  );

/** What `run` answers, or what its throw is: the guard's query limit has its own reason, anything else is a bug. */
async function caught(run: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await run();
  } catch (e) {
    return e instanceof GuardRefusedError && e.rule === "query-limit" ? generalError("write:query-limit", "", {}) : refused(FORK_ERROR);
  }
}

/** What a settle in this call is given. */
function settleContext(company: string, { runtime: { cfg }, tools: { sw, kit }, entities }: PathDeps): SettleContext {
  return { company, door: { cfg, kit }, wall: kit.wall, entities, turnOffBoth: () => turnOffBoth(sw, kit, cfg) };
}

/** Step 9's `write:disabled`: its text says the switch is absent already. */
const isDisabled = (result: CallToolResult): boolean =>
  result.isError === true && (result.content as Array<{ type: "text"; text: string }>)[0].text.startsWith("reason: write:disabled\n");

/** One `qbo_write` call, its params checked already (step 2, the SDK's). */
export async function runGeneral(company: string, params: QboWriteParams, deps: PathDeps): Promise<CallToolResult> {
  const { cfg } = deps.runtime;
  const { sw, kit } = deps.tools;
  // Step 1: no call is open, and nothing is asked of anything.
  if (!(await readSweep(cfg.sweepStamp, kit.wall))) return generalError("write:sweep", "", {});
  if (!(await generalOn(sw, cfg))) return generalError("write:disabled", "", {});
  const def = deps.entities.get(params.record.entity);
  if (def === undefined) return generalError("write:entity", "entity", {});
  const base = settleContext(company, deps);
  // What the settle did to the switches, heard as it does it: a settle that throws after has still turned them off.
  let touched: Switches | undefined;
  const ctx: SettleContext = { ...base, turnOffBoth: async () => (touched = await base.turnOffBoth()) };
  return opened(company, deps, async () => {
    // Step 3.
    let settled: Awaited<ReturnType<typeof settlePending>>;
    try {
      settled = await settlePending(ctx);
    } catch (e) {
      // One that touched no switch goes on up, as it always has.
      if (touched === undefined) throw e;
      return withTail(await caught(() => Promise.reject(e)), touched.tail ?? SWITCH_TAIL.deleted);
    }
    if (!settled.ok) return refused(settled);
    const result = await caught(() => steps({ company, params, def, door: ctx.door }, deps));
    if (touched === undefined) return result;
    // A switch file the settle couldn't delete is told whatever the call answers. Both deleted is told on every answer but
    // step 9's, whose own text says the switch is absent (d-20261216-022911339-supervisor).
    if (touched.tail !== undefined) return withTail(result, touched.tail);
    return isDisabled(result) ? result : withTail(result, SWITCH_TAIL.deleted);
  });
}

/** An undo as its tool takes it: the receipt, why, and the record's Id where a person has to confirm it. */
export type UndoParams = { receipt: string; reason: string; confirm_id?: string };
/** What a plan decides from: the attempt, the undo its kind takes, and the record it made or changed as QuickBooks holds it now. */
export type UndoGiven = { attempt: GeneralAttempt; op: "restore" | "inactivate" | "reverse"; stored: Rec; prefs: Prefs; readById: ById };
/** Reads and decides what to send, and never sends: the fields, a cleared one `CLEAR`, and a reversal's entity; or its refusal. */
export type UndoPlan = (given: UndoGiven) => Promise<{ ok: true; fields: Rec; entity?: string } | Refusal>;

const NOT_SENT: Refusal = Object.freeze({ ok: false, reason: "write:not-sent" });
const RECEIPT_FAILED: Refusal = Object.freeze({ ok: false, reason: "write:receipt-failed" });
const CHANGED: Refusal = Object.freeze({ ok: false, reason: "write:changed-since" });

/** The entities that may reverse each (contract 1.4 §27 Reversals). */
const REVERSED_BY: Readonly<Record<string, readonly string[]>> = Object.freeze({
  Purchase: Object.freeze(["Purchase", "JournalEntry"]),
  JournalEntry: Object.freeze(["JournalEntry"]),
  Deposit: Object.freeze(["JournalEntry"]),
  Transfer: Object.freeze(["Transfer"]),
});

/** The attempt as the ledger has it now. */
async function lookUp(door: ReceiptDoor, company: string, receipt: string): Promise<({ ok: true } & GeneralAttempt) | Refusal> {
  const found = await askLookup(door, company, receipt);
  if (!found.ok) return found.cause === "not-found" ? NOT_SENT : RECEIPT_FAILED;
  return isSound(found) ? found : RECEIPT_FAILED;
}
const isOpen = ({ result }: GeneralAttempt): boolean => result === null || result === "unknown";

/**
 * The entity the undo writes, when the plan answered what its kind may: a restore exactly the attempt's fields, an inactivate exactly
 * `Active: false`, a reversal an entity Reversals gives and nothing cleared. Undefined for anything else.
 */
function plannedEntity(op: UndoGiven["op"], { entity, fields: asked }: GeneralAttempt["intent"], { fields, entity: named = entity }: { fields: Rec; entity?: string }): string | undefined {
  if (op === "reverse") return own(REVERSED_BY, entity)?.includes(named) === true && !Object.values(fields).includes(CLEAR) ? named : undefined;
  if (named !== entity) return undefined;
  const names = Object.keys(fields);
  const whole = op === "inactivate" ? names.length === 1 && fields.Active === false : names.length === asked.length && names.every((name) => asked.includes(name));
  return whole ? entity : undefined;
}

/**
 * Steps 2 to 14, in the call. `told` is given what each settle does to the switches as it does it, so a settle that throws after is told
 * too, and whether one of its `turnOff`s answered true: deleted a file, not found one already gone.
 */
async function undoSteps(company: string, { receipt, reason, confirm_id: confirmId }: UndoParams, plan: UndoPlan, deps: PathDeps, told: (switches: Switches, deleted: boolean) => void): Promise<CallToolResult> {
  const base = settleContext(company, deps);
  const { sw, kit } = deps.tools;
  const ctx: SettleContext = {
    ...base,
    turnOffBoth: async () => {
      let deleted = false;
      // The settles' own switch, watched: the undo's send turns the switches off through deps, unwatched (`writes_off` is its own).
      const watched: Switch = {
        isOn: (path) => sw.isOn(path),
        turnOff: async (path) => {
          const gone = await sw.turnOff(path);
          if (gone) deleted = true;
          return gone;
        },
      };
      const switches = await turnOffBoth(watched, kit, deps.runtime.cfg);
      told(switches, deleted);
      return switches;
    },
  };
  const { door, wall, entities } = ctx;

  // Steps 2 and 3.
  let attempt = await lookUp(door, company, receipt);
  if (attempt.ok && isOpen(attempt) && isOld(attempt, wall)) {
    await settleOne(attempt, ctx);
    attempt = await lookUp(door, company, receipt);
  }
  if (!attempt.ok) return refused(attempt);
  if (isOpen(attempt)) return generalError("write:unknown", "undo", {});

  // Steps 4 and 5.
  const { intent, result, id_after: made, settled_by: settledBy } = attempt;
  if (result !== "sent" && result !== "sent-diff") return refused(NOT_SENT);
  if (intent.undo_of !== null) return generalError("write:undo-of-undo", "", {});
  // An update's attempt names its record; a create's landed, so it has the Id it made, and the door holds it to one.
  const id = canonicalId((intent.id ?? made) as string);
  const confirmed = settledBy === "read";
  if (confirmed && (confirmId === undefined || canonicalId(confirmId) !== id)) return generalError("write:confirm-id", "", {});

  // Step 6.
  const settled = await settlePending(ctx);
  if (!settled.ok) return refused(settled);

  // Step 7.
  for (const of of [{ key: receipt }, { entity: intent.entity, id }]) {
    const asked = await askUndone(door, company, of);
    if (!asked.ok) return refused(RECEIPT_FAILED);
    if (asked.undone) return generalError("write:already-undone", "undo", {});
  }
  if (!entities.has(intent.entity)) return refused(FORK_ERROR);

  // Step 8.
  const read = await readPrefs();
  if (!read.ok) return refused(read);
  const path = pathOf(intent.entity);
  const got = await readById(path, id);
  if (got.kind === "missing") return generalError("write:not-found", "", {});
  if (got.kind === "failed") return forkReason(got.failure);
  const stored = got.record;

  // Steps 9 and 10. The op is the attempt's kind's, never the caller's.
  const op: UndoGiven["op"] = intent.op === "update" ? "restore" : isMoney(intent.entity) ? "reverse" : "inactivate";
  // Copies: the plan's answer is checked against the attempt, and its body against the record.
  const planned = await plan({ attempt: structuredClone(attempt), op, stored: structuredClone(stored), prefs: read.prefs, readById });
  if (!planned.ok) return refused(planned);
  // An undefined value is no field: JSON has none, so neither the check nor a rule may see it.
  const fields = Object.fromEntries(Object.entries(planned.fields).filter(([, value]) => value !== undefined));
  const def = entities.get(plannedEntity(op, intent, { ...planned, fields }) ?? "");
  if (def === undefined) return refused(FORK_ERROR);

  // Steps 11 to 14.
  const act = { company, door, def, as: op, fields: canonicalRefs(fields), read, reason };
  if (op !== "reverse") return carry({ ...act, id, given: stored.SyncToken as string, fetched: stored, undo: { of: receipt, confirmed, again: null } }, deps);
  const again = async (): Promise<Refusal | null> => {
    const now = await readById(path, id);
    if (now.kind === "failed") return { ok: false, ...now.failure };
    return now.kind === "found" && now.record.SyncToken === stored.SyncToken ? null : CHANGED;
  };
  return carry({ ...act, id: null, given: null, fetched: null, undo: { of: receipt, confirmed, again } }, deps);
}

/**
 * One undo of a general write, contract 1.4 §27: its start, `plan`'s decision of what to send, and the steps a write goes through. The two
 * switches aren't asked, the cap doesn't count it, and the record and the op are the attempt's, never the caller's.
 */
export async function runUndo(company: string, params: UndoParams, plan: UndoPlan, deps: PathDeps): Promise<CallToolResult> {
  // Step 1.
  if (!(await readSweep(deps.runtime.cfg.sweepStamp, deps.tools.kit.wall))) return generalError("write:sweep", "", {});
  return opened(company, deps, async () => {
    // The last settle that touched the switches says whether a file is stuck, whatever the call answers; "Writes are switched off." only
    // when a turnOff of this call's settles deleted one, as src/write/undo.ts says it. `writes_off` is the send's own deletion only.
    let stuck: string | undefined;
    let deleted = false;
    const told = (switches: Switches, gone: boolean): void => {
      stuck = switches.tail;
      if (gone) deleted = true;
    };
    const result = await caught(() => undoSteps(company, params, plan, deps, told));
    const tail = stuck ?? (deleted ? SWITCH_TAIL.deleted : undefined);
    // The undo's own send may have said the by-hand sentence already: it is said once.
    return tail === undefined ? result : withTailOnce(result, tail);
  });
}
