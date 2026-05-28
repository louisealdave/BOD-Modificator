# BOD Test Data Generator — Demonstration Script

This script walks through a live demonstration of the BOD Test Data Generator. It covers the main features and scenarios, suitable for presenting to stakeholders, QA teams, or new users.

**Prerequisites:**
- Application is built (`npm run build`)
- A base BOD XML file is available in the `base-bods/` folder (any valid SyncInvoice XML)
- Counter file is reset (optional: delete `config/counters.json` for clean IDs)

**Estimated duration:** 10–15 minutes

---

## 1. Introduction (2 minutes)

**Talking points:**

> "The BOD Test Data Generator is a desktop tool that transforms a generic SyncInvoice XML template into country-specific, scenario-specific test invoices. Instead of manually editing XML files — which is error-prone and time-consuming — this tool automates the entire process: structural changes, country overrides, unique document IDs, and full tax recalculation."

**Key value propositions to highlight:**
- Eliminates manual XML editing for test data creation
- Ensures mathematically correct tax calculations (PEPPOL, Mexico CFDI, India GST)
- Generates unique, traceable document IDs automatically
- Supports 21 countries and 8 invoice scenarios out of the box
- Configuration-driven — add new countries or ERPs without code changes

---

## 2. Launch the Application (1 minute)

```bash
npm start
```

**Show the UI:**
- Point out the five input fields: ERP, Scenario, Country, Accounting Entity, Base BOD File
- Note that the Browse button is disabled until ERP and Country are selected
- Note that the Modify button is disabled until all fields are filled

> "The UI enforces a logical workflow — you can't upload a file until you've told the tool which ERP and country context to expect."

---

## 3. Demo 1: Simple Single-Line Invoice (3 minutes)

**Goal:** Show the basic end-to-end flow.

### Steps:

1. **Select ERP:** Choose `LN`
2. **Select Scenario:** Choose `Invoice with single line`
3. **Select Country:** Choose `United Kingdom`
   - Point out the warning: *"⚠ To avoid data inconsistency, ensure the BOD file is from LN for United Kingdom"*
4. **Enter Accounting Entity:** Type `GB_LN_01`
5. **Click Browse:** Select a base BOD XML file from `base-bods/`
6. **Click Modify**

**After success:**
- Show the status message with the output file path
- Click **Download** to save the file to a chosen location
- Note the UI resets automatically after 1.5 seconds

**Open the output file and highlight:**
- Currency is now `GBP`
- Tax rate is `20` (UK VAT)
- Document ID format: `GB-LN-20260515-01`
- Only one InvoiceLine exists (scenario applied)
- All amounts are recalculated correctly

> "The tool applied the single-line scenario (trimmed extra lines), set UK-specific values, generated a unique document ID, and recalculated every monetary field in the invoice."

---

## 4. Demo 2: Multi-Line Invoice for Mexico (3 minutes)

**Goal:** Show a different tax mode (Mexico CFDI) and a structural scenario.

### Steps:

1. **Select ERP:** Choose `M3`
2. **Select Scenario:** Choose `Invoice with more than 10 lines`
3. **Select Country:** Choose `Mexico`
4. **Enter Accounting Entity:** Type `MX_M3`
5. **Browse and select** the base BOD file
6. **Click Modify**

**Open the output file and highlight:**
- Currency is now `MXN`
- Tax rate is `16` (IVA)
- 11 InvoiceLine elements exist (cloned from the first line, with sequential LineNumbers)
- Document ID format: `MX-M3-20260515-01`
- Tax calculation uses Mexico mode: global taxable base, no VAT grouping by rate

> "Mexico uses a completely different tax regime — CFDI 4.0 with parallel taxes. The tool handles this automatically based on the country's `taxMode` setting."

---

## 5. Demo 3: Multi-Charge Invoice — PEPPOL vs Mexico (2 minutes)

**Goal:** Show how the same scenario behaves differently per tax mode.

### Steps:

1. **Run for Austria (PEPPOL):**
   - ERP: `LN`, Scenario: `Invoice with Multiple Charges`, Country: `Austria`, Entity: `AT_LN`
   - Modify → Open output
   - **Show:** Charges exist at line level only. Header `Charge` elements are removed (PEPPOL strategy).

