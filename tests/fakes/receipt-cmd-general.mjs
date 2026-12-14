// Sanctuary Computer (quickbooks-mcp-445): a fake QBO_WRITE_RECEIPT_CMD for the general write tools' tests (contract 1.4 §28), beside
// receipt-cmd.mjs, the categorize one. Run as `node receipt-cmd-general.mjs <script.json>` (tests/write/general/receipt-rig.ts writes the
// script). It reads one JSON object on stdin, appends `{ run, request, refused }` as one line to the script's `log`, and answers
// `bad-request` to anything but one of §28's six requests, whole and in its own key order, or categorize's `ping` and `pending`, which the
// write check asks beside them. Otherwise it answers the script's next step for that request:
//   "pending-ok.json"             that general/receipt-cmd/ vector's `answer`
//   { "answer": … }               that answer
//   { "raw": "…", "exit": 1 }     that text on stdout, then that exit code (0 when left out)
// A script's `meet: N` holds each run, once logged, until N runs are logged (at most 10 s), so a test's runs overlap for certain.
// It differs from home's command (scripts/quickbooks/write-receipt.mjs, lib/general-receipts.mjs) in two ways only, its documented
// differences (spec D7): it knows no entity's field names, so another entity's field passes here where the command answers `bad-request`;
// and it keeps no ledger, so what rests on one (an unknown key, the cap, a second undo) is the script's to say. Like the command it
// refuses an intent whose `before` or `after` nests past DEPTH_MAX, 100 objects and arrays counting the side itself (home's `shallow`;
// 437 added the rule after D7 was written, so D7 doesn't name it: final review 445 FA2, FB4).
// An outcome's text that reaches an Audit row is held to home's command's patterns (scripts/quickbooks/write-receipt.mjs FAULT_CODE,
// INTUIT_TID, DIFF_NAME): an error's code and intuit_tid (or null), and each diff name, a string first (a pattern's .test(5) is true).
// A diff's order compares each name with the next by <=, as home's sorted-join check does, so a repeated name is taken; the string
// check before the pattern, not the order, is what refuses a diff of [5]. A key takes `new` only as `new:0`, as 437's command does.
// With no step left: `ping` is ok, categorize's `pending` is empty, `created` and `undone` are false (§28), and the other four are not ok.
// Touches nothing but the log; no network.
import { randomUUID } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { canonicalJson, sha256Hex } from "../../src/write/canonical.ts";

const script = JSON.parse(readFileSync(process.argv[2], "utf8"));
const VECTORS = new URL("./general/receipt-cmd/", import.meta.url);

