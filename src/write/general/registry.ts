// Sanctuary Computer (quickbooks-mcp-433): the general tools write mode lists, made from the families' own files, contract 1.4 §22
// (docs/contracts/quickbooks.md in Stacksbot). A family that holds what it doesn't name, or what the contract doesn't, stops the start.
// Changed by Sanctuary Computer (quickbooks-mcp-443): a family file's `UNDO_CREATE` reaches the undo tools.
import { WRITE_TOOLS, type WriteTool } from "../../allowlist.js";
import { checkFamilies, checkNames, type Family, type GeneralEntityDef, type GeneralFamilies, type UndoServer } from "./family.js";
import * as list from "./list/index.js";
import * as money from "./money/index.js";
import { QBO_WRITE, qboWriteTool, type QboWriteRun } from "./tool.js";
import * as undo from "./undo/index.js";

/** A family's index file. `UNDO_CREATE` is there once its creates can be undone (434, 436). */
type FamilyFile = { NAMES: readonly string[]; ENTITIES: readonly GeneralEntityDef[]; UNDO_CREATE?: undo.CreateUndo };
export const familyOf = ({ NAMES: names, ENTITIES: entities, UNDO_CREATE: undoCreate }: FamilyFile): Family => Object.freeze({ names, entities, ...(undoCreate === undefined ? {} : { undoCreate }) });

export const REAL_FAMILIES: GeneralFamilies = Object.freeze({
  list: familyOf(list),
  money: familyOf(money),
  undo: Object.freeze({ names: undo.TOOL_NAMES, tools: undo.undoTools }),
});

/** `names` is write mode's whole list: today's five first, where their order is pinned, then `qbo_write` once there is an entity, then
 * the undo tools. `tools` is the general ones alone. */
export function generalWrite(families: GeneralFamilies, run: QboWriteRun, undoRun: UndoServer["run"]): { names: readonly string[]; tools: readonly WriteTool[] } {
  checkFamilies(families);
  // Named by an entity alone: an undo tool of that name would be listed as the checked write with none registered.
  if (families.undo.names.includes(QBO_WRITE)) throw new Error(`allowlist: ${QBO_WRITE} in the undo family`);
  const entities = [...families.list.entities, ...families.money.entities];
  const creates = { list: families.list.undoCreate, money: families.money.undoCreate };
  const undoTools = families.undo.tools({ run: undoRun, entities: new Map(entities.map((def) => [def.entity, def])), creates });
  checkNames("undo", families.undo.names, undoTools.map(({ name }) => name));
  const write = entities.length === 0 ? [] : [qboWriteTool(entities, run)];
  return { names: [...WRITE_TOOLS, ...write.map(() => QBO_WRITE), ...families.undo.names], tools: [...write, ...undoTools] };
}
