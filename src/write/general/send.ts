// Sanctuary Computer (quickbooks-mcp-433): the general write's one send and the reading of its answer, contract 1.4 §24 General order step 10,
// §23 and §26 (docs/contracts/quickbooks.md in Stacksbot). Whatever comes of the send, it is never made again: one outcome is recorded, and
// the call answers with the attempt's receipt.
// Changed by Sanctuary Computer (quickbooks-mcp-435): a Fault in a 5xx answer to a create is no answer, so the create stays pending.
// Changed by Sanctuary Computer (quickbooks-mcp-444): an undo's send says its own op and the receipt it undoes, and may clear a field.
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { WriteRuntime } from "../../helpers/register-tool.js";
import { GuardRefusedError } from "../../http-guard.js";
import { postGeneral, type UpdateAnswer } from "../client.js";
import type { ChangeTools } from "../change.js";
import { cutDiff } from "../diff-names.js";
import { askOutcome, type GeneralOutcome } from "../general-receipt.js";
import { sha256Hex } from "../guard-rules.js";
import { checkGeneral } from "../pre-send.js";
import { withTail } from "../results.js";
import { isId, isRecord, prop } from "../rules.js";
import { compareStored } from "./compare/compare.js";
import type { Changes } from "./compare/record.js";
import { pathOf, type GeneralEntityDef, type Rec } from "./family.js";
import { canonicalId, isSyncToken } from "./reads.js";
import { turnOffBoth } from "./settle.js";
import { generalChange, generalError, type GeneralChange } from "./texts.js";

/** One per attempt. QuickBooks may know a repeat by it; nothing here relies on that. */
export const requestidOf = (key: string): string => sha256Hex(key).slice(0, 40);

/**
 * A write whose intent was taken as `key`. `changes` are a create's fields, or what an update changes of `fetched`; `body` is what is sent.
 * `op` is the wire's: `as` is what the answer calls it, an undo's own, and `undoOf` the receipt it undoes. `clearing` when the body is the
 * whole record of an entity whose updates are sparse.
 */
export type SendContext = {
  runtime: WriteRuntime;
  tools: ChangeTools;
  company: string;
  entity: GeneralEntityDef;
  op: "create" | "update";
  as: GeneralChange["op"];
  undoOf: string | null;
  fetched: Rec | null;
  changes: Changes;
  body: Rec;
  key: string;
  clearing: boolean;
};

const FAULT_CODE = /^[A-Za-z0-9_-]{1,64}$/;
const CLOSED: readonly string[] = ["6200", "6210"];

/** What came of the send: the outcome to record, and what the call answers beside it: a stored record's id, or an error's reason and case. */
type Said = { outcome: GeneralOutcome; tid?: string } & ({ id: string } | { reason: string; kase: string; code?: string });
const outcome = (result: GeneralOutcome["result"], over: Partial<GeneralOutcome> = {}): GeneralOutcome => ({
  result,
  id_after: null,
  sync_token_after: null,
  settled_by: null,
  diff: null,
  error: null,
  note: null,
  ...over,
});
const UNKNOWN: Said = Object.freeze({ outcome: Object.freeze(outcome("unknown")), reason: "write:unknown", kase: "" });

