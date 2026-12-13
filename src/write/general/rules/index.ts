// Sanctuary Computer (quickbooks-mcp-442): the rules a general write passes before its body is built, contract 1.4 §24's General rules
// and Stacks holds (docs/contracts/quickbooks.md in Stacksbot). General order's step 5 runs them in this order.
import { judgeAccountType, judgeClosed, judgeEntity, judgeField, judgeInactive, judgeItemAccounts, judgeMasked } from "./general.js";
import { holdAccount, holdCustomer, holdItem, holdVendor } from "./holds-list.js";
import { holdBill, holdCredits, holdDeposit, holdMoney } from "./holds-money.js";
import { judgeLineParts, judgeSize } from "./line-parts.js";
import type { RuleAnswer } from "../../rules.js";
import type { GeneralWrite, Judge, Reads } from "./types.js";

export const GENERAL_RULES: readonly { name: string; judge: Judge }[] = [
  { name: "judgeEntity", judge: judgeEntity },
  { name: "judgeField", judge: judgeField },
  { name: "judgeClosed", judge: judgeClosed },
  { name: "judgeInactive", judge: judgeInactive },
  { name: "judgeAccountType", judge: judgeAccountType },
  { name: "judgeItemAccounts", judge: judgeItemAccounts },
  { name: "judgeMasked", judge: judgeMasked },
  { name: "judgeLineParts", judge: judgeLineParts },
  { name: "judgeSize", judge: judgeSize },
  { name: "holdMoney", judge: holdMoney },
  { name: "holdBill", judge: holdBill },
  { name: "holdCredits", judge: holdCredits },
  { name: "holdVendor", judge: holdVendor },
  { name: "holdAccount", judge: holdAccount },
  { name: "holdCustomer", judge: holdCustomer },
  { name: "holdItem", judge: holdItem },
  { name: "holdDeposit", judge: holdDeposit },
];

export { judgeAccountType, judgeClosed, judgeEntity, judgeField, judgeInactive, judgeItemAccounts, judgeMasked, judgeLineParts, judgeSize };
export { holdAccount, holdBill, holdCredits, holdCustomer, holdDeposit, holdItem, holdMoney, holdVendor };
export type { GeneralWrite, Judge, LineKeys, Reads, Rec } from "./types.js";


/** The first refusal in General order, or null when every rule lets the write through. */
export function firstRefusal(write: GeneralWrite, reads: Reads): RuleAnswer {
  for (const { judge } of GENERAL_RULES) {
    const answer = judge(write, reads);
    if (answer !== null) return answer;
  }
  return null;
}

/**
 * The reads the judges still need, each with the ids to ask for (none for a read that isn't by id). It stops at the first real refusal:
 * nothing after it matters. Read what is listed, hold every id asked for (`byId`), and ask again until nothing is.
 */
export function missingReads(write: GeneralWrite, reads: Reads): { read: keyof Reads; ids: string[] }[] {
  const asked = new Map<keyof Reads, string[]>();
  for (const { judge } of GENERAL_RULES) {
    const answer = judge(write, reads);
    if (answer === null) continue;
    if (answer.detail.case !== "unread") break;
    const read = answer.detail.read as keyof Reads;
    const ids = answer.detail.ids === undefined ? [] : answer.detail.ids.split(",");
    asked.set(read, [...new Set([...(asked.get(read) ?? []), ...ids])]);
  }
  return [...asked].map(([read, ids]) => ({ read, ids }));
}

export { afterWrite, byId } from "./record.js";
