// Sanctuary Computer (quickbooks-mcp-435): the seven money entities, contract 1.4 §22 and §24 (docs/contracts/quickbooks.md in Stacksbot):
// each row of `entities.json` as `qbo_write` registers it. A create's required fields are held by `qbo_write`, so every field here is
// optional. What no caller gives (a payee's stored name, the home currency) is `buildMoney`'s.
import { z } from "zod";
import type { GeneralEntityDef } from "../../family.js";
import { buildMoney } from "./build.js";
import {
  billLines,
  billPaymentLines,
  boolean,
  cashBack,
  checkPayment,
  creditCardPayment,
  depositLines,
  journalLines,
  number,
  purchaseLines,
  purchasePayee,
  ref,
  string,
  vendorCreditLines,
} from "./shapes.js";

/** One entity, frozen with its lists: every call reads the same ones. */
function money(entity: string, fields: z.ZodRawShape, { createRequired, updateForm, compare }: Pick<GeneralEntityDef, "createRequired" | "updateForm" | "compare">): GeneralEntityDef {
  for (const held of [createRequired, compare.derived, compare.filled, compare.moves, compare]) Object.freeze(held);
  const schema = z.strictObject({ entity: z.enum([entity]), ...fields });
  return Object.freeze({ entity, family: "money", schema, createRequired, updateForm, compare, stepFields: Object.freeze([]), build: buildMoney(entity) });
}

export const purchase = money(
  "Purchase",
  {
    Line: purchaseLines.optional(),
    PaymentType: string,
    AccountRef: ref,
    CurrencyRef: ref,
    TxnDate: string,
    DocNumber: string,
    PrivateNote: string,
    Credit: boolean,
    PaymentMethodRef: ref,
    ExchangeRate: number,
    DepartmentRef: ref,
    EntityRef: purchasePayee.optional(),
  },
  {
    createRequired: ["Line", "PaymentType", "AccountRef"],
    updateForm: "full-record",
    compare: {
      derived: [
        "Id",
        "Line.AccountBasedExpenseLineDetail.BillableStatus",
        "Line.AccountBasedExpenseLineDetail.TaxCodeRef",
        "Line.Id",
        "MetaData",
        "PurchaseEx",
        "RecurDataRef",
        "RemitToAddr",
        "SyncToken",
        "TotalAmt",
        "domain",
        "sparse",
      ],
      filled: [
        "AccountRef.name",
        "Credit",
        "CurrencyRef",
        "CurrencyRef.name",
        "EntityRef",
        "EntityRef.name",
        "ExchangeRate",
        "Line.AccountBasedExpenseLineDetail.AccountRef.name",
        "Line.AccountBasedExpenseLineDetail.CustomerRef.name",
        "PrivateNote",
        "TxnDate",
      ],
      moves: ["TotalAmt"],
    },
  },
);

export const bill = money(
  "Bill",
  {
    VendorRef: ref,
    Line: billLines.optional(),
    CurrencyRef: ref,
    TxnDate: string,
    APAccountRef: ref,
    SalesTermRef: ref,
    DueDate: string,
    DocNumber: string,
    PrivateNote: string,
    ExchangeRate: number,
    DepartmentRef: ref,
  },
  {
    createRequired: ["VendorRef", "Line"],
    updateForm: "full-record",
    compare: {
      derived: [
        "Balance",
        "HomeBalance",
        "Id",
        "Line.AccountBasedExpenseLineDetail.BillableStatus",
        "Line.AccountBasedExpenseLineDetail.TaxCodeRef",
        "Line.Id",
        "LinkedTxn",
        "MetaData",
        "RecurDataRef",
        "SyncToken",
        "TotalAmt",
        "VendorAddr",
        "domain",
        "sparse",
      ],
      filled: [
        "APAccountRef",
        "APAccountRef.name",
        "CurrencyRef",
        "CurrencyRef.name",
        "DocNumber",
        "DueDate",
        "ExchangeRate",
        "Line.AccountBasedExpenseLineDetail.AccountRef.name",
        "Line.LineNum",
        "SalesTermRef",
        "TxnDate",
        "VendorRef.name",
      ],
      moves: ["Balance", "HomeBalance", "TotalAmt"],
    },
  },
);

