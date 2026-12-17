// Sanctuary Computer (quickbooks-mcp-434): the list family's undo of a create, contract 1.4 §27 General undo kinds (docs/contracts/
// quickbooks.md in Stacksbot): the record made inactive, once it is still as its create left it. It decides; path.ts runs the rules
// (made by Stacksbot or confirmed, its balance, the Stacks holds, a masked identifier), sends and receipts. Pure.
import type { CreateUndo } from "../../undo/index.js";

export const undoCreate: CreateUndo = async ({ attempt, stored }) => {
  if (stored.Active === false) return { ok: false, reason: "write:noop" };
  // The whole record is the create's, so any edit since moves its SyncToken.
  const made = attempt.sync_token_after;
  if (typeof made !== "string" || stored.SyncToken !== made) return { ok: false, reason: "write:changed-since" };
  return { ok: true, fields: { Active: false } };
};