2. **Run for Mexico:**
   - ERP: `M3`, Scenario: `Invoice with Multiple Charges`, Country: `Mexico`, Entity: `MX_M3`
   - Modify → Open output
   - **Show:** Charges exist at both line level AND header level (Mexico strategy).

> "The same scenario adapts its behavior based on the country's tax mode. PEPPOL countries get line-only charges; Mexico gets both header and line charges."

---

## 6. Demo 4: Dual-Location Scenario (2 minutes)

**Goal:** Show the ZIP output for location-based routing tests.

### Steps:

1. **Select ERP:** `LN`
2. **Select Scenario:** `Same Invoice Number - Different Locations`
3. **Select Country:** `Netherlands`
4. **Enter Accounting Entity:** `NL_LN`
5. **Browse** the base BOD file
6. **Click Modify**

**After success:**
- Note the output is a `.zip` file
- Download and extract it
- Show two XML files inside: one with `LOC1`, one with `LOC2`
- Each has a different BODID/DisplayID but the same invoice structure
- LocationID and `@_location` attributes differ between the two

> "This scenario is designed for testing location-based routing — two identical invoices sent to different locations. The tool generates both and bundles them into a single ZIP for convenience."

---

## 7. Demo 5: India GST (1 minute)

**Goal:** Show the India-specific behavior.

### Steps:

1. **Select ERP:** `M3`
2. **Select Scenario:** `Invoice with single line`
3. **Select Country:** `India`
4. **Enter Accounting Entity:** `IN_M3`
5. **Browse and Modify**

**Open the output and highlight:**
- Currency is `INR`
- Document ID uses the GST IRP format: `INV/20260515/01` (max 16 chars)
- Tax rates are NOT overridden — they come from the base BOD (CGST/SGST/IGST)
- All taxes are additive (no withholding)

> "India is unique — the tool preserves the original tax rates from the base BOD rather than overriding them, because GST rates vary by product category."

---

## 8. Configuration Walkthrough (2 minutes)

**Show the config files:**

1. **Open `config/countries/GB.json`:**
   ```json
   {
     "countryCode": "GB",
     "countryName": "United Kingdom",
     "currency": "GBP",
     "nameFields": {},
     "additionalFields": {
       "taxIdPrefix": "GB",
       "dateFormat": "DD/MM/YYYY",
       "taxRate": "20",
       "taxMode": "peppol"
     }
   }
   ```
   > "Adding a new country is as simple as creating a new JSON file. No code changes needed."

2. **Open `config/scenarios/single-line-invoice.json`:**
   ```json
   {
     "id": "single-line-invoice",
     "name": "Invoice with single line",
     "description": "Produces a BOD with exactly one invoice line item",
     "modifications": [
       {
         "xpath": "Invoice/InvoiceLine",
         "action": "set",
         "value": "1"
       }
     ]
   }
   ```
   > "Scenarios use a simple xpath + action model. This one says: find all InvoiceLine elements and keep only 1."

3. **Open `config/counters.json`:**
   > "Document IDs auto-increment per country. You can reset any counter to 0, or delete the file entirely to start fresh."

---

## 9. Closing Summary (1 minute)

**Recap the key points:**

| Feature | Benefit |
|---------|---------|
| 21 countries supported | Broad coverage for global e-invoicing rollouts |
| 3 tax calculation modes | Correct math for PEPPOL, Mexico CFDI, India GST |
| 8 invoice scenarios | Covers common test cases without manual XML editing |
| Auto-incrementing IDs | Every test invoice is uniquely traceable |
| JSON-driven configuration | Add countries/ERPs/scenarios without developer involvement |
| ZIP output for location tests | Convenient paired-invoice generation |

**Next steps to mention:**
- Adding a new country: just create a JSON file in `config/countries/`
- Adding a new ERP: create a JSON file in `config/erps/`
- Resetting counters: delete or edit `config/counters.json`
- All output lands in the `output/` folder

---

## Troubleshooting During Demo

| Issue | Quick Fix |
|-------|-----------|
| App won't start | Run `npm run build` first |
| "Please upload a Base BOD file" | Ensure you selected a valid XML file |
| Amounts look wrong | Check the country's `taxRate` in its JSON config |
| Same document ID as last demo | Counter incremented — this is expected behavior |
| Browse button stays disabled | Select both ERP and Country first |