// ---- The requests' shapes (§28 General receipt requests, General intent line, General outcome line).
const ENTITIES = ["Vendor", "Customer", "Account", "Class", "Item", "Purchase", "Bill", "BillPayment", "JournalEntry", "Transfer", "Deposit", "VendorCredit"];
const RESULTS = ["sent", "sent-diff", "stale", "failed", "unknown", "unsettled", "refused"];
const KEY = new RegExp(
  `^quickbooks-write:(sanctuary-computer|garden3d|index-space|usb-club):g:(${ENTITIES.join("|").toLowerCase()}):(new:0|[0-9]{1,20}:[0-9]{1,20}):[1-9][0-9]{0,5}$`,
);
const FAULT_CODE = /^[A-Za-z0-9_-]{1,64}$/;
const INTUIT_TID = /^[A-Za-z0-9-]{1,64}$/;
const DIFF_NAME = /^[A-Za-z0-9_:.-]{1,64}$/;
const isObj = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const isText = (x) => typeof x === "string";
const isId = (x) => isText(x) && /^[0-9]{1,20}$/.test(x);
const isKey = (x) => isText(x) && KEY.test(x);
const orNull = (holds) => (x) => x === null || holds(x);
const inOrder = (names) => names.every((name, i) => isText(name) && (i === 0 || names[i - 1] < name));
const FIELDS = {
  key: isKey,
  entity: (x) => ENTITIES.includes(x),
  id: isId,
  sync_token: isId,
  op: (x) => ["create", "update", "inactivate", "reverse", "restore"].includes(x),
  fields: (x) => Array.isArray(x) && x.length <= 100 && inOrder(x),
  before: isObj,
  after: isObj,
  digests: (x) => isObj(x) && inOrder(Object.keys(x)) && Object.values(x).every((hash) => isText(hash) && /^[0-9a-f]{64}$/.test(hash)),
  reason: isText,
  undo_of: orNull(isKey),
  result: (x) => RESULTS.includes(x),
  id_after: orNull(isId),
  sync_token_after: orNull(isId),
  settled_by: (x) => x === null || x === "read",
  diff: orNull(Array.isArray),
  error: orNull(isObj),
  note: orNull((x) => ["id-mismatch", "edited-since", "deleted"].includes(x)),
};
const ROWS = {
  pending: [[]],
  lookup: [["key"]],
  created: [["entity", "id"]],
  intent: [["entity", "op", "id", "sync_token", "fields", "before", "after", "digests", "reason", "undo_of"]],
  undone: [["key"], ["entity", "id"]],
  outcome: [["key", "result", "id_after", "sync_token_after", "settled_by", "diff", "error", "note"]],
};
const companyOf = (key) => key.split(":")[1];
// Home's DEPTH_MAX: QuickBooks nests a few levels, and the command refuses a side nesting past this before it walks it.
const DEPTH_MAX = 100;
/** Whether `value` nests at most DEPTH_MAX objects and arrays, itself the first, counted as home's `shallow` counts: with a stack. */
function shallow(value) {
  const stack = [[value, 1]];
  while (stack.length > 0) {
    const [x, depth] = stack.pop();
    if (x === null || typeof x !== "object") continue;
    if (depth > DEPTH_MAX) return false;
    for (const y of Object.values(x)) stack.push([y, depth + 1]);
  }
  return true;
}
/** An intent's rules past its fields' types (§28 General receipt requests, General intent line). */
function intentHolds({ company, op, fields, before, after, digests, undo_of: undoOf }) {
  if (!shallow(before) || !shallow(after)) return false;
  const makes = ["create", "reverse"].includes(op);
  const undoes = ["inactivate", "reverse", "restore"].includes(op);
  if (undoes ? undoOf === null || companyOf(undoOf) !== company : undoOf !== null) return false;
  if (makes && Object.keys(before).length > 0) return false;
  const changed = [...Object.keys(before), ...Object.keys(after)];
  if (fields.length === 0 || !changed.every((name) => fields.includes(name)) || !fields.every((name) => changed.includes(name))) return false;
  if (Object.keys(digests).join() !== fields.join()) return false;
  return fields.every((name) => digests[name] === sha256Hex(canonicalJson(Object.hasOwn(after, name) ? after[name] : null)));
}
/** An outcome's: an Id made, or a read's settling, only on a create's or reversal's key; a diff only on sent-diff; an error only on failed. */
function outcomeHolds({ company, key, result, id_after: idAfter, settled_by: settledBy, diff, error }) {
  if (companyOf(key) !== company) return false;
  if (!key.includes(":new:") && (idAfter !== null || settledBy !== null)) return false;
  if (key.includes(":new:") && idAfter === null && ["sent", "sent-diff"].includes(result)) return false;
  if (result === "sent-diff" ? diff === null || diff.length === 0 : diff !== null) return false;
  if (diff !== null && !diff.every(isText)) return false;
  if (diff !== null && !diff.every((name) => DIFF_NAME.test(name))) return false;
  if (diff !== null && !diff.every((name, i) => i === 0 || diff[i - 1] <= name)) return false;
  if (error === null) return true;
  if (result !== "failed" || Object.keys(error).sort().join() !== "code,intuit_tid") return false;
  if (!isText(error.code) || !FAULT_CODE.test(error.code)) return false;
  return error.intuit_tid === null || (isText(error.intuit_tid) && INTUIT_TID.test(error.intuit_tid));
}
const COMPANIES = ["sanctuary-computer", "garden3d", "index-space", "usb-club"];
const namesAre = (request, names) => Object.keys(request).join() === names.join();

