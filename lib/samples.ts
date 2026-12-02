import type { FieldSpec } from "./schema";

export type Sample = {
  id: string;
  label: string;
  /** One line explaining what this document is meant to prove. Shown under the picker. */
  note: string;
  fields: FieldSpec[];
  /**
   * The PDF this sample's text was read from, if it has one. The text shows at once, and
   * the file is fetched after it for the page view.
   */
  pdf?: string;
  text: string;
};

/**
 * Three documents, written for this repo — no third-party text, nothing scraped, every
 * name and number invented.
 *
 * The design constraint that matters: every sample must request at least one field the
 * document genuinely does not contain. The null path is half the pitch, and a sample
 * where everything resolves demonstrates only the easy half.
 *
 * A second, subtler constraint on the absent fields: the document must contain nothing
 * that could be *quoted* in support of a fabricated answer. Citation verification proves
 * a quote exists in the source, not that it supports the value — so asking for a flood
 * deductible in a policy that lists a wind deductible would let a wrong answer arrive
 * with a real quote attached and pass. The absences here have no near-miss text to grab,
 * which is what makes them honest tests rather than coin flips.
 *
 * Between them the three cover the conversions worth showing: dates in three formats,
 * currency and separators stripped to bare numbers, enums, booleans, and a table.
 */
