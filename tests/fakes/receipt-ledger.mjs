// Sanctuary Computer (quickbooks-mcp-298): a ledger-backed fake QBO_WRITE_RECEIPT_CMD for the write check's settle tests (spec D9, A1.13).
// Run as `node receipt-ledger.mjs <script.json>`. It reads the ledger at QBO_WRITE_LEDGER (missing: empty) as the real command does,
// and answers from it: `pending` by the real reading rules, `outcome` by appending its line at the next `m` (and the notion line, answering
// `{ ok: true, notion: true }`), `ping` `{ ok: true }`. A request off the real shape check, an outcome for a key with no intent, and an
// outcome line invalid at its `m` answer `bad-request`, and a malformed ledger `{ ok: false, reason: "failed", cause: "ledger" }`, as the
// real command's do (its CAUSES table). `intent` and `lookup`, which the write check never sends, answer `failed` with cause `ledger`.
// The script: `{ log, now, answers?: { <cmd>: [step…] }, hold?: { outcome: N, marker } }`. A step `{ "answer": … }` answers that run of its
// cmd with the value given (any command may be made not ok); `null` or a missing step runs the rule. `hold` marks the Nth `outcome`: it
// appends that line, writes `{ "pid" }` to `marker` (by a temporary name, then renamed), and never answers, exiting alone after 15 s.
// Every request is logged to `log` as `{ request, refused }`. No network; it touches the ledger, the log and the marker only.
import { appendFileSync, readFileSync, renameSync, writeFileSync } from "node:fs";

const script = JSON.parse(readFileSync(process.argv[2], "utf8"));
const LEDGER = process.env.QBO_WRITE_LEDGER;
const PENDING_MAX = 5;

// ---- The real command's line check and reading rules, ported line for line from Stacksbot's scripts/quickbooks/write-receipt.mjs at
// 031224f7 (:32-210 the shape check, :216-302 the reading rules; the cap's capRefuses, nextN, ET and etDate, and refusedLine, are the intent
// command's and are left out).
const ATTEMPT =
  /^quickbooks-write:(sanctuary-computer|garden3d|index-space|usb-club):(purchase|bill):[0-9]{1,20}:[0-9]{1,20}:[1-9][0-9]{0,5}$/;
const DIGEST_HEX = /^[0-9a-f]{64}$/;
const RESULTS = ["sent", "sent-diff", "stale", "failed", "unknown", "unsettled", "refused"];
const NOTES = ["id-mismatch", "edited-since", "deleted"];

// ---------------------------------------------------------------------------------------------------------------
// writes.jsonl lines (§20's three tables): the keys and types of each kind, then each Value rule.
// ---------------------------------------------------------------------------------------------------------------

const isObj = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const TYPES = {
  string: (x) => typeof x === "string",
  integer: Number.isInteger,
  array: Array.isArray,
  object: isObj,
};
const typeHolds = (type, x) => type.split(" or ").some((t) => (t === "null" ? x === null : TYPES[t](x)));
const LINE_KEYS = {
  intent: {
    v: "string",
    kind: "string",
    key: "string",
    n: "integer",
    at: "string",
    company: "string",
    type: "string",
    id: "string",
    sync_token: "string",
    lines: "array",
    digests: "object",
    reason: "string",
    undo_of: "string or null",
  },
  outcome: {
    v: "string",
    kind: "string",
    key: "string",
    m: "integer",
    at: "string",
    result: "string",
    sync_token_after: "string or null",
    diff: "array or null",
    error: "object or null",
    note: "string or null",
  },
  notion: { v: "string", kind: "string", key: "string", m: "integer", at: "string" },
};
const isIsoAt = (at) =>
  typeof at === "string" && !Number.isNaN(Date.parse(at)) && new Date(Date.parse(at)).toISOString() === at;