/** The step list a request draws on, by name, or null when it is none of the requests above: `categorize ping` and `categorize pending`
 * for the two with no family, and `lookup stray` and `undone stray`, which no script has steps for, for a key no attempt of the company's has. */
function nameOf(request) {
  if (!isObj(request)) return null;
  const { cmd, company, family } = request;
  if (namesAre(request, ["cmd"]) && cmd === "ping") return "categorize ping";
  if (!COMPANIES.includes(company)) return null;
  if (namesAre(request, ["cmd", "company"]) && cmd === "pending") return "categorize pending";
  if (family !== "general" || !Object.hasOwn(ROWS, cmd)) return null;
  const row = ROWS[cmd].find((names) => namesAre(request, ["cmd", "company", "family", ...names]));
  if (row === undefined) return null;
  // A create and a reversal have no record yet: no Id and no SyncToken (§28, Nullable).
  const makes = cmd === "intent" && ["create", "reverse"].includes(request.op);
  // A lookup's or undone's key is any text: one that isn't a general key of the company's is an unknown attempt's.
  const asksKey = (cmd === "lookup" || cmd === "undone") && Object.hasOwn(request, "key");
  const holds = (name) => {
    if (asksKey) return isText(request[name]);
    return makes && (name === "id" || name === "sync_token") ? request[name] === null : FIELDS[name](request[name]);
  };
  if (!row.every(holds)) return null;
  if (cmd === "intent" && !intentHolds(request)) return null;
  if (cmd === "outcome" && !outcomeHolds(request)) return null;
  return asksKey && (!isKey(request.key) || companyOf(request.key) !== company) ? `${cmd} stray` : cmd;
}
// ---- End of the shapes.

const UNSCRIPTED = {
  "categorize ping": { ok: true },
  "categorize pending": { ok: true, intents: [] },
  created: { ok: true, created: false, settled_by: null },
  undone: { ok: true, undone: false },
  "lookup stray": { ok: false, reason: "not-found", cause: "not-found" },
  "undone stray": { ok: true, undone: false },
};

/** This run's step: its place among the log's runs of the same name, read up to its own line, so two runs at once never take one step. */
function stepOf(name, run) {
  let place = 0;
  for (const line of readFileSync(script.log, "utf8").split("\n").filter((text) => text !== "")) {
    const entry = JSON.parse(line);
    if (entry.run === run) break;
    if (!entry.refused && nameOf(entry.request) === name) place++;
  }
  return (script.answers[name] ?? [])[place];
}

/** Waits until the log holds `script.meet` runs, or 10 s pass. */
async function meet() {
  const until = Date.now() + 10_000;
  const logged = () => readFileSync(script.log, "utf8").split("\n").filter((text) => text !== "").length;
  while (logged() < (script.meet ?? 0) && Date.now() < until) await new Promise((done) => setTimeout(done, 10));
}

async function main() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  let request = null;
  try {
    request = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    // Not JSON: refused below.
  }
  const name = nameOf(request);
  const run = randomUUID();
  appendFileSync(script.log, JSON.stringify({ run, request, refused: name === null }) + "\n");
  const answer = (value) => process.stdout.write(JSON.stringify(value) + "\n");
  if (name === null) return answer({ ok: false, reason: "bad-request", cause: "bad-request" });
  await meet();
  const step = stepOf(name, run);
  if (step === undefined) return answer(UNSCRIPTED[name] ?? { ok: false, reason: name === "intent" ? "write:receipt-failed" : "failed", cause: "ledger" });
  if (typeof step === "string") return answer(JSON.parse(readFileSync(new URL(step, VECTORS), "utf8")).answer);
  if ("answer" in step) return answer(step.answer);
  process.stdout.write(step.raw);
  process.exitCode = step.exit ?? 0;
}

await main();
