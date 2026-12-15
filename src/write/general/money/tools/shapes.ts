// Sanctuary Computer (quickbooks-mcp-435): the shapes the money entities' schemas are made of, contract 1.4 §22's `entities.json`
// (docs/contracts/quickbooks.md in Stacksbot). Each object is strict, so a key the contract doesn't list is refused with the call; 433's
// contract walk holds them to the file.
import { z } from "zod";

export const string = z.string().optional();
export const number = z.number().optional();
export const boolean = z.boolean().optional();

export const needRef = z.strictObject({ value: z.string(), name: string });
export const ref = needRef.optional();
/** The two payees the contract takes. */
const payeeType = z.enum(["Vendor", "Customer"]);
export const purchasePayee = z.strictObject({ value: z.string(), name: string, type: payeeType });

/** A Purchase's and a Bill's line: one shape per detail. */
const expenseLine = { Amount: z.number(), DetailType: z.string(), Description: string, LineNum: number };
const accountLine = z.strictObject({ ...expenseLine, AccountBasedExpenseLineDetail: z.strictObject({ AccountRef: needRef, ClassRef: ref, CustomerRef: ref }) });
const itemParts = { CustomerRef: ref, Qty: number, UnitPrice: number };
export const purchaseLines = z.array(z.union([z.strictObject({ ...expenseLine, ItemBasedExpenseLineDetail: z.strictObject({ ItemRef: ref, ClassRef: ref, ...itemParts }) }), accountLine]));
export const billLines = z.array(z.union([z.strictObject({ ...expenseLine, ItemBasedExpenseLineDetail: z.strictObject({ ItemRef: needRef, ...itemParts }) }), accountLine]));

export const billPaymentLines = z.array(
  z.strictObject({ Amount: z.number(), LinkedTxn: z.array(z.strictObject({ TxnId: z.string(), TxnType: z.string(), TxnLineId: string })) }),
);
export const checkPayment = z.strictObject({ BankAccountRef: needRef });
export const creditCardPayment = z.strictObject({ CCAccountRef: needRef });

export const journalLines = z.array(
  z.strictObject({
    Amount: z.number(),
    DetailType: z.enum(["JournalEntryLineDetail"]),
    Description: string,
    LineNum: number,
    JournalEntryLineDetail: z.strictObject({
      PostingType: z.enum(["Debit", "Credit"]),
      AccountRef: needRef,
      Entity: z.strictObject({ EntityRef: needRef, Type: payeeType }).optional(),
      ClassRef: ref,
      DepartmentRef: ref,
    }),
  }),
);

export const depositLines = z.array(z.strictObject({ Amount: z.number(), Description: string, DepositLineDetail: z.strictObject({ AccountRef: ref }) }));
export const cashBack = z.strictObject({ AccountRef: needRef, Amount: z.string(), Memo: string });

export const vendorCreditLines = z.array(
  z.strictObject({ Amount: z.number(), Description: string, AccountBasedExpenseLineDetail: z.strictObject({ AccountRef: ref, ClassRef: ref, CustomerRef: ref }) }),
);
