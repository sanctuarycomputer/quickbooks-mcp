// Sanctuary Computer (quickbooks-mcp-298): `qbo_write_check`, contract 1.2 §19 (docs/contracts/quickbooks.md in Stacksbot): every pre-send
// rule, sent nowhere. In one call: unless `settle` is false, `pending` read strictly and its first 5 attempts settled by §17, each settled
// outcome an entry (D1, D2, D13); the call prepared when it first needs QuickBooks (spec D3); the preferences (`write:closed` when the close
// date isn't a date); the subject, the newest Purchase of the 20 newest that passes `type`, `closed` and *subject line*, else the newest
// such Bill also passing `stacks-bill` (D4); 293's preSend in `dry` mode on it; the guard's dry decision on its body (D5); `ping`; the sweep
// stamp; the switch file. Each failure is kept by its precedence row and the lowest row answers; a row-1 failure ends the run (D8). It never
// posts, registers a capability, or asks the receipt command for an intent. Any throw answers `fork-error` with the entries (D7).
// Changed by Sanctuary Computer (quickbooks-mcp-443): contract 1.4 §29's two general parts, under the general guard rules. The newest
// Vendor's whole record, unchanged, is built, checked and decided by the guard's dry decision, right after categorize's dry run. Then, unless
// `settle` is false and just before `ping`, the general `pending`'s attempts (at most 5) are settled by reads, none named in the answer; one
// tried and still unknown a day after its intent, which a `lookup` says, is `write:unknown`.
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { clearFailure, currentCall, runInCall, type CallStore, type Failure } from "../clients/call-context.js";
import { QBO_HOST, type GuardContext } from "../clients/guard-decide.js";
import type { WriteRuntime, WriteToolDefinition } from "../helpers/register-tool.js";
import { GuardRefusedError } from "../http-guard.js";
import { pendingOk, pingOk, type IntentLine } from "./answers.js";
import { rereadTxn } from "./change.js";
import { fetchPreferences, fetchQuery, MINOR_VERSION, queryPage, updateUrl, type Answer, type QueryEntity, type UpdateEntity } from "./client.js";
import type { Transaction } from "./compare.js";
import { askLookup, askPending } from "./general-receipt.js";
import { updateBody } from "./general/compare/form.js";
import { selfCheck } from "./general/compare/self-check.js";
import type { GeneralEntityDef } from "./general/family.js";
import { decideGeneralDry } from "./general/guard.js";
import { requestidOf } from "./general/send.js";
import { isOld, settleOne, turnOffBoth, type SettleContext } from "./general/settle.js";
import { isSound } from "./general/settle/depth.js";
import type { WriteKit } from "./kit.js";
import { preSend, type Refusal } from "./pre-send.js";
import { runReceipt } from "./receipt-cmd.js";
import { applySettled, settle } from "./settle.js";
import { checkError, checkSuccess, checkText, forkReason, writeError, type SettledEntry } from "./results.js";
import { isRecord, prop, ruleClosed, ruleStacksBill, ruleSubjectLine, ruleType } from "./rules.js";
import { sweepRow } from "./sweep.js";
import type { Switch } from "./switch.js";

export const writeCheckParams = z.strictObject({ settle: z.boolean().default(true) });

/** What the write check uses of its server: the switch and the kit, and the guard's context as write mode's rules last kept it (D5). */
export type CheckTools = {
  readonly sw: Switch;
  readonly kit: WriteKit;
  readonly guard: () => GuardContext | undefined;
  readonly inGeneral: <T>(fn: () => Promise<T>) => Promise<T>;
  readonly entities: ReadonlyMap<string, GeneralEntityDef>;
  /** A test's seam. */
  readonly generalDry?: typeof decideGeneralDry;
};

const FORK_ERROR: Failure = Object.freeze({ reason: "fork-error" });
const JSON_HEADERS = Object.freeze({ "Content-Type": "application/json", Accept: "application/json" });

/** The current call: the handler runs every step inside runInCall, so there is one. */
const thisCall = (): CallStore => currentCall() as CallStore;

/** A row-1 failure: it ends the run with its answer (D8). */
class RowOne extends Error {
  constructor(readonly result: CallToolResult) {
    super("row 1");
  }
}

/** A `write:` refusal with §4's text for its case (`""` for a reason with one). */
const refusal = (reason: string, kase = ""): CallToolResult => writeError(reason, {}, checkText(reason, kase));

