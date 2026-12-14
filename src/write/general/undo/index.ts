// Sanctuary Computer (quickbooks-mcp-433): the undo tools of general writes, contract 1.4 §22 and §27 (docs/contracts/quickbooks.md in
// Stacksbot). Empty until `qbo_undo_write` is built (443, 444, 436).
import type { WriteTool } from "../../../allowlist.js";
import type { ChangeTools } from "../../change.js";

/** Each tool's name, written out, so start refuses one that arrives or leaves unnoticed. */
export const TOOL_NAMES: readonly string[] = [];
export function undoTools(_tools: ChangeTools): readonly WriteTool[] {
  return [];
}