const SIDE_KEYS = [
  ["account_id", "string"],
  ["account_name", "string"],
  ["class_id", "string or null"],
  ["class_name", "string or null"],
];
// An id is §13's `^[0-9]{1,20}$` (final-1 FS7: nothing else may reach an Audit row's line list).
const ID = /^[0-9]{1,20}$/;
// An outcome's text that reaches its Audit row (final-2 FY7): QuickBooks' Fault code and intuit_tid by §17's patterns,
// and a diff entry a Compare field name (a digest key or `Line:<id>`), never free text.
const FAULT_CODE = /^[A-Za-z0-9_-]{1,64}$/;
const INTUIT_TID = /^[A-Za-z0-9-]{1,64}$/;
const DIFF_NAME = /^[A-Za-z0-9_:.-]{1,64}$/;
const sideValid = (x) =>
  isObj(x) &&
  Object.keys(x).length === SIDE_KEYS.length &&
  SIDE_KEYS.every(([k, t]) => typeHolds(t, x[k])) &&
  ID.test(x.account_id) &&
  (x.class_id === null || ID.test(x.class_id));
const lineChangeValid = (x) =>
  isObj(x) &&
  Object.keys(x).length === 3 &&
  typeof x.line_id === "string" &&
  ID.test(x.line_id) &&
  sideValid(x.before) &&
  sideValid(x.after);
const digestsValid = (d, lines) => {
  const keys = Object.keys(d);
  return (
    !keys.some((k) => ["SyncToken", "MetaData", "sparse", "Line:"].includes(k)) &&
    Object.hasOwn(d, "Line") &&
    lines.every((x) => Object.hasOwn(d, `Line:${x.line_id}`)) &&
    keys.join("\n") === [...keys].sort().join("\n") &&
    Object.values(d).every((h) => typeof h === "string" && DIGEST_HEX.test(h))
  );
};

/** Whether `l` is a valid writes.jsonl line (§20's tables). */
function lineValid(l) {
  if (!isObj(l) || !Object.hasOwn(LINE_KEYS, l.kind)) return false;
  const keys = LINE_KEYS[l.kind];
  if (Object.keys(l).length !== Object.keys(keys).length) return false;
  if (!Object.entries(keys).every(([k, t]) => Object.hasOwn(l, k) && typeHolds(t, l[k]))) return false;
  if (l.v !== "1.1" || !ATTEMPT.test(l.key) || !isIsoAt(l.at)) return false;
  if (l.kind === "intent") {
    const parts = l.key.split(":");
    if ([l.company, l.type, l.id, l.sync_token, String(l.n)].some((v, i) => v !== parts[i + 1])) return false;
    if (!l.lines.every(lineChangeValid) || !digestsValid(l.digests, l.lines)) return false;
    return l.undo_of === null || ATTEMPT.test(l.undo_of);
  }
  if (l.kind === "notion") return l.m >= 0;
  if (l.m < 1 || !RESULTS.includes(l.result)) return false;
  if (l.sync_token_after !== null && !ID.test(l.sync_token_after)) return false;
  if (l.result === "sent-diff") {
    if (l.diff === null || l.diff.length === 0) return false;
  } else if (l.diff !== null) return false;
  if (
    l.diff !== null &&
    (l.diff.some((x) => typeof x !== "string" || !DIFF_NAME.test(x)) ||
      l.diff.join("\n") !== [...l.diff].sort().join("\n"))
  )
    return false;
  if (l.error !== null) {
    if (l.result !== "failed") return false;
    const ek = Object.keys(l.error).sort().join();
    if (
      ek !== "code,intuit_tid" ||
      typeof l.error.code !== "string" ||
      !FAULT_CODE.test(l.error.code) ||
      (typeof l.error.intuit_tid === "string" && !INTUIT_TID.test(l.error.intuit_tid)) ||
      !typeHolds("string or null", l.error.intuit_tid)
    )
      return false;
  }
  if (l.note !== null && !NOTES.includes(l.note)) return false;
  return l.note !== "id-mismatch" || l.m === 1;
}

const keyOf = (r, n) => `quickbooks-write:${r.company}:${r.type}:${r.id}:${r.sync_token}:${n}`;
const intentLine = (r, n, at) => ({
  v: "1.1",
  kind: "intent",
  key: keyOf(r, n),
  n,
  at,
  company: r.company,
  type: r.type,
  id: r.id,
  sync_token: r.sync_token,
  lines: r.lines,
  digests: r.digests,
  reason: r.reason,
  undo_of: r.undo_of,
});
const outcomeLine = (r, m, at) => ({
  v: "1.1",
  kind: "outcome",
  key: r.key,
  m,
  at,
  result: r.result,
  sync_token_after: r.sync_token_after,
  diff: r.diff,
  error: r.error,
  note: r.note,
});
const notionLine = (key, m, at) => ({ v: "1.1", kind: "notion", key, m, at });