/** Each `write:` reason preSend gives in `dry` mode, by its precedence row (§19 rows 5-9; row 6's four in the table's order). */
const PRE_SEND_ROWS: Readonly<Record<string, number>> = Object.freeze({
  "write:not-found": 5,
  "write:type": 6,
  "write:stacks-bill": 6,
  "write:closed": 6,
  "write:line": 6,
  "write:account": 7,
  "write:class": 8,
  "write:diff": 9,
});
/** The rules whose case picks one of §4's texts; every other `write:` reason has one. */
const CASED: readonly string[] = ["write:closed", "write:line"];

/**
 * One read's body, as preSend reads one (D4): a request that fails or answers outside 2xx is the call's recorded 1.0 failure, a 2xx that
 * isn't a JSON object without a Fault is fork-error. Each is row 1. 286's transport records a failure for every request that throws or
 * answers outside 2xx (qbo-transport.ts onError); were one ever missing, forkReason would throw and D7 answer the same fork-error.
 */
async function readBody(get: () => Promise<Answer>): Promise<Record<string, unknown>> {
  const failed = (): never => {
    throw new RowOne(forkReason(thisCall().failure as Failure));
  };
  let answer: Answer;
  try {
    answer = await get();
  } catch {
    return failed();
  }
  if (answer.status < 200 || answer.status > 299) return failed();
  if (!isRecord(answer.data) || Object.keys(answer.data).includes("Fault")) throw new RowOne(forkReason(FORK_ERROR));
  return answer.data;
}

/** A query's rows: `QueryResponse` an object whose entity key is absent (no rows) or a list of objects; anything else is fork-error. */
async function queryRows(entity: QueryEntity | "Vendor", get: () => Promise<Answer>): Promise<Record<string, unknown>[]> {
  const response = (await readBody(get)).QueryResponse;
  if (!isRecord(response)) throw new RowOne(forkReason(FORK_ERROR));
  const rows = response[entity];
  if (rows === undefined) return [];
  if (!Array.isArray(rows) || !rows.every(isRecord)) throw new RowOne(forkReason(FORK_ERROR));
  return rows;
}

/** Step 3: the first row, in the answer's order, of the Purchases and then the Bills, that passes the subject's rules; null for none. */
async function chooseSubject(prefs: Record<string, unknown>): Promise<{ entity: UpdateEntity; id: string } | null> {
  for (const [key, entity] of [["Purchase", "purchase"], ["Bill", "bill"]] as const) {
    for (const row of await queryRows(key, () => fetchQuery(key))) {
      const txn = row as Transaction;
      if (ruleType(entity, { [key]: row }) !== null || ruleStacksBill(entity, txn) !== null) continue;
      if (ruleClosed(txn, prefs) !== null || ruleSubjectLine(txn) !== null) continue;
      // An `Id` that isn't one preSend refuses as fork-error, row 1.
      return { entity, id: row.Id as string };
    }
  }
  return null;
}

/**
 * preSend's refusal by its row: a `write:` reason of rows 5-9 with §4's text (a case §4 lacks throws, D7), else a 1.0 reason (row 1), which
 * 286's renderer answers as fork-error if it isn't one.
 */
function preSendFailure(pre: Refusal): { row: number; result: CallToolResult } {
  const { ok: _ok, detail, ...failure } = pre;
  const row = PRE_SEND_ROWS[failure.reason];
  if (row === undefined) return { row: 1, result: forkReason(failure) };
  return { row, result: refusal(failure.reason, CASED.includes(failure.reason) ? Object(detail).case : "") };
}

/** §19 step 1: at most this many of `pending`'s attempts are settled in one run; the rest wait for the next (D1). */
const SETTLE_MAX = 5;

/** D13's mark: a settled `sent` or `sent-diff` supersedes every later attempt of the run on the same transaction and SyncToken. */
const spot = (intent: IntentLine): string => `${intent.type}:${intent.id}:${intent.sync_token}`;

type Fail = (row: number, result: CallToolResult) => void;

/**
 * Step 1 (D1-D3, D13): `pending` read strictly (not ok is row 2, case `pending`, nothing settled); each of the first 5 settled by §17 with
 * `rereadTxn` behind the call's one prepare; a settled outcome is an entry (D2) acted on by `applySettled` (not recorded is row 2, case
 * `settle`, the run going on); a `stays` is row 11; a `wait` nothing.
 */
