// Sanctuary Computer (quickbooks-mcp-442): the rules a general write passes before its body is built, contract 1.4 §24's General rules
// and Stacks holds (docs/contracts/quickbooks.md in Stacksbot). General order's step 5 runs them in this order.
import { judgeAccountType, judgeClosed, judgeEntity, judgeField, judgeInactive, judgeItemAccounts, judgeMasked } from "./general.js";
import { holdAccount, holdCustomer, holdItem, holdVendor } from "./holds-list.js";
import { holdBill, holdCredits, holdDeposit, holdMoney } from "./holds-money.js";
import { judgeLineParts, judgeSize } from "./line-parts.js";
import type { Judge } from "./types.js";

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