// The Receipt commands' request fields, typed by the writes.jsonl table each comes from.
const REQUEST_FIELDS = {
  intent: ["company", "type", "id", "sync_token", "lines", "digests", "reason", "undo_of"],
  outcome: ["key", "result", "sync_token_after", "diff", "error", "note"],
  lookup: ["key"],
  pending: ["company"],
  ping: [],
};
const SHAPE_PROBE_AT = "2026-01-01T00:00:00.000Z";
/** Whether a request is one of the Receipt commands' shapes; an intent's or outcome's line must be valid (at m 1). */
function requestShapeOk(req) {
  // `cmd` must be the string itself: an array or object would be coerced to a key (task-1 T1-1).
  if (!isObj(req) || typeof req.cmd !== "string" || !Object.hasOwn(REQUEST_FIELDS, req.cmd)) return false;
  const table = req.cmd === "outcome" ? LINE_KEYS.outcome : LINE_KEYS.intent;
  if (!REQUEST_FIELDS[req.cmd].every((k) => Object.hasOwn(req, k) && typeHolds(table[k], req[k]))) return false;
  if (req.cmd === "intent") return lineValid(intentLine(req, 1, SHAPE_PROBE_AT));
  if (req.cmd === "outcome") return lineValid(outcomeLine(req, 1, SHAPE_PROBE_AT));
  return true;
}

// The ledger is read whole under the lock and never cut (append-only), so each run indexes it once: its intents, its
// intents by transaction, the latest outcome of each key and the outcomes that have their notion line (final-1b FT2,
// final-2b FZ1: no per-line scan of the whole file in any command, the backfill included).
const txnOf = (l) => `${l.company}\n${l.type}\n${l.id}`;
const INDEX = new WeakMap();
function indexOf(ledger) {
  let ix = INDEX.get(ledger);
  if (ix !== undefined) return ix;
  ix = { intents: [], byTxn: new Map(), latest: new Map(), noted: new Set() };
  for (const l of ledger) {
    if (l.kind === "intent") {
      ix.intents.push(l);
      const t = txnOf(l);
      if (!ix.byTxn.has(t)) ix.byTxn.set(t, []);
      ix.byTxn.get(t).push(l);
    } else if (l.kind === "outcome") {
      const a = ix.latest.get(l.key);
      if (a === undefined || l.m > a.m) ix.latest.set(l.key, l);
    } else ix.noted.add(`${l.key}\n${l.m}`);
  }
  INDEX.set(ledger, ix);
  return ix;
}
const intentsOf = (ledger) => indexOf(ledger).intents;
const txnIntents = (ledger, l) => indexOf(ledger).byTxn.get(txnOf(l)) ?? [];
const latestOutcome = (ledger, key) => indexOf(ledger).latest.get(key) ?? null;
const tokenCmp = (a, b) => (BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0);



/** §20's superseded rule: { superseded_by, superseded_ahead } for one attempt. */
function superseded(ledger, mine) {
  const peers = txnIntents(ledger, mine).filter((l) => l.key !== mine.key);
  const same = peers
    .filter(
      (l) => l.sync_token === mine.sync_token && ["sent", "sent-diff"].includes(latestOutcome(ledger, l.key)?.result),
    )
    .sort((a, b) => a.n - b.n)[0];
  if (same !== undefined) return { superseded_by: same.key, superseded_ahead: 0 };
  const names = new Set(mine.lines.map((x) => x.line_id));
  const nearest = peers
    .filter((l) => tokenCmp(l.sync_token, mine.sync_token) > 0 && l.lines.some((x) => names.has(x.line_id)))
    .sort((a, b) => tokenCmp(a.sync_token, b.sync_token) || a.n - b.n)[0];
  if (nearest === undefined) return { superseded_by: null, superseded_ahead: null };
  // Built on our after values: for every line both name, its before is our after (ids only: an account may be renamed
  // between). The first of our entries for a line id is the one compared, as a lookup by id finds it.
  const afterOf = new Map();
  for (const x of mine.lines) if (!afterOf.has(x.line_id)) afterOf.set(x.line_id, x.after);
  const builtOn = nearest.lines.every((x) => {
    const after = afterOf.get(x.line_id);
    return after === undefined || (x.before.account_id === after.account_id && x.before.class_id === after.class_id);
  });
  if (builtOn) return { superseded_by: null, superseded_ahead: null };
  return { superseded_by: nearest.key, superseded_ahead: Number(BigInt(nearest.sync_token) - BigInt(mine.sync_token)) };
}