async function settleStep(tools: CheckTools, company: string, runtime: WriteRuntime, prepare: () => Promise<Failure | null>, entries: SettledEntry[], fail: Fail): Promise<void> {
  const { cfg } = runtime;
  const { kit, sw } = tools;
  const listed = pendingOk(await runReceipt(cfg, { cmd: "pending", company }, { spawn: kit.spawn }), company);
  if (listed === null) return fail(2, refusal("write:receipt-failed", "pending"));
  const superseded = new Set<string>();
  for (const one of listed.slice(0, SETTLE_MAX)) {
    // §17 Settling row 2, as if the command had said so: `failed`, no refetch (D13).
    const attempt = superseded.has(spot(one.intent)) ? { ...one, superseded_ahead: 0 } : one;
    const { type, id } = attempt.intent;
    const settled = await settle(attempt, {
      reread: async () => ((await prepare()) === null ? rereadTxn(type, id) : { kind: "failed" }),
      wall: kit.wall,
    });
    if (settled === "wait") continue;
    if (settled === "stays") {
      fail(11, refusal("write:unknown"));
      continue;
    }
    // D13 acts on settle's answer, whether or not its outcome line is recorded (spec-3 S3-2).
    if (settled.result === "sent" || settled.result === "sent-diff") superseded.add(spot(attempt.intent));
    const notes = [...(attempt.outcome?.note === "id-mismatch" ? ["id-mismatch"] : []), ...(settled.note === null ? [] : [settled.note])];
    entries.push({ receipt: attempt.key, outcome: settled.result, notes });
    if ((await applySettled(attempt, settled, { cfg, kit, sw })) === "none") fail(2, refusal("write:receipt-failed", "settle"));
  }
}

async function check(tools: CheckTools, company: string, settleOn: boolean, runtime: WriteRuntime): Promise<CallToolResult> {
  const { cfg } = runtime;
  const { kit, sw } = tools;
  // The run's settled entries, carried by every answer (§19).
  const entries: SettledEntry[] = [];
  // Each failure with its row, in run order; the lowest row answers, and of one row the first in run order (a stable sort; §4: it names
  // `write:receipt-failed`'s case).
  const failed: Array<{ row: number; result: CallToolResult }> = [];
  const fail: Fail = (row, result) => void failed.push({ row, result });
  // The call is prepared once, when it first needs QuickBooks: before the first settle's refetch, else before preferences (D3).
  let prepared: Promise<Failure | null> | undefined;
  const prepare = (): Promise<Failure | null> => (prepared ??= runtime.companies.prepareCall(company));
  let subject: { entity: UpdateEntity; id: string } | null = null;
  try {
    // Step 1.
    if (settleOn) await settleStep(tools, company, runtime, prepare, entries, fail);
    try {
      const failure = await prepare();
      if (failure !== null) throw new RowOne(forkReason(failure));
      // Step 2.
      const prefs = prop((await readBody(fetchPreferences)).Preferences, "AccountingInfoPrefs");
      if (!isRecord(prefs)) throw new RowOne(forkReason(FORK_ERROR));
      // A close date present and not a date: ruleClosed's `unreadable`, which no date of a transaction can change (any other answer for
      // this made-up date, `before-send` on a close date of 9999-12-31, is the rows' business).
      if (ruleClosed({ TxnDate: "9999-12-31" } as Transaction, prefs)?.detail.case === "unreadable") fail(4, refusal("write:closed", "unreadable"));
      else {
        // Steps 3 and 4.
        subject = await chooseSubject(prefs);
        if (subject !== null) await dryRun(tools, company, subject, fail);
      }
      await tools.inGeneral(() => generalDryRun(tools, company, fail));
    } catch (e) {
      if (!(e instanceof RowOne)) throw e;
      return checkError(e.result, entries);
    }
    if (settleOn) await tools.inGeneral(() => generalSettle(tools, company, runtime, fail));
    // Step 5.
    if (!pingOk(await runReceipt(cfg, { cmd: "ping" }, { spawn: kit.spawn }))) fail(2, refusal("write:receipt-failed", "ping"));
    const row = await sweepRow(cfg.sweepStamp, kit.wall);
    if (row !== "pass") fail(3, refusal("write:sweep", row));
    if (!(await sw.isOn(cfg.writeSwitch))) fail(12, refusal("write:disabled"));
    const [first] = failed.sort((a, b) => a.row - b.row);
    if (first !== undefined) return checkError(first.result, entries);
    return checkSuccess(subject === null ? "no-expense" : null, entries);
  } catch {
    return checkError(forkReason(FORK_ERROR), entries);
  }
}

