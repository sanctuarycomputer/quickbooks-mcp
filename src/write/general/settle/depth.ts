// Sanctuary Computer (quickbooks-mcp-444): how deep a receipt line's values nest (445 final FC2). The receipt command refuses a value past
// 100 levels, so a line deeper than that isn't one it wrote: a malformed ledger, which a settle never acts on. Walked with a stack, so a
// value of any depth is judged without overflowing. Pure.
import type { GeneralAttempt } from "../../general-receipt.js";

/** The command's DEPTH_MAX (`scripts/quickbooks/lib/general-receipts.mjs` in Stacksbot). */
const DEPTH_MAX = 100;

/** Whether objects and arrays nest more than 100 deep in `value`, `value` itself being the first level, as the command's `shallow` counts. */
export function tooDeep(value: unknown): boolean {
  const stack: [unknown, number][] = [[value, 1]];
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    const [held, depth] = next;
    if (held === null || typeof held !== "object") continue;
    if (depth > DEPTH_MAX) return true;
    for (const inner of Object.values(held)) stack.push([inner, depth + 1]);
  }
  return false;
}

/** Whether a listed attempt's line is one the command could have written: neither side nested too deep. */
export const isSound = ({ intent }: GeneralAttempt): boolean => !tooDeep(intent.before) && !tooDeep(intent.after);
