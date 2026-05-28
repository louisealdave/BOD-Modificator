# BOD Test Data Generator — User Guide

Welcome! This guide explains what the BOD Test Data Generator does, how to use it, and what you can safely change. No programming knowledge is needed.

---

## What Is the BOD Test Data Generator?

The BOD Test Data Generator is a desktop tool that takes a **base invoice file** (called a BOD — Business Object Document) and transforms it into a **country-specific, scenario-specific test invoice**.

Think of it like a template machine: you feed it a generic invoice, tell it which country and scenario you want, and it produces a ready-to-use test file with the correct currency, tax rates, company names, document IDs, and calculated totals.

## When Is It Used?

The tool is used by QA and implementation teams to generate test invoices for e-invoicing validation. Typical situations:

- Testing a new country rollout (e.g. "Does our system handle Austrian VAT at 20%?")
- Verifying a specific invoice structure (e.g. "What happens with multiple charges on one invoice?")
- Generating pairs of invoices for location-based routing tests
- Producing invoices with correct, recalculated tax amounts for end-to-end testing

---

## Inputs

When you run the tool, you select five things:

| Input | What It Means | Example |
|---|---|---|
| **ERP** | The source system the invoice comes from | LN, M3 |
| **Country** | The country whose tax rules and currency to apply | Mexico (MX), India (IN), Austria (AT) |
| **Scenario** | The type of invoice structure to generate | Single line, Multi-charge, Header charges only |
| **Accounting Entity** | A business unit identifier stamped into the invoice | `ACME-001`, `MX_M3` |
| **Base BOD File** | The starting XML invoice template you upload | Any valid SyncInvoice XML file |

## Outputs

The tool produces one or two XML files in the `output/` folder:

- **Single-file scenarios**: One modified XML invoice file
- **Location scenarios**: Two XML files (one per location) bundled into a `.zip`

Each output file has:
- A unique document ID (auto-incremented per country)
- Today's date as the document date
- Correct currency, tax rates, and recalculated totals
- Country-appropriate company names and codes

---

## What You Can Safely Change

### Country profiles (`config/countries/*.json`)

Each JSON file defines a country's settings. You can edit these to:

- Change the **currency** (e.g. `"currency": "EUR"`)
- Change the **tax rate** (e.g. `"taxRate": "21"`)
- Change the **tax mode** (`"peppol"`, `"mexico"`, or `"india"`)
- Add or update **company/contact names** in `nameFields`

Example (`config/countries/AT.json`):
```json
{
  "countryCode": "AT",
  "countryName": "Austria",
  "currency": "EUR",
  "nameFields": {},
  "additionalFields": {
    "taxRate": "20",
    "taxMode": "peppol"
  }
}
```

### Scenario definitions (`config/scenarios/*.json`)

Each JSON file defines what structural changes to make. You can edit the `description` text or adjust modification parameters. Be careful with the `modifications` array — changing `xpath`, `action`, or `count` values affects the output structure.

### ERP configurations (`config/erps/*.json`)

Each JSON file defines an ERP source system. You can add new ERPs by creating a new file with an `id`, `name`, and optional `logicalId`.

### Counter file (`config/counters.json`)

This file tracks the last-used document number per country. You can reset a counter by setting it to `0`, or delete the file entirely to start fresh.

---

## What You Should NOT Change

- **Source code** (`src/` folder) — Changing these files can break calculations or the application itself. Leave this to developers.
- **The `dist/` folder** — This is auto-generated from source code during build. Never edit it directly.
- **`node_modules/`** — Third-party libraries. Managed by npm.
- **Base BOD files** (`base-bods/`) — These are your original templates. If you need a different starting point, add a new file rather than editing an existing one.

---

## Common Issues and Simple Fixes

| Problem | Likely Cause | Fix |
|---|---|---|
| "Please upload a Base BOD file" | No file was selected | Click the upload button and select an XML file |
| Output has wrong currency | Country profile has the wrong currency value | Edit the country's JSON file in `config/countries/` |
| Tax amounts look wrong | Tax rate in the country profile doesn't match expectations | Check `taxRate` in the country's JSON file |
| Document IDs are not incrementing | Counter file is corrupted or missing | Delete `config/counters.json` — it will be recreated automatically |
| "Country profile not found" | No JSON file exists for the selected country code | Create a new file in `config/countries/` following the format of existing files |
| "Scenario not found" | The scenario JSON file is missing or has a mismatched `id` | Check that the file exists in `config/scenarios/` and the `id` field matches the filename |
| Output ZIP instead of single file | You selected a location-based scenario | This is expected — location scenarios always produce two files in a ZIP |

---

## Scenarios

| Scenario | What It Does |
|---|---|
| **Single Line Invoice** | Produces an invoice with exactly 1 line item. The simplest case. |
| **Multi-Line Invoice** | Produces an invoice with 11 line items. Tests handling of many lines. |
| **Multi-Charge Invoice** | Adds at least 2 charges per invoice line (and at header level for Mexico). Tests charge calculations. |
| **Multi-Allowance Invoice** | Adds at least 2 allowances (discounts) per line and at header level. Tests discount calculations. |
| **Multi-Tax Header Invoice** | Ensures the invoice header has multiple tax types (IVA, ISR, IEPS). Tests parallel tax handling. |
| **Header Charge Only Invoice** | Removes all line-level charges and puts at least 2 charges at the header level only. Tests header-only charge routing. |
| **Same Invoice Number – Different Locations** | Generates two identical invoices with different location codes. The invoice number is regenerated for each. |
| **Same Document ID – Different Locations** | Generates two identical invoices with different location codes. The document ID is preserved from the original. |

---

## Supported Countries and Tax Modes

| Code | Country | Currency | Tax Rate | Tax Mode |
|---|---|---|---|---|
| AT | Austria | EUR | 20% | PEPPOL (EU standard) |
| AU | Australia | AUD | 10% | PEPPOL |
| BE | Belgium | EUR | 21% | PEPPOL (EU standard) |
| DK | Denmark | DKK | 25% | PEPPOL (EU standard) |
| GB | United Kingdom | GBP | 20% | PEPPOL |
| IN | India | INR | — | India GST (CGST/SGST/IGST) |
| MX | Mexico | MXN | 16% | Mexico CFDI 4.0 (IVA/ISR/IEPS) |
| NL | Netherlands | EUR | 21% | PEPPOL (EU standard) |
| SE | Sweden | SEK | 25% | PEPPOL (EU standard) |
| SG | Singapore | SGD | 9% | PEPPOL |

### Tax Mode Explained

- **PEPPOL**: The European e-invoicing standard (EN 16931). Groups taxes by VAT rate. One tax subtotal per rate. Used by most countries.
- **Mexico CFDI 4.0**: Mexican tax authority format. Supports parallel taxes (IVA, IEPS) and ISR withholding, which is subtracted from the total.
- **India GST**: Indian Goods and Services Tax. Supports parallel taxes (CGST, SGST, IGST, Cess). All taxes are additive. No tax rate override — rates come from the base BOD.

---

## Adding a New Country

1. Create a new JSON file in `config/countries/` named with the 2-letter country code (e.g. `FR.json`)
2. Follow the format of any existing country file
3. Set the `taxMode` to `"peppol"`, `"mexico"`, or `"india"` depending on the country's tax system
4. Restart the application — the new country will appear in the dropdown

That's it! If you have questions, ask your team lead or the developer who maintains this tool.