/** Step 4: preSend in `dry` mode on the subject, then the guard's dry decision on its body (row 10). A row-1 failure throws. */
async function dryRun(tools: CheckTools, company: string, subject: { entity: UpdateEntity; id: string }, fail: (row: number, result: CallToolResult) => void): Promise<void> {
  const { kit } = tools;
  const pre = await preSend({ company, entity: subject.entity, id: subject.id, mode: "dry" }, { buildBody: kit.buildBody, mono: kit.mono });
  if (!pre.ok) {
    const { row, result } = preSendFailure(pre);
    if (row === 1) throw new RowOne(result);
    return fail(row, result);
  }
  const context = tools.guard();
  if (context === undefined) return fail(10, refusal("fork-error", "dry"));
  // The call was prepared before preSend could pass: its realm is known.
  const request = { method: "POST", url: updateUrl(thisCall().realm as string, subject.entity), headers: { ...JSON_HEADERS }, data: pre.checked.bodyText };
  const decision = kit.dry(request, context, { company: () => thisCall().company });
  if (decision.answer !== "allowed-with-capability") fail(10, refusal("fork-error", "dry"));
}

const NEWEST_VENDOR = "select * from Vendor orderby MetaData.CreateTime desc maxresults 1";
/** §23 has no text for the write check: these are its fixtures' own, and the guard's beside them. */
const GENERAL_TEXTS = Object.freeze({
  diff: "The general dry run's built body differs from the fetched Vendor.",
  dry: "The guard's dry decision refused the general dry run's built body.",
  receipt: "The receipt command answered not ok while settling general writes.",
  unknown: "A general write's result is still unknown 24 hours on.",
});

/** §29's dry run: the newest Vendor's whole record with nothing changed, as a general update would send it, decided and sent nowhere. */
async function generalDryRun({ guard, generalDry = decideGeneralDry }: CheckTools, company: string, fail: Fail): Promise<void> {
  const [fetched] = await queryRows("Vendor", () => queryPage(NEWEST_VENDOR));
  if (fetched === undefined) return;
  const form = "full-record";
  const built = updateBody({ fetched, changes: {}, form, unchanged: "full-record" });
  if (!built.ok || !selfCheck({ body: built.body, fetched, changes: built.changes, form }).same) return fail(9, writeError("write:diff", {}, GENERAL_TEXTS.diff));
  const requestid = requestidOf(`quickbooks-write:${company}:g:vendor:${fetched.Id}:${fetched.SyncToken}:1`);
  const url = `https://${QBO_HOST}/v3/company/${thisCall().realm}/vendor?operation=update&minorversion=${MINOR_VERSION}&requestid=${requestid}`;
  // The Vendor was just read under the guard, so its context is kept.
  const decision = generalDry({ method: "POST", url, headers: { ...JSON_HEADERS }, data: JSON.stringify(built.body) }, guard() as GuardContext, { company: () => company });
  if (decision.answer !== "allowed-with-capability") fail(9, writeError("write:diff", {}, GENERAL_TEXTS.dry));
}

const DAY_MS = 24 * 60 * 60_000;
const MADE_OPS: readonly string[] = Object.freeze(["create", "reverse"]);

/**
 * §29's settling. It comes after every query of the dry runs: the guard allows categorize's one query an entity, whoever asked the first.
 */
async function generalSettle({ sw, kit, entities }: CheckTools, company: string, { cfg }: WriteRuntime, fail: Fail): Promise<void> {
  const door = { cfg, kit };
  const ctx: SettleContext = { company, door, wall: kit.wall, entities, turnOffBoth: () => turnOffBoth(sw, kit, cfg) };
  const notOk = (): void => fail(2, writeError("write:receipt-failed", {}, GENERAL_TEXTS.receipt));
  const pending = await askPending(door, company);
  if (!pending.ok || !pending.intents.every(isSound)) return notOk();
  let limited = false;
  for (const attempt of pending.intents) {
    const { op, key, at } = attempt.intent;
    const made = MADE_OPS.includes(op);
    if ((made && limited) || !isOld(attempt, kit.wall)) continue;
    try {
      await settleOne(attempt, ctx);
    } catch (e) {
      if (!(made && e instanceof GuardRefusedError && e.rule === "query-limit")) throw e;
      clearFailure();
      limited = true;
      continue;
    }
    if (kit.wall() - Date.parse(at) < DAY_MS) continue;
    const now = await askLookup(door, company, key);
    if (!now.ok) notOk();
    else if (now.result === null || now.result === "unknown") fail(11, writeError("write:unknown", {}, GENERAL_TEXTS.unknown));
  }
}

/** `qbo_write_check`, on its server's switch, kit and kept guard context. */
export function writeCheckTool(tools: CheckTools): WriteToolDefinition<typeof writeCheckParams> {
  return {
    name: "qbo_write_check",
    description: "Run the write path's checks for a company without changing anything (the daily check's dry run).",
    schema: writeCheckParams,
    // The call is opened at once and prepared when it first needs QuickBooks (D3).
    handler: ({ company, params }, runtime) => runInCall(company, () => check(tools, company, params.settle, runtime)),
  };
}