export const billPayment = money(
  "BillPayment",
  {
    VendorRef: ref,
    Line: billPaymentLines.optional(),
    TotalAmt: number,
    PayType: string,
    CurrencyRef: ref,
    DocNumber: string,
    PrivateNote: string,
    TxnDate: string,
    ExchangeRate: number,
    APAccountRef: ref,
    DepartmentRef: ref,
    CheckPayment: checkPayment.optional(),
    CreditCardPayment: creditCardPayment.optional(),
  },
  {
    createRequired: ["VendorRef", "Line", "TotalAmt", "PayType"],
    updateForm: "full-record",
    compare: {
      derived: ["CheckPayment.PrintStatus", "Id", "MetaData", "SyncToken", "TxnSource", "domain", "sparse"],
      filled: [
        "CheckPayment",
        "CheckPayment.BankAccountRef.name",
        "CurrencyRef",
        "CurrencyRef.name",
        "DocNumber",
        "ExchangeRate",
        "TxnDate",
        "VendorRef.name",
      ],
      moves: [],
    },
  },
);

export const journalEntry = money(
  "JournalEntry",
  {
    Line: journalLines.optional(),
    CurrencyRef: ref,
    DocNumber: string,
    PrivateNote: string,
    TxnDate: string,
    ExchangeRate: number,
    Adjustment: boolean,
  },
  {
    createRequired: ["Line", "TxnDate"],
    updateForm: "sparse",
    compare: {
      derived: ["HomeTotalAmt", "Id", "Line.Id", "MetaData", "RecurDataRef", "SyncToken", "TotalAmt", "domain", "sparse"],
      filled: [
        "Adjustment",
        "CurrencyRef",
        "CurrencyRef.name",
        "DocNumber",
        "ExchangeRate",
        "Line.JournalEntryLineDetail.AccountRef.name",
        "Line.JournalEntryLineDetail.Entity.EntityRef.name",
        "PrivateNote",
      ],
      moves: ["HomeTotalAmt", "TotalAmt"],
    },
  },
);

export const transfer = money(
  "Transfer",
  {
    ToAccountRef: ref,
    Amount: number,
    FromAccountRef: ref,
    PrivateNote: string,
    TxnDate: string,
  },
  {
    createRequired: ["ToAccountRef", "Amount", "FromAccountRef"],
    updateForm: "sparse",
    compare: {
      derived: ["CurrencyRef", "ExchangeRate", "Id", "MetaData", "RecurDataRef", "SyncToken", "domain", "sparse"],
      filled: ["FromAccountRef.name", "PrivateNote", "ToAccountRef.name", "TxnDate"],
      moves: [],
    },
  },
);

export const deposit = money(
  "Deposit",
  {
    DepositToAccountRef: ref,
    Line: depositLines.optional(),
    CurrencyRef: ref,
    PrivateNote: string,
    ExchangeRate: number,
    DepartmentRef: ref,
    TxnDate: string,
    CashBack: cashBack.optional(),
  },
  {
    createRequired: ["DepositToAccountRef", "Line"],
    updateForm: "full-record",
    compare: {
      derived: [
        "HomeTotalAmt",
        "Id",
        "Line.DepositLineDetail.CheckNum",
        "Line.DepositLineDetail.Entity",
        "Line.DepositLineDetail.PaymentMethodRef",
        "Line.DetailType",
        "Line.Id",
        "Line.LineNum",
        "Line.LinkedTxn",
        "MetaData",
        "RecurDataRef",
        "SyncToken",
        "TotalAmt",
        "domain",
        "sparse",
      ],
      filled: [
        "CurrencyRef",
        "CurrencyRef.name",
        "DepositToAccountRef.name",
        "ExchangeRate",
        "Line.DepositLineDetail.AccountRef.name",
        "PrivateNote",
        "TxnDate",
      ],
      moves: ["HomeTotalAmt", "TotalAmt"],
    },
  },
);

export const vendorCredit = money(
  "VendorCredit",
  {
    VendorRef: ref,
    Line: vendorCreditLines.optional(),
    CurrencyRef: ref,
    DocNumber: string,
    PrivateNote: string,
    ExchangeRate: number,
    APAccountRef: ref,
    DepartmentRef: ref,
    TxnDate: string,
  },
  {
    createRequired: ["VendorRef", "Line"],
    updateForm: "full-record",
    compare: {
      derived: [
        "Balance",
        "Id",
        "Line.AccountBasedExpenseLineDetail.BillableStatus",
        "Line.AccountBasedExpenseLineDetail.TaxCodeRef",
        "Line.DetailType",
        "Line.Id",
        "Line.LineNum",
        "LinkedTxn",
        "MetaData",
        "RecurDataRef",
        "SyncToken",
        "TotalAmt",
        "VendorAddr",
        "domain",
        "sparse",
      ],
      filled: [
        "APAccountRef",
        "APAccountRef.name",
        "CurrencyRef",
        "CurrencyRef.name",
        "DocNumber",
        "ExchangeRate",
        "Line.AccountBasedExpenseLineDetail.AccountRef.name",
        "TxnDate",
        "VendorRef.name",
      ],
      moves: ["Balance", "TotalAmt"],
    },
  },
);
