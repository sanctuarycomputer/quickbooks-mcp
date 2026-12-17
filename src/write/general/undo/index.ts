// Sanctuary Computer (quickbooks-mcp-433): the undo tools of general writes, contract 1.4 §22 and §27 (docs/contracts/quickbooks.md in
// Stacksbot).
// Changed by Sanctuary Computer (quickbooks-mcp-443): `qbo_undo_write`. An update's undo is restore.ts's. A create's is its family's own,
// which the family's index file exports as `UNDO_CREATE: CreateUndo` (434, 436): no family registers here at run time, so nothing here
// holds state. Until one does, its creates answer `write:no-reversal`.
import { z } from "zod";
import type { WriteTool } from "../../../allowlist.js";
import type { WriteToolDefinition } from "../../../helpers/register-tool.js";
import { categorizeParams } from "../../categorize.js";
import type { CompareRow } from "../compare/compare.js";
import type { UndoServer } from "../family.js";
import type { UndoPlan } from "../path.js";
import { planRestore } from "./restore.js";

/** What undoes a create of a family's records: a list family is given `inactivate` attempts only, the money family `reverse` ones only. */
export type CreateUndo = UndoPlan;

/** Each tool's name, written out, so start refuses one that arrives or leaves unnoticed. */
export const TOOL_NAMES: readonly string[] = Object.freeze(["qbo_undo_write"]);

const RECEIPT =
  /^quickbooks-write:(sanctuary-computer|garden3d|index-space|usb-club):g:(vendor|customer|account|class|item|purchase|bill|billpayment|journalentry|transfer|deposit|vendorcredit):([0-9]{1,20}|new):[0-9]{1,20}:[1-9][0-9]{0,5}(:intent)?$/;
export const undoWriteParams = z.strictObject({
  receipt: z.string().regex(RECEIPT),
  reason: categorizeParams.shape.reason,
  confirm_id: z
    .string()
    .regex(/^[0-9]{1,20}$/)
    .optional(),
});

const unregistered: CreateUndo = async () => ({ ok: false, reason: "write:no-reversal" });

export function undoTools({ run, entities, creates }: UndoServer): readonly WriteTool[] {
  const { list = unregistered, money = unregistered } = creates;
  const plan: UndoPlan = async (given) => {
    // The path asks for a plan only for an entity its families hold.
    if (given.op === "restore") return planRestore(given, entities.get(given.attempt.intent.entity)?.compare as CompareRow);
    return given.op === "inactivate" ? list(given) : money(given);
  };
  const tool: WriteToolDefinition<typeof undoWriteParams> = {
    name: "qbo_undo_write",
    description:
      "Undo one general write by its receipt: a reversing entry for a money record, inactive for a list record, the before-values for a field edit. QuickBooks renames an inactive list record with the suffix ' (deleted)'.",
    schema: undoWriteParams,
    handler: ({ company, params }, runtime) => run(company, { ...params, receipt: params.receipt.replace(/:intent$/, "") }, plan, runtime),
  };
  return [tool];
}
