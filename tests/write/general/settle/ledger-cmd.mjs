// Sanctuary Computer (quickbooks-mcp-444): a test's QBO_WRITE_RECEIPT_CMD that keeps a ledger (spec A1.7), for two settlers at once. Run as
// `node ledger-cmd.mjs <script.json>`, the script `{ ledger, log, hold, holdKey }`: one JSON request on stdin, one answer on stdout. The
// ledger is a JSON Lines file read and written under an mkdir lock, as home's command holds its own. It answers `pending`, `lookup`,
// `created`, `undone` and `outcome` by home's rules, ported from Stacksbot's scripts/quickbooks/lib/general-receipts.mjs and
// scripts/quickbooks/write-receipt.mjs at 5b4596c2a, each named below; it checks no request's shape, which the receipt door's own tests
// do. With `hold`, the second `created` run, told by counting `created` requests in `log` under the lock, waits (up to 10 s, the lock let
// go) until `holdKey`'s latest result is no longer null or `unknown`, so which settler asks second is certain. Each answer is logged
// after its request, as `{ answered, answer }`. With `hold`, an `outcome` run also waits until two `pending` requests are logged, so both
// settlers list the attempt before either records it. Touches only its two files; no network.
import { appendFileSync, mkdirSync, readFileSync, rmdirSync } from "node:fs";

const script = JSON.parse(readFileSync(process.argv[2], "utf8"));
const LOCK = `${script.ledger}.lock`;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function locked(fn) {
  for (const until = Date.now() + 10_000; ; ) {
    try {
      mkdirSync(LOCK);
      break;
    } catch (e) {
      if (e.code !== "EEXIST" || Date.now() > until) throw e;
      await sleep(5);
    }
  }
  try {
    return fn();
  } finally {
    rmdirSync(LOCK);
  }
}
const linesOf = (path) =>
  readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line));

// write-receipt.mjs's index: the general intents, by key, and each key's latest outcome, the one with the greatest m.
function viewOf(ledger) {
  const intents = ledger.filter((l) => l.kind === "intent" && l.family === "general");
  const latest = new Map();
  for (const l of ledger.filter((o) => o.kind === "outcome" && o.family === "general")) {
    const held = latest.get(l.key);
    if (held === undefined || l.m > held.m) latest.set(l.key, l);
  }
  return { intents, byKey: new Map(intents.map((i) => [i.key, i])), latest: (key) => latest.get(key) ?? null };
}

// general-receipts.mjs: MAKES, LANDED, resultOf, undoStands, recordOf, sameRecord, createUndone, generalAnswerOf, generalCreated,
// generalUndone, as they are there.
const MAKES = ["create", "reverse"];
const LANDED = ["sent", "sent-diff"];
const resultOf = (view, i) => view.latest(i.key)?.result ?? null;
const undoStands = (view, i) => i.undo_of !== null && [null, "unknown", "unsettled", ...LANDED].includes(resultOf(view, i));
const recordOf = (view, i) => ({ company: i.company, entity: i.entity, id: MAKES.includes(i.op) ? (view.latest(i.key)?.id_after ?? null) : i.id });
const sameRecord = (a, b) => a.id !== null && a.company === b.company && a.entity === b.entity && a.id === b.id;
function createUndone(view, record) {
  return view.intents.some((u) => {
    const original = view.byKey.get(u.undo_of);
    return original !== undefined && MAKES.includes(original.op) && undoStands(view, u) && sameRecord(recordOf(view, original), record);
  });
}
function generalAnswerOf(view, intent) {
  const o = view.latest(intent.key);
  return { intent, result: o?.result ?? null, id_after: o?.id_after ?? null, sync_token_after: o?.sync_token_after ?? null, settled_by: o?.settled_by ?? null };
}
function generalCreated(view, req) {
  const made = view.intents
    .filter((i) => MAKES.includes(i.op) && LANDED.includes(resultOf(view, i)) && sameRecord(recordOf(view, i), req))
    .map((i) => view.latest(i.key).settled_by);
  return { created: made.length > 0, settled_by: made.length === 0 || made.includes(null) ? null : "read" };
}
function generalUndone(view, req) {
  if (!Object.hasOwn(req, "key")) return createUndone(view, req);
  return view.intents.some((u) => u.company === req.company && u.undo_of === req.key && undoStands(view, u));
}

/** The answer to `req` from the ledger as it is now; an outcome is appended, `m` one past the key's latest (write-receipt.mjs). */
function answer(req) {
  const view = viewOf(linesOf(script.ledger));
  const { cmd, company } = req;
  if (cmd === "pending") {
    // write-receipt.mjs's pending: the company's intents with no outcome, or an unknown one, oldest first.
    const open = view.intents.filter((l) => l.company === company && [undefined, "unknown"].includes(view.latest(l.key)?.result));
    return { ok: true, intents: open.map((intent) => generalAnswerOf(view, intent)) };
  }
  if (cmd === "lookup") {
    const intent = view.byKey.get(req.key);
    return intent === undefined || intent.company !== company ? { ok: false, reason: "not-found", cause: "not-found" } : { ok: true, ...generalAnswerOf(view, intent) };
  }
  if (cmd === "created") return { ok: true, ...generalCreated(view, req) };
  if (cmd === "undone") return { ok: true, undone: generalUndone(view, req) };
  if (cmd === "outcome") {
    const { cmd: _cmd, company: _company, family, key, ...result } = req;
    const m = 1 + (view.latest(key)?.m ?? 0);
    appendFileSync(script.ledger, `${JSON.stringify({ v: "1.4", kind: "outcome", family, key, m, at: new Date().toISOString(), ...result })}\n`);
    return { ok: true, notion: true };
  }
  return { ok: false, reason: "bad-request", cause: "bad-request" };
}

async function main() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const req = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  const settled = () => !["unknown", undefined].includes(viewOf(linesOf(script.ledger)).latest(script.holdKey)?.result);
  const place = await locked(() => {
    const before = linesOf(script.log).filter((r) => r.cmd === "created").length;
    appendFileSync(script.log, `${JSON.stringify(req)}\n`);
    return before;
  });
  const listed = () => linesOf(script.log).filter((r) => r.cmd === "pending").length >= 2;
  if (script.hold && req.cmd === "outcome") {
    for (const until = Date.now() + 10_000; !(await locked(listed)) && Date.now() < until; ) await sleep(10);
  }
  if (script.hold && req.cmd === "created" && place === 1) {
    for (const until = Date.now() + 10_000; !(await locked(settled)) && Date.now() < until; ) await sleep(10);
  }
  const given = await locked(() => {
    const out = answer(req);
    appendFileSync(script.log, `${JSON.stringify({ answered: req.cmd, answer: out })}\n`);
    return out;
  });
  process.stdout.write(JSON.stringify(given));
}

await main();
