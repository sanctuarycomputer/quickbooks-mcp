// Sanctuary Computer (quickbooks-mcp-433): the checked general write's path, contract 1.4 §24 General order (docs/contracts/quickbooks.md in
// Stacksbot).
import type { WriteConfig } from "../../clients/config.js";
import type { Switch } from "../switch.js";

/** Step 1: general writes are on only when the general switch is named and both switch files are there. */
export async function generalOn(sw: Switch, cfg: WriteConfig): Promise<boolean> {
  return cfg.generalWriteSwitch !== null && (await sw.isOn(cfg.writeSwitch)) && (await sw.isOn(cfg.generalWriteSwitch));
}