/** Step 10's table, the first row that holds. `answer` is undefined when none came. */
function read({ entity: def, op, fetched, changes, body }: SendContext, answer: UpdateAnswer | undefined): Said {
  if (answer === undefined) return UNKNOWN;
  const { status, data, intuit_tid: tid } = answer;
  if (isRecord(data) && Object.keys(data).includes("Fault")) {
    // QuickBooks' own failure doesn't say a create wasn't stored, and no record is known to look at: it stays pending (435, d-20261215-101828870).
    if (op === "create" && status >= 500) return { ...UNKNOWN, tid };
    const errors = prop(data.Fault, "Error");
    const code = Array.isArray(errors) ? prop(errors[0], "code") : undefined;
    if (typeof code !== "string" || !FAULT_CODE.test(code)) return { ...UNKNOWN, tid };
    if (code === "5010") return { outcome: outcome("stale"), reason: "write:stale", kase: "after-send", tid };
    const failed = { outcome: outcome("failed", { error: { code, intuit_tid: tid ?? null } }), code, tid };
    return CLOSED.includes(code) ? { ...failed, reason: "write:closed", kase: "after-send" } : { ...failed, reason: "write:failed", kase: "" };
  }
  const record = prop(data, def.entity);
  if (status < 200 || status > 299 || !isRecord(record) || !isId(record.Id)) return { ...UNKNOWN, tid };
  const id = canonicalId(record.Id);
  if (fetched !== null && id !== canonicalId(fetched.Id as string)) return { outcome: outcome("unknown", { note: "id-mismatch" }), reason: "write:unknown", kase: "id-mismatch", tid };
  const { SyncToken: token } = record;
  if (!isSyncToken(token)) return { ...UNKNOWN, tid };
  const compared = compareStored(fetched === null ? { op: "create", body } : { op: "update", fetched, changes }, record, def.compare);
  const after = { id_after: op === "create" ? id : null, sync_token_after: token };
  return { id, outcome: compared.same ? outcome("sent", after) : outcome("sent-diff", { ...after, diff: cutDiff(compared.fields) }) };
}

/** Step 10, in the call that asked for the intent. */
export async function sendGeneral(ctx: SendContext): Promise<CallToolResult> {
  const { runtime, tools, company, entity: def, op, as, undoOf, changes, body, key, clearing } = ctx;
  const { cfg } = runtime;
  const { registry, sw, kit } = tools;
  // Nothing left the process, so nothing is recorded: an update's intent settles as failed, a create's stays pending.
  const unsent = (): CallToolResult => generalError("fork-error", "", { receipt: key });

  const made = checkGeneral({ company, entity: pathOf(def.entity), op, requestid: requestidOf(key), clearing, body }, { mono: kit.mono });
  if (!made.ok) return unsent();
  try {
    registry.register(made.checked);
  } catch {
    return unsent();
  }
  let answer: UpdateAnswer | undefined;
  try {
    answer = await postGeneral(made.checked);
  } catch (e) {
    // The error holds the token and the body: only its kind is looked at.
    if (e instanceof GuardRefusedError) return unsent();
  }

  let said: Said;
  let switches: { off: boolean; tail: string | undefined } = { off: false, tail: undefined };
  try {
    said = read(ctx, answer);
    if (said.outcome.result === "sent-diff" || said.outcome.note !== null) switches = await turnOffBoth(sw, kit, cfg);
  } catch {
    said = UNKNOWN;
  }
  const told = await askOutcome({ cfg, kit }, company, key, said.outcome);
  const recorded = told.ok ? (told.notion ? "notion" : "ledger") : "none";
  const result =
    "id" in said
      ? generalChange(
          {
            result: said.outcome.result as "sent" | "sent-diff",
            receipt: key,
            company,
            entity: def.entity,
            op: as,
            id: said.id,
            sync_token: said.outcome.sync_token_after as string,
            fields: Object.keys(changes).sort(),
            undo_of: undoOf,
            settled_by: null,
            diff: said.outcome.diff,
            note: null,
            writes_off: switches.off,
          },
          { recorded },
        )
      : generalError(
          said.reason,
          // The switch file is still there, and only this server's latch holds (quickbooks-mcp-391).
          said.kase === "id-mismatch" && switches.tail !== undefined ? "id-mismatch-stuck" : said.kase,
          { receipt: key, code: said.code, intuit_tid: said.tid, note: said.outcome.note === null ? undefined : "id-mismatch", recorded: recorded === "notion" ? undefined : recorded },
          { code: said.code },
        );
  return switches.tail === undefined ? result : withTail(result, switches.tail);
}
