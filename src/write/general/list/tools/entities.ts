// Sanctuary Computer (quickbooks-mcp-434): the five list entities, contract 1.4 §22 and §24 (docs/contracts/quickbooks.md in Stacksbot):
// each row of `entities.json` as `qbo_write` registers it. A create's required fields are held by `qbo_write`, and `CurrencyRef` on an
// update is refused there too, so every field here is optional. What no caller gives (an Account's `SubAccount`) is `buildList`'s.
import { z } from "zod";
import type { GeneralEntityDef } from "../../family.js";
import { buildList } from "./build.js";
import { boolean, customerAddress, email, number, phone, ref, string, vendorAddress, web } from "./shapes.js";

type Row = Pick<GeneralEntityDef, "createRequired" | "updateForm" | "compare" | "stepFields">;

/** One entity, frozen with its lists: every call reads the same ones. */
function list(entity: string, fields: z.ZodRawShape, { createRequired, updateForm, compare, stepFields }: Row): GeneralEntityDef {
  for (const held of [createRequired, compare.derived, compare.filled, compare.moves, compare, stepFields]) Object.freeze(held);
  const schema = z.strictObject({ entity: z.enum([entity]), ...fields });
  return Object.freeze({ entity, family: "list", schema, createRequired, updateForm, compare, stepFields, build: buildList(entity) });
}

/** The name parts a vendor and a customer share. */
const person = Object.freeze({ Title: string, GivenName: string, MiddleName: string, Suffix: string, FamilyName: string });

export const vendor = list(
  "Vendor",
  {
    ...person,
    PrimaryEmailAddr: email,
    DisplayName: string,
    TermRef: ref,
    Fax: phone,
    Mobile: phone,
    PrimaryPhone: phone,
    Active: boolean,
    AlternatePhone: phone,
    Vendor1099: boolean,
    WebAddr: web,
    CompanyName: string,
    AcctNum: string,
    PrintOnCheckName: string,
    BillAddr: vendorAddress,
    CurrencyRef: ref,
  },
  {
    createRequired: ["DisplayName"],
    updateForm: "full-record",
    compare: {
      derived: ["Balance", "BillAddr.Id", "BillAddr.Line2", "BillRate", "CostRate", "Id", "MetaData", "SyncToken", "TaxIdentifier", "V4IDPseudonym", "domain", "sparse"],
      filled: ["Active", "AlternatePhone", "BillAddr", "CompanyName", "CurrencyRef", "FamilyName", "GivenName", "MiddleName", "PrimaryEmailAddr", "PrimaryPhone", "PrintOnCheckName", "Vendor1099", "WebAddr"],
      moves: ["Balance", "DisplayName"],
    },
    stepFields: [],
  },
);

export const customer = list(
  "Customer",
  {
    DisplayName: string,
    ...person,
    PrimaryEmailAddr: email,
    ResaleNum: string,
    SalesTermRef: ref,
    CustomerTypeRef: ref,
    Fax: phone,
    BillWithParent: boolean,
    Mobile: phone,
    Job: boolean,
    PrimaryPhone: phone,
    AlternatePhone: phone,
    ParentRef: ref,
    Notes: string,
    WebAddr: web,
    Active: boolean,
    CompanyName: string,
    ShipAddr: customerAddress,
    PaymentMethodRef: ref,
    PrintOnCheckName: string,
    BillAddr: customerAddress,
    CurrencyRef: ref,
  },
  {
    createRequired: [],
    updateForm: "sparse",
    compare: {
      derived: [
        "Balance",
        "BalanceWithJobs",
        "BillAddr.Id",
        "DefaultTaxCodeRef",
        "FullyQualifiedName",
        "Id",
        "IsProject",
        "Level",
        "MetaData",
        "PreferredDeliveryMethod",
        "ShipAddr.Id",
        "SyncToken",
        "Taxable",
        "V4IDPseudonym",
        "domain",
        "sparse",
      ],
      filled: [
        "Active",
        "BillAddr",
        "BillWithParent",
        "CompanyName",
        "CurrencyRef",
        "DisplayName",
        "FamilyName",
        "GivenName",
        "Job",
        "PrimaryEmailAddr",
        "PrimaryPhone",
        "PrintOnCheckName",
        "SalesTermRef",
        "SalesTermRef.name",
        "ShipAddr",
        "WebAddr",
      ],
      moves: ["Balance", "BalanceWithJobs", "DisplayName", "FullyQualifiedName"],
    },
    stepFields: [],
  },
);

export const account = list(
  "Account",
  { Name: string, AcctNum: string, ParentRef: ref, Description: string, Active: boolean, AccountType: string, AccountSubType: string, CurrencyRef: ref },
  {
    createRequired: ["Name", "AccountType"],
    updateForm: "full-record",
    compare: {
      derived: ["Classification", "CurrentBalance", "CurrentBalanceWithSubAccounts", "FullyQualifiedName", "Id", "MetaData", "SubAccount", "SyncToken", "domain", "sparse"],
      filled: ["AccountSubType", "AcctNum", "Active", "CurrencyRef", "Description", "ParentRef"],
      moves: ["CurrentBalance", "CurrentBalanceWithSubAccounts", "FullyQualifiedName", "Name"],
    },
    // An Account create under a parent says it is a sub-account (design-change 2).
    stepFields: ["SubAccount"],
  },
);

export const klass = list(
  "Class",
  { Name: string, ParentRef: ref, SubClass: boolean, Active: boolean },
  {
    createRequired: ["Name"],
    updateForm: "full-record",
    compare: { derived: ["FullyQualifiedName", "Id", "MetaData", "SyncToken", "domain", "sparse"], filled: ["Active", "SubClass"], moves: ["FullyQualifiedName", "Name"] },
    stepFields: [],
  },
);

export const item = list(
  "Item",
  {
    Name: string,
    Type: string,
    Sku: string,
    Description: string,
    SubItem: boolean,
    PurchaseDesc: string,
    PrefVendorRef: ref,
    Active: boolean,
    ClassRef: ref,
    PurchaseCost: number,
    ParentRef: ref,
    UnitPrice: number,
    IncomeAccountRef: ref,
    ExpenseAccountRef: ref,
  },
  {
    createRequired: ["Name", "Type", "IncomeAccountRef"],
    updateForm: "full-record",
    compare: {
      derived: ["FullyQualifiedName", "Id", "Level", "MetaData", "SyncToken", "TaxClassificationRef", "Taxable", "TrackQtyOnHand", "domain", "sparse"],
      filled: ["Active", "Description", "ExpenseAccountRef", "ExpenseAccountRef.name", "IncomeAccountRef.name", "PurchaseCost", "UnitPrice"],
      moves: ["FullyQualifiedName", "Name"],
    },
    stepFields: [],
  },
);