const lookupOf = (ledger, intent) => ({
  intent,
  outcome: latestOutcome(ledger, intent.key),
  ...superseded(ledger, intent),
});

function pendingOf(ledger, company) {
  return intentsOf(ledger)
    .filter((l) => l.company === company && [undefined, "unknown"].includes(latestOutcome(ledger, l.key)?.result))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.n - b.n)
    .slice(0, PENDING_MAX)
    .map((l) => ({ key: l.key, ...lookupOf(ledger, l) }));
}

// ---- End of the port.

const STDIN_MAX_BYTES = 1 << 20;
const log = (request, refused) => appendFileSync(script.log, JSON.stringify({ request, refused }) + "\n");
const answer = (value) => process.stdout.write(JSON.stringify(value) + "\n");
const failed = (cause) => ({ ok: false, reason: "failed", cause });

/** The ledger's lines, or null when it is malformed (the real readLedger: every line ends in LF, each valid, no intent key twice). */
function readLedger() {
  let text;
  try {
    text = readFileSync(LEDGER, "utf8");
  } catch (err) {
    if (err?.code === "ENOENT") return [];
    return null;
  }
  if (text === "") return [];
  if (!text.endsWith("\n")) return null;
  const lines = [];
  const keys = new Set();
  for (const p of text.slice(0, -1).split("\n")) {
    let l;
    try {
      l = JSON.parse(p);
    } catch {
      return null;
    }
    if (!lineValid(l)) return null;
    if (l.kind === "intent") {
      if (keys.has(l.key)) return null;
      keys.add(l.key);
    }
    lines.push(l);
  }
  return lines;
}

/** How many runs of `cmd` the log holds that weren't refused, this run's own line included. */
function runsOf(cmd) {
  let seen = 0;
  for (const line of readFileSync(script.log, "utf8").split("\n")) {
    if (line === "") continue;
    const entry = JSON.parse(line);
    if (!entry.refused && entry.request?.cmd === cmd) seen++;
  }
  return seen;
}

async function main() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    chunks.push(chunk);
  }
  let request;
  try {
    request = size > STDIN_MAX_BYTES ? undefined : JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    request = undefined;
  }
  const ok = requestShapeOk(request);
  log(request === undefined ? null : request, !ok);
  if (!ok) return answer({ ok: false, reason: "bad-request", cause: "bad-request" });
  const run = runsOf(request.cmd);
  const step = (script.answers?.[request.cmd] ?? [])[run - 1];
  if (step !== undefined && step !== null) return answer(step.answer);
  const ledger = readLedger();
  if (ledger === null) return answer(failed("ledger"));
  if (request.cmd === "ping") return answer({ ok: true });
  if (request.cmd === "pending") return answer({ ok: true, intents: pendingOf(ledger, request.company) });
  if (request.cmd !== "outcome") return answer(failed("ledger"));
  const badRequest = { ok: false, reason: "bad-request", cause: "bad-request" };
  if (!intentsOf(ledger).some((l) => l.key === request.key)) return answer(badRequest);
  const m = 1 + ledger.filter((l) => l.kind === "outcome" && l.key === request.key).reduce((a, l) => Math.max(a, l.m), 0);
  const line = outcomeLine(request, m, script.now);
  if (!lineValid(line)) return answer(badRequest);
  appendFileSync(LEDGER, `${JSON.stringify(line)}\n`);
  if (script.hold?.outcome === run) {
    writeFileSync(`${script.hold.marker}.tmp`, JSON.stringify({ pid: process.pid }));
    renameSync(`${script.hold.marker}.tmp`, script.hold.marker);
    setTimeout(() => process.exit(0), 15_000);
    return;
  }
  appendFileSync(LEDGER, `${JSON.stringify(notionLine(line.key, line.m, script.now))}\n`);
  return answer({ ok: true, notion: true });
}

await main();
