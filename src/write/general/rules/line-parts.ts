// Sanctuary Computer (quickbooks-mcp-442): the parts of a stored line a write giving `Line` would lose, and the size bound.
import type { RuleAnswer } from "../../rules.js";
import { listOf, own, refuse, unread } from "./record.js";
import type { GeneralWrite, Reads } from "./types.js";

const LINE_OWN = ["Id", "LineNum", "DetailType"];
const MAX_LINES = 100;

/** Contract §24 `write:line-parts`: a write giving `Line` replaces the stored lines, so a stored part outside the strict line is refused. */
export function judgeLineParts(write: GeneralWrite, reads: Reads): RuleAnswer {
  if (write.fetched === null || !("Line" in write.fields)) return null;
  const lines = listOf(write.fetched.Line);
  if (lines.length === 0) return null;
  const keys = reads.lineKeys;
  if (keys === undefined) return unread("write:line-parts", "lineKeys");
  for (const line of lines) {
    for (const [key, value] of Object.entries(line)) {
      if (!keys.line.includes(key) && !LINE_OWN.includes(key)) return refuse("write:line-parts", { case: "line", field: key });
      const known = own(keys.detail, key);
      if (known === undefined) continue;
      for (const detail of listOf(value)) {
        for (const [part, held] of Object.entries(detail)) {
          if (known.includes(part) || (part === "BillableStatus" && held === "NotBillable")) continue;
          return refuse("write:line-parts", { case: "detail", field: `${key}.${part}` });
        }
      }
    }
  }
  return null;
}

/** Contract §24 `write:size`: more than a hundred lines, after the write or stored. */
export function judgeSize(write: GeneralWrite): RuleAnswer {
  if (Array.isArray(write.after.Line) && write.after.Line.length > MAX_LINES) return refuse("write:size", { case: "after" });
  if (write.fetched !== null && Array.isArray(write.fetched.Line) && write.fetched.Line.length > MAX_LINES) return refuse("write:size", { case: "fetched" });
  return null;
}