export const SAMPLES: Sample[] = [
  {
    id: "commercial-invoice",
    label: "Commercial invoice",
    note: "Five line items, every cell cited. One row has no SKU, and there's no PO number on the invoice — both come back null.",
    pdf: "/samples/commercial-invoice.pdf",
    fields: [
      {
        key: "vendor_name",
        label: "vendor_name",
        type: "string",
        description: "The company issuing the invoice.",
      },
      {
        key: "invoice_number",
        label: "invoice_number",
        type: "string",
        description: "The vendor's identifier for this invoice.",
      },
      {
        key: "issue_date",
        label: "issue_date",
        type: "date",
        description: "The date the invoice was issued.",
      },
      {
        key: "due_date",
        label: "due_date",
        type: "date",
        description: "The date payment is due.",
      },
      {
        key: "bill_to",
        label: "bill_to",
        type: "string",
        description: "The company being billed. Company name only.",
      },
      {
        key: "line_items",
        label: "line_items",
        type: "table",
        description: "The billed line items.",
        columns: [
          {
            key: "sku",
            label: "sku",
            type: "string",
            description: "The item's SKU or product code.",
          },
          {
            key: "description",
            label: "description",
            type: "string",
            description: "What was billed.",
          },
          {
            key: "quantity",
            label: "quantity",
            type: "number",
            description: "Units billed.",
          },
          {
            key: "unit_price",
            label: "unit_price",
            type: "number",
            description: "Price per unit.",
          },
          {
            key: "amount",
            label: "amount",
            type: "number",
            description: "The line's total.",
          },
        ],
      },
      {
        key: "subtotal",
        label: "subtotal",
        type: "number",
        description: "The sum of the line items, before shipping.",
      },
      {
        key: "total",
        label: "total",
        type: "number",
        description: "The final amount due.",
      },
      {
        key: "po_number",
        label: "po_number",
        type: "string",
        description: "The buyer's purchase order number.",
      },
    ],
    // Exactly what `npm run make:samples` prints. Don't edit it here: change the HTML the
    // PDF is made from, and paste the new output.
    text: `LANTERN & OAK PRINTWORKS
418 Mercer Lane, Suite 2
Portland, OR 97209
billing@lanternoak.example

INVOICE
Invoice no.      LO-2026-0418
Issue date      November 3, 2026
Due date      December 3, 2026

BILL TO
Fernbrook Coffee Roasters
77 Alder Street
Eugene, OR 97401

SKU      DESCRIPTION      QTY      UNIT PRICE      AMOUNT

LP-1150      Kraft coffee bags, 12 oz, 2-color print      2,000      0.42      840.00

LP-2210      Matte labels, 3 × 4 in, roll of 500      6      38.50      231.00

LP-0920      Recycled shipping boxes, 10 × 8 × 4 in      300      1.15      345.00

Rush production fee      1      120.00      120.00

LP-3305      Postcards, 4 × 6, double-sided, set of 250      4      46.75      187.00

Payment terms: Net 30
Please include the invoice number with your payment.

Subtotal      1,723.00
Shipping      64.00

Total due (USD)      1,787.00

Thank you for your business.

Lantern & Oak Printworks · Page 1 of 1`,
  },

  {
    id: "services-agreement",
    label: "Services agreement",
    note: "Asks for a termination notice period the contract never states — that field comes back null.",
    fields: [
      {
        key: "client_name",
        label: "Client name",
        type: "string",
        description: "The legal entity receiving the services.",
      },
      {
        key: "effective_date",
        label: "Effective date",
        type: "date",
        description: "The date the agreement takes effect.",
      },
      {
        key: "total_fee_usd",
        label: "Total fee (USD)",
        type: "number",
        description: "Total contract value in US dollars.",
      },
      {
        key: "payment_terms_days",
        label: "Payment terms (days)",
        type: "number",
        description: "Days the client has to pay an invoice after receipt.",
      },
      {
        key: "governing_law",
        label: "Governing law",
        type: "string",
        description: "The jurisdiction whose law governs the agreement.",
      },
      {
        key: "termination_notice_days",
        label: "Termination notice (days)",
        type: "number",
        description:
          "Days of written notice required to terminate for convenience.",
      },
      {
        key: "auto_renews",
        label: "Auto-renews",
        type: "boolean",
        description: "Whether the term renews automatically at expiry.",
      },
    ],
    text: `MASTER SERVICES AGREEMENT

This Master Services Agreement (the "Agreement") is entered into as of
March 14, 2025 (the "Effective Date") by and between Northwind Analytics LLC,
a Delaware limited liability company ("Provider"), and Harbourline Freight, Inc.,
a New York corporation ("Client").

1. SERVICES
Provider shall perform the data engineering services described in Exhibit A.
Provider shall assign a named technical lead within ten (10) business days of the
Effective Date.

2. TERM
The initial term of this Agreement is twelve (12) months from the Effective Date.
The Agreement does not renew automatically; any extension requires a written
amendment signed by both parties.

3. FEES AND PAYMENT
In consideration of the Services, Client shall pay Provider a total fee of
$148,500. Provider shall invoice Client monthly in arrears. Client shall pay each
undisputed invoice within thirty (30) days of receipt. Amounts not paid when due
accrue interest at 1.0% per month.

4. CONFIDENTIALITY
Each party shall protect the other's Confidential Information using no less than
reasonable care, and shall not disclose it to any third party except to employees
and contractors with a need to know who are bound by comparable obligations.

5. GOVERNING LAW
This Agreement is governed by the laws of the State of New York, without regard
to its conflict of laws principles. The parties consent to the exclusive
jurisdiction of the state and federal courts located in New York County.

6. ENTIRE AGREEMENT
This Agreement, together with its Exhibits, constitutes the entire agreement
between the parties and supersedes all prior discussions.`,
  },

  {
    id: "insurance-declarations",
    label: "Insurance declarations",
    note: "Asks whether earthquake coverage is included. The policy never mentions earthquakes — so the answer is null, not a guess from the perils it does list.",
    fields: [
      {
        key: "policy_number",
        label: "Policy number",
        type: "string",
        description: "The insurer's identifier for this policy.",
      },
      {
        key: "named_insured",
        label: "Named insured",
        type: "string",
        description: "The person or entity insured under this policy.",
      },
      {
        key: "insured_property_address",
        label: "Insured property",
        type: "string",
        description: "The street address of the property covered.",
      },
      {
        key: "policy_effective_date",
        label: "Effective date",
        type: "date",
        description: "The date coverage begins.",
      },
      {
        key: "policy_expiration_date",
        label: "Expiration date",
        type: "date",
        description: "The date coverage ends.",
      },
      {
        key: "dwelling_coverage_limit_usd",
        label: "Dwelling limit (USD)",
        type: "number",
        description: "The limit of liability for Coverage A — Dwelling.",
      },
      {
        key: "windstorm_deductible_usd",
        label: "Windstorm deductible (USD)",
        type: "number",
        description: "The deductible that applies to windstorm or hail losses.",
      },
      {
        key: "total_annual_premium_usd",
        label: "Annual premium (USD)",
        type: "number",
        description: "The total premium for the policy period.",
      },
      {
        key: "policy_form",
        label: "Policy form",
        type: "enum",
        description: "The homeowners policy form this policy is written on.",
        enumValues: ["HO-2", "HO-3", "HO-5", "HO-6", "HO-8"],
      },
      {
        key: "mortgagee_name",
        label: "Mortgagee",
        type: "string",
        description: "The lender named as mortgagee on the policy. Lender name only.",
      },
      {
        key: "earthquake_coverage_included",
        label: "Earthquake coverage",
        type: "boolean",
        description: "Whether this policy includes coverage for earthquake damage.",
      },
    ],
    text: `CASCADE MUTUAL INSURANCE COMPANY
HOMEOWNERS POLICY — DECLARATIONS PAGE

Policy Number:      HO-4471902
Named Insured:      Dolores M. Ferraro
Insured Property:   812 Kestrel Lane, Asheville, NC 28801
Policy Period:      From 01/15/2025 to 01/15/2026
                    12:01 A.M. standard time at the insured property

COVERAGES AND LIMITS OF LIABILITY

  Coverage A — Dwelling                                  $412,000
  Coverage B — Other Structures                           $41,200
  Coverage C — Personal Property                         $206,000
  Coverage D — Loss of Use                                $82,400
  Coverage E — Personal Liability (each occurrence)      $300,000
  Coverage F — Medical Payments (each person)              $5,000

DEDUCTIBLES

  All Other Perils                                         $1,500
  Windstorm or Hail                                        $4,120

Total Annual Premium:                                    $2,847.00

Premium is payable in full or in twelve monthly installments.

FORMS AND ENDORSEMENTS APPLYING TO THIS POLICY

  HO-3 Special Form
  HO-04-90 Personal Property Replacement Cost
  HO-04-16 Premises Alarm or Fire Protection System Credit

Mortgagee: Tarheel Savings Bank, ISAOA/ATIMA, Loan No. 8845120

This declarations page replaces any previously issued declarations page
bearing the policy number and policy period shown above.`,
  },
];

export const DEFAULT_SAMPLE = SAMPLES[0];
