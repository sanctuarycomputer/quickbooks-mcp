// Sanctuary Computer (quickbooks-mcp-433): the general tools write mode lists, made from the families' own files, contract 1.4 §22
// (docs/contracts/quickbooks.md in Stacksbot). A family that holds what it doesn't name, or what the contract doesn't, stops the start.
import { WRITE_TOOLS, type WriteTool } from "../../allowlist.js";
import type { ChangeTools } from "../change.js";
import { checkFamilies, checkNames, type GeneralFamilies } from "./family.js";
import * as list from "./list/index.js";
import * as money from "./money/index.js";
import { QBO_WRITE, qboWriteTool, type QboWriteRun } from "./tool.js";
import * as undo from "./undo/index.js";

export const REAL_FAMILIES: GeneralFamilies = Object.freeze({
  list: Object.freeze({ names: list.NAMES, entities: list.ENTITIES }),
  money: Object.freeze({ names: money.NAMES, entities: money.ENTITIES }),
  undo: Object.freeze({ names: undo.TOOL_NAMES, tools: undo.undoTools }),
});

/** `names` is write mode's whole list: today's five first, where their order is pinned, then `qbo_write` once there is an entity, then
 * the undo tools. `tools` is the general ones alone. */
export function generalWrite(families: GeneralFamilies, tools: ChangeTools, run: QboWriteRun): { names: readonly string[]; tools: readonly WriteTool[] } {
  checkFamilies(families);
  // Named by an entity alone: an undo tool of that name would be listed as the checked write with none registered.
  if (families.undo.names.includes(QBO_WRITE)) throw new Error(`allowlist: ${QBO_WRITE} in the undo family`);
  const undoTools = families.undo.tools(tools);
  checkNames("undo", families.undo.names, undoTools.map(({ name }) => name));
  const entities = [...families.list.entities, ...families.money.entities];
  const write = entities.length === 0 ? [] : [qboWriteTool(entities, run)];
  return { names: [...WRITE_TOOLS, ...write.map(() => QBO_WRITE), ...families.undo.names], tools: [...write, ...undoTools] };
}
