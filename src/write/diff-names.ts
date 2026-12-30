// Sanctuary Computer (quickbooks-mcp-391): a diff's names as the receipt command takes them, for categorize and qbo_write alike;
// 433's, from general/settle.ts. Not in answers.ts, which reads the command's answers: the general path never imports it (433 A8.1).
const DIFF_NAME = /^[A-Za-z0-9_:.-]{1,64}$/;
/** The names, sorted: one the command wouldn't take gives its first segment, or `field`, and `diff:cut` says so. So the command never
 * refuses a `sent-diff` for what QuickBooks names a field (433 D8; quickbooks-mcp-391 for categorize). */
export function cutDiff(names: readonly string[]): string[] {
  const fits = (name: string): boolean => DIFF_NAME.test(name);
  const cut = names.map((name) => (fits(name) ? name : ([name.split(".")[0]].find(fits) ?? "field")));
  return [...new Set([...cut, ...(names.every(fits) ? [] : ["diff:cut"])])].sort();
}
