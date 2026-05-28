# BOD Test Data Generator — System Specification

This document is the single, self-contained specification for the BOD Test Data Generator. It contains everything needed to understand, rebuild, and operate the system from scratch.

---

## 1. Purpose and Scope

The BOD Test Data Generator is a desktop application that transforms a base SyncInvoice XML file (a Business Object Document, or BOD) into a country-specific, scenario-specific test invoice. It is used by QA and implementation teams to generate test invoices for e-invoicing validation across multiple countries, ERP systems, and invoice structures.

The application reads a user-uploaded XML invoice template, applies structural modifications (line counts, charges, allowances, taxes), overlays country-specific values (currency, tax rates, company names), stamps document metadata (unique IDs, dates), recalculates all monetary amounts according to the country's tax regime, and writes the result to disk.

---

## 2. Technology Stack

| Component | Technology | Version |
|---|---|---|
| Language | TypeScript (Node.js, ES2020 target, CommonJS module system) | TypeScript 6.x |
| Desktop GUI | Electron | 41.x |
| XML Processing | fast-xml-parser (preserveOrder mode) | 5.x |
| Testing | Vitest + fast-check (property-based testing) | Vitest 4.x |
| ZIP Creation | archiver | 7.x |
| Build | tsc (TypeScript compiler) + copy-renderer script | — |

### tsconfig.json

```jsonc
{
  "compilerOptions": {
    "target": "ES2020",
    "module": "commonjs",
    "lib": ["ES2020"],
    "outDir": "./dist",
    "rootDir": "./src",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "resolveJsonModule": true,
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true
  },
  "include": ["src/**/*"],
  "exclude": ["node_modules", "dist", "**/*.test.ts"]
}
```

### package.json scripts

```json
{
  "main": "dist/main.js",
  "type": "commonjs",
  "scripts": {
    "start": "electron .",
    "build": "tsc && node scripts/copy-renderer.js",
    "test": "vitest --run",
    "test:watch": "vitest"
  }
}
```

### vitest.config.ts

```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    include: ['src/**/*.test.ts'],
  },
});
```

---

## 3. Directory Structure

```
bod-modificator/
├── config/
│   ├── countries/              # Country profile JSON files (one per country)
│   │   ├── AT.json
│   │   ├── AU.json
│   │   ├── BE.json
│   │   ├── DK.json
│   │   ├── GB.json
│   │   ├── IN.json
│   │   ├── MX.json
│   │   ├── NL.json
│   │   ├── SE.json
│   │   └── SG.json
│   ├── erps/                   # ERP configuration JSON files
│   │   ├── m3.json
│   │   └── ln.json
│   ├── scenarios/              # Scenario definition JSON files
│   │   ├── single-line-invoice.json
│   │   ├── multi-line-invoice.json
│   │   ├── multi-charge-invoice.json
│   │   ├── multi-allowance-invoice.json
│   │   ├── multi-tax-header-invoice.json
│   │   ├── header-charge-only-invoice.json
│   │   ├── same-invoice-diff-locations.json
│   │   └── same-docid-diff-locations.json
│   └── counters.json           # Persistent document ID counters per country
├── output/                     # Generated output files (XML and ZIP)
├── base-bods/                  # User-provided base BOD XML templates
├── src/
│   ├── engine/                 # Core modification engine (7 modules)
│   │   ├── xml-helpers.ts      # Tree navigation, deep clone, xpath search
│   │   ├── scenario-actions.ts # set/multiply/remove/add operations
│   │   ├── country-overrides.ts# Currency, names, accounting entity, tax rate, location, logicalId
│   │   ├── document-metadata.ts# BODID, DocumentID, DisplayID, dates, counters
│   │   ├── tax-calculator.ts   # PEPPOL, Mexico, India tax recalculation
│   │   ├── scenario-handlers.ts# Structural handlers (charges, allowances, taxes)
│   │   └── index.ts            # Public API: modify() orchestrator + re-exports
│   ├── renderer/               # Electron UI (not compiled by tsc, copied to dist)
│   │   ├── index.html
│   │   ├── renderer.js
│   │   └── style.css
│   ├── bod-modifier-engine.ts  # Thin re-export of engine/index.ts for backward compat
│   ├── config-loader.ts        # Loads ERP and country JSON configs from disk
│   ├── file-output-service.ts  # Filename construction, save, copy, zip
│   ├── main.ts                 # Electron main process, window creation, IPC handlers
│   ├── modification-controller.ts # Orchestrates full modification flow
│   ├── preload.ts              # Electron preload: exposes electronAPI via contextBridge
│   ├── scenario-registry.ts    # Discovers and loads scenario definitions from disk
│   ├── types.ts                # All TypeScript interfaces and type aliases
│   └── xml-service.ts          # XML parse/serialize using fast-xml-parser
├── scripts/
│   └── copy-renderer.js        # Post-build: copies renderer/ files to dist/renderer/
├── dist/                       # Compiled output (auto-generated by build)
├── test-fixtures/              # Test fixture files
├── package.json
├── tsconfig.json
└── vitest.config.ts
```

---

## 4. Data Models (TypeScript Interfaces)

All types are defined in `src/types.ts`.

### ParsedBOD

```ts
export type ParsedBOD = Record<string, unknown>;
```

The parsed XML represented as a JS object from fast-xml-parser in `preserveOrder` mode. The structure is an array of node objects where each node has a tag-name key (value is an array of children) and an optional `:@` key for attributes. Text content lives in `{ "#text": "..." }` child nodes.

### ERPConfig

```ts
export interface ERPConfig {
  id: string;       // e.g. "m3", "ln"
  name: string;     // e.g. "M3", "LN"
  logicalId?: string; // Optional. e.g. "lid://infor.ln.nlbawappsdev2_996"
}
```

### CountryProfile

```ts
export interface CountryProfile {
  countryCode: string;                    // ISO 3166-1 alpha-2, e.g. "MX"
  countryName: string;                    // e.g. "Mexico"
  currency: string;                       // ISO 4217, e.g. "MXN"
  nameFields: Record<string, string>;     // Optional overrides: companyName, contactName
  additionalFields: Record<string, string>; // taxRate, taxMode, taxIdPrefix, dateFormat
}
```

### ScenarioModification

```ts
export interface ScenarioModification {
  xpath: string;                              // e.g. "Invoice/InvoiceLine"
  action: "set" | "add" | "remove" | "multiply";
  value?: string | number;                    // For set/add actions
  count?: number;                             // For multiply action
}
```

### ScenarioDefinition

```ts
export interface ScenarioDefinition {
  id: string;          // e.g. "single-line-invoice"
  name: string;        // e.g. "Invoice with single line"
  description: string;
  modifications: ScenarioModification[];
}
```

### OutputMetadata

```ts
export interface OutputMetadata {
  country: string;          // Country name (e.g. "Mexico")
  erp: string;              // ERP name (e.g. "M3")
  scenario: string;         // Scenario name (e.g. "Invoice with single line")
  accountingEntity: string; // User-provided entity (e.g. "MX_M3")
}
```

### SaveResult

```ts
export interface SaveResult {
  success: boolean;
  filePath: string;
  overwritten: boolean;
  error?: string;
}
```

### ModificationResult

```ts
export interface ModificationResult {
  success: boolean;
  outputFilePath?: string;
  overwriteRequired?: boolean;
  error?: string;
}
```

### CopyResult

```ts
export interface CopyResult {
  success: boolean;
  destinationPath: string;
  error?: string;
}
```

### DownloadResult

```ts
export interface DownloadResult {
  success: boolean;
  destinationPath?: string;
  cancelled?: boolean;
  error?: string;
}
```

### PreserveOrderNode (internal)

```ts
export type PreserveOrderNode = Record<string, unknown>;
```

Used internally by the engine modules to navigate the fast-xml-parser preserveOrder tree.

---

## 5. Configuration Reference

### 5.1 ERP Configurations (`config/erps/*.json`)

Each file defines one ERP system.

| ERP | id | name | logicalId |
|---|---|---|---|
| M3 | `m3` | `M3` | _(none)_ |
| LN | `ln` | `LN` | `lid://infor.ln.nlbawappsdev2_996` |

Example (`config/erps/m3.json`):
```json
{
  "id": "m3",
  "name": "M3"
}
```

Example (`config/erps/ln.json`):
```json
{
  "id": "ln",
  "name": "LN",
  "logicalId": "lid://infor.ln.nlbawappsdev2_996"
}
```

### 5.2 Country Profiles (`config/countries/*.json`)

Each file defines one country's settings. 10 countries are supported.

| Code | Name | Currency | Tax Rate | Tax Mode |
|---|---|---|---|---|
| AT | Austria | EUR | 20% | peppol |
| AU | Australia | AUD | 10% | peppol |
| BE | Belgium | EUR | 21% | peppol |
| DK | Denmark | DKK | 25% | peppol |
| GB | United Kingdom | GBP | 20% | peppol |
| IN | India | INR | _(none)_ | india |
| MX | Mexico | MXN | 16% | mexico |
| NL | Netherlands | EUR | 21% | peppol |
| SE | Sweden | SEK | 25% | peppol |
| SG | Singapore | SGD | 9% | peppol |

Example (`config/countries/MX.json`):
```json
{
  "countryCode": "MX",
  "countryName": "Mexico",
  "currency": "MXN",
  "nameFields": {},
  "additionalFields": {
    "taxIdPrefix": "MX",
    "dateFormat": "DD/MM/YYYY",
    "taxRate": "16",
    "taxMode": "mexico"
  }
}
```

Example (`config/countries/IN.json`):
```json
{
  "countryCode": "IN",
  "countryName": "India",
  "currency": "INR",
  "nameFields": {},
  "additionalFields": {
    "taxIdPrefix": "IN",
    "dateFormat": "DD/MM/YYYY",
    "taxMode": "india"
  }
}
```

India has no `taxRate` in `additionalFields`. Tax rates for India come from the base BOD and are not overridden.

### 5.3 Scenario Definitions (`config/scenarios/*.json`)

8 scenarios are defined. Some use `modifications` array entries; others rely on programmatic handlers in `scenario-handlers.ts` (triggered by scenario `id` matching).

| # | Scenario ID | Name | Behavior |
|---|---|---|---|
| 1 | `single-line-invoice` | Invoice with single line | Keeps only 1 InvoiceLine (`set` action, value `"1"`) |
| 2 | `multi-line-invoice` | Invoice with more than 10 lines | Ensures 11 InvoiceLines (`multiply` action, count `11`). Clones first line, updates LineNumber. |
| 3 | `multi-charge-invoice` | Invoice with Multiple Charges | Ensures 2+ InvoiceCharge per line. PEPPOL: line-only (removes header Charge). Mexico: both header and line. `modifications` array is empty; logic is in `ensureMinimumCharges()`. |
| 4 | `multi-allowance-invoice` | Invoice with Multiple Allowances | Ensures 2+ InvoiceAllowance per line + 2+ Allowance at header. `modifications` array is empty; logic is in `ensureMinimumAllowances()`. |
| 5 | `multi-tax-header-invoice` | Invoice with Multiple Taxes at Header | Ensures 3 distinct Tax types at header: IVA (16%), ISR (10%), IEPS (8%). `modifications` array is empty; logic is in `ensureMinimumHeaderTaxes()`. |
| 6 | `header-charge-only-invoice` | Invoice with Charges at Header Only | Removes all line InvoiceCharge, ensures 2+ Charge at header. `modifications` array is empty; logic is in `ensureHeaderChargesOnly()`. |
| 7 | `same-invoice-diff-locations` | Same Invoice Number - Different Locations | Generates 2 BODs with different locations (LOC1, LOC2), zipped together. DisplayID matches BODID (regenerated). |
| 8 | `same-docid-diff-locations` | Same Document ID - Different Locations | Same as #7 but DocumentID text is preserved from the original base BOD. |

Example (`config/scenarios/single-line-invoice.json`):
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

Example (`config/scenarios/multi-charge-invoice.json`):
```json
{
  "id": "multi-charge-invoice",
  "name": "Invoice with Multiple Charges",
  "description": "Produces a BOD with multiple charges at line level and header level. Ensures at least 2 InvoiceCharge elements per line and at least 2 Charge elements at header level.",
  "modifications": []
}
```

### 5.4 Counter Persistence (`config/counters.json`)

Stores the last-used document number per country code. Incremented once per generation. Path is resolved via `__dirname` relative to the compiled source (`dist/engine/document-metadata.js` → `../../config/counters.json`).

```json
{
  "MX": 26,
  "AT": 1,
  "IN": 1
}
```

Resetting: set a country's value to `0`, or delete the entire file. It will be recreated on next generation.

---

## 6. Architecture and Module Responsibilities

### 6.1 Module Map

```
main.ts ──► ModificationController ──► ConfigLoader
         │                          ├── ScenarioRegistry
         │                          ├── XmlService (parse)
         │                          ├── Engine (modify)
         │                          └── FileOutputService (save/zip)
         │
         └── IPC handlers ◄──► preload.ts ◄──► renderer.js (UI)
```

### 6.2 Module Details

#### `src/main.ts` — Electron Main Process

Creates the BrowserWindow (800×600), loads `dist/renderer/index.html`, and registers all IPC handlers. Uses `contextIsolation: true` and `nodeIntegration: false` for security.

#### `src/preload.ts` — Context Bridge

Exposes `window.electronAPI` to the renderer process via `contextBridge.exposeInMainWorld`. Maps each IPC channel to an `ipcRenderer.invoke()` call.

#### `src/renderer/` — Electron UI

Static HTML/CSS/JS (not compiled by TypeScript). Copied to `dist/renderer/` by the build script.

- `index.html`: Semantic HTML with CSP header (`default-src 'self'; script-src 'self'`). Contains dropdowns for ERP, Scenario, Country; text input for Accounting Entity (maxlength 20); Browse button for base BOD file; Modify and Download buttons; status area with `role="status"` and `aria-live="polite"`.
- `renderer.js`: Populates dropdowns from IPC, manages UI state, handles button clicks, resets UI 1.5 seconds after successful download.
- `style.css`: Styling for the application.

#### `src/xml-service.ts` — XML Parse/Serialize

Two functions:
- `parse(xml: string): ParsedBOD` — Parses XML string to preserveOrder JS object. Throws on empty input.
- `serialize(bod: ParsedBOD): string` — Serializes back to XML. Uses a two-pass approach: first builds raw XML without formatting, re-parses with `trimValues: true` to strip whitespace artifacts, then builds with formatting (2-space indent).

Shared parser/builder options ensure round-trip fidelity:
```ts
{
  attributeNamePrefix: "@_",
  ignoreAttributes: false,
  preserveOrder: true,
  textNodeName: "#text",
  cdataPropName: "__cdata",
  commentPropName: "__comment",
  processEntities: true,
}
```

#### `src/config-loader.ts` — ConfigLoader Class

Reads ERP and country profile JSON files from `config/erps/` and `config/countries/`. Gracefully handles missing directories (returns empty arrays) and malformed JSON (skips with console warning). Provides `loadERPs()`, `loadCountries()`, `getERP(id)`, `getCountryProfile(code)`.

#### `src/scenario-registry.ts` — ScenarioRegistry Class

Discovers and loads scenario definitions from `config/scenarios/`. Same graceful error handling as ConfigLoader. Validates that each file has `id`, `name`, `description`, and a `modifications` array where each entry has a valid `xpath` and `action` (one of `set`, `add`, `remove`, `multiply`). Provides `discoverScenarios()` and `getScenario(id)`.

#### `src/modification-controller.ts` — ModificationController Class

Orchestrates the full modification flow. For single-output scenarios: parse → modify → save. For dual-location scenarios (`same-invoice-diff-locations`, `same-docid-diff-locations`): parse → modify × 2 (with LOC1, LOC2) → save both → zip. Handles the download flow via Electron's save dialog.

#### `src/file-output-service.ts` — File Output Service

- `buildFilename(metadata)`: Constructs `{country}-{erp}-{scenario}-{accountingEntity}.xml`
- `save(bod, outputDir, metadata)`: Serializes BOD to XML, writes to output directory, creates directory if needed
- `copyToDestination(source, dest)`: Copies file for download
- `zipFiles(filePaths, zipPath)`: Creates ZIP archive using `archiver` (zlib level 9)

#### `src/bod-modifier-engine.ts` — Backward Compatibility Re-export

Thin re-export of all public functions from `src/engine/index.ts`. Preserves the original import path.

#### `src/engine/index.ts` — Engine Public API

Exports the `modify()` function (the main orchestrator) and re-exports all individual transformation functions. The `modify()` function executes the full modification pipeline in the exact order specified in Section 8.

#### `src/engine/xml-helpers.ts` — XML Tree Helpers

Low-level utilities for navigating and mutating the preserveOrder tree:
- `deepClone<T>(value: T): T` — Uses `structuredClone`
- `getTagName(node)` — Returns the element tag name (ignoring `#text` and `:@`)
- `findByXPath(nodes, xpath)` — Walks the tree following slash-separated path segments
- `findAllByTag(nodes, tagName)` — Depth-first search for all nodes with a given tag
- `setTextContent(node, tag, text)` — Sets or creates `#text` child
- `getChildText(parentChildren, childTag)` — Reads text from a child element
- `setChildText(parentChildren, childTag, value)` — Sets text on all matching children
- `findParentContainer(nodes, segments)` — Navigates to a parent container for `add` operations

#### `src/engine/scenario-actions.ts` — Scenario Modification Actions

Applies the four modification actions from scenario definitions:
- `set`: Keeps only N elements matching the xpath (removes extras)
- `multiply`: Clones the first matching element to reach the target count, updates LineNumber on cloned InvoiceLine nodes
- `remove`: Removes all matching elements
- `add`: Creates a new element at the specified xpath with optional text value

The `applyScenario()` function skips the `?xml` declaration node and applies modifications to the root element's children. If a path is not found at the current level, it searches one level deeper (e.g. inside DataArea).

#### `src/engine/country-overrides.ts` — Country and Entity Overrides

Five public functions:
- `applyCountryProfile(bod, profile)`: Overrides Currency text, `@_currencyID` attributes (recursive walk), CountryCode text, company names (BillToParty/ShipToParty > Name), contact names (Contact > Name)
- `applyAccountingEntity(bod, entity)`: Sets AccountingEntityID and/or AccountingEntity text, plus all `@_accountingEntity` attributes (recursive walk). Creates AccountingEntity in InvoiceHeader if none exists.
- `applyTaxRateOverride(bod, profile)`: If `profile.additionalFields.taxRate` exists, overrides all RateNumeric text values in the entire tree.
- `applyLocation(bod, location)`: Sets LocationID text and all `@_location` attributes.
- `applyLogicalId(bod, logicalId)`: Sets LogicalID text and all `@_lid` attributes.

#### `src/engine/document-metadata.ts` — Document Metadata

Applies unique document IDs, dates, and action codes:
- Reads/increments/persists counter from `config/counters.json`
- Sets BODID text to the formatted ID
- Sets DisplayID text to match BODID
- Sets DocumentID > ID text (unless `skipDocumentIdText` is true for `same-docid-diff-locations`)
- Sets `@_variationID` attribute on DocumentID > ID to `Date.now() + incrementalId`
- Sets DocumentDateTime to today's date in ISO format (`YYYY-MM-DDT00:00:00Z`)
- Sets ActionExpression `@_actionCode` to `"Replace"`

#### `src/engine/scenario-handlers.ts` — Structural Scenario Handlers

Four handlers triggered by scenario ID:
- `ensureMinimumCharges(bod, scenario, profile)`: For `multi-charge-invoice`. Ensures 2+ InvoiceCharge per InvoiceLine. PEPPOL mode: removes header Charge elements. Mexico mode: also ensures 2+ header Charge elements. Uses XML template snippets parsed via fast-xml-parser.
- `ensureMinimumAllowances(bod, scenario)`: For `multi-allowance-invoice`. Ensures 2+ InvoiceAllowance per line + 2+ Allowance at header.
- `ensureMinimumHeaderTaxes(bod, scenario)`: For `multi-tax-header-invoice`. Ensures 3 distinct Tax types at header: IVA (16%), ISR (10%), IEPS (8%).
- `ensureHeaderChargesOnly(bod, scenario)`: For `header-charge-only-invoice`. Removes all InvoiceCharge from lines, ensures 2+ Charge at header.

#### `src/engine/tax-calculator.ts` — Tax Calculation Engine

The `recalculateAmounts(bod, profile)` function dispatches to one of three modes based on `profile.additionalFields.taxMode`:

See Section 9 for detailed tax calculation rules.

---

## 7. Supported ERPs

| ID | Display Name | logicalId Override |
|---|---|---|
| `m3` | M3 | _(none — LogicalID is not overridden)_ |
| `ln` | LN | `lid://infor.ln.nlbawappsdev2_996` |

When an ERP has a `logicalId`, the engine calls `applyLogicalId()` which sets the `LogicalID` text element and all `@_lid` attributes throughout the BOD tree.

---

## 8. Modification Pipeline

The `modify()` function in `src/engine/index.ts` executes transformations in this exact order:

```
1.  deepClone(baseBod)                          — Immutable: never mutate the original
2.  applyScenario(cloned, scenario)             — set/multiply/remove/add lines per scenario.modifications
3.  ensureMinimumCharges(cloned, scenario, profile) — Only if scenario.id === "multi-charge-invoice"
4.  ensureMinimumAllowances(cloned, scenario)   — Only if scenario.id === "multi-allowance-invoice"
5.  ensureMinimumHeaderTaxes(cloned, scenario)  — Only if scenario.id === "multi-tax-header-invoice"
6.  ensureHeaderChargesOnly(cloned, scenario)   — Only if scenario.id === "header-charge-only-invoice"
7.  applyCountryProfile(cloned, profile)        — Currency, currencyID attrs, CountryCode, names
8.  applyTaxRateOverride(cloned, profile)       — Only if country has taxRate in additionalFields
9.  applyAccountingEntity(cloned, accountingEntity) — AccountingEntityID text + accountingEntity attrs
10. applyLogicalId(cloned, logicalId)           — Only if ERP has logicalId (LogicalID text + lid attrs)
11. applyDocumentMetadata(cloned, countryCode, erpId, skipDocumentIdText) — BODID, DisplayID, DocumentID, DocumentDateTime, variationID, ActionExpression
12. recalculateAmounts(cloned, profile)         — PEPPOL/Mexico/India mode based on country taxMode
```

For dual-location scenarios (`same-invoice-diff-locations`, `same-docid-diff-locations`), the controller calls `modify()` once per location, then calls `applyLocation(modifiedBod, loc)` with `"LOC1"` and `"LOC2"` respectively. The `same-docid-diff-locations` scenario passes `skipDocumentIdText = true` to preserve the original DocumentID text.

---

## 9. Tax Calculation Modes

### 9.1 PEPPOL Mode (EN 16931 / Peppol BIS)

Used by: AT, AU, BE, DK, GB, NL, SE, SG (any country where `taxMode` is `"peppol"` or unset).

Rules:
1. Merge duplicate header Tax nodes that share the same rate (EN 16931 requires exactly one TaxSubtotal per VAT rate).
2. For each InvoiceLine: ExtendedAmount is authoritative (read, not recalculated). Recalculate line-level Tax nodes using `basisAmount = extendedAmount`, `taxAmount = basisAmount × (rate / 100)`. Recalculate InvoiceCharge and InvoiceAllowance tax nodes using their own Amount as basis.
3. Group lines by tax rate. For each rate group: `groupTaxableBase = sumExtended + sumLineCharges - sumLineAllowances`.
4. Header charges are allocated per their own Tax rate. Each header Charge/Allowance's amount is added/subtracted from the corresponding rate group's taxable base.
5. For each header Tax node: `basisAmount = groupTaxableBase`, `taxAmount = groupTaxableBase × (rate / 100)`.
6. `totalTaxableAmount = sum of all groupTaxableBases`. `totalAmount = totalTaxableAmount + totalTaxAmount`.
7. Update header fields: ExtendedAmount, SubTotalAmount, TotalAmount, PaymentTerm amounts, BaseCurrencyAmount.

### 9.2 Mexico Mode (CFDI 4.0)

Used by: MX (`taxMode: "mexico"`).

Rules:
1. For each InvoiceLine: ExtendedAmount is authoritative. Recalculate line-level Tax nodes. ISR (withholding) tax amounts are subtracted from line total; IVA and IEPS are additive.
2. `globalTaxableBase = sumLineExtendedAmounts + headerChargesTotal - headerAllowancesTotal`.
3. All header Tax nodes use `globalTaxableBase` as their basis amount.
4. Parallel taxes: IVA and IEPS are additive. ISR is a withholding (subtracted).
5. `totalAmount = globalTaxableBase + additiveTax - withholdingTax`.
6. No VAT grouping by rate.

Tax types for `multi-tax-header-invoice`:
- IVA: 16% (Impuesto al Valor Agregado) — additive
- ISR: 10% (Impuesto Sobre la Renta) — withholding (subtracted)
- IEPS: 8% (Impuesto Especial sobre Produccion y Servicios) — additive

### 9.3 India GST Mode

Used by: IN (`taxMode: "india"`).

Rules:
1. For each InvoiceLine: ExtendedAmount is authoritative. Recalculate line-level Tax nodes. All taxes are additive (no withholding).
2. `taxableValue = sumLineExtendedAmounts + headerChargesTotal - headerAllowancesTotal`.
3. All header Tax nodes use `taxableValue` as their basis amount.
4. Parallel taxes: CGST, SGST, IGST, Cess. All additive.
5. `totalAmount = taxableValue + totalTaxAmount`.
6. No VAT grouping by rate.
7. Tax rates are NOT overridden — they come from the base BOD (India has no `taxRate` in `additionalFields`).

### 9.4 Amount Formatting

All monetary amounts are formatted to exactly 2 decimal places using `Number.toFixed(2)`.

### 9.5 Fields Updated During Recalculation

Line-level fields updated:
- `ExtendedBaseAmount`, `TotalAmount`, `TotalBaseAmount`
- `BaseCurrencyAmount` (by type: ExtendedAmount, TotalAmount)
- `PricingAmount` > `ExtendedUnitBaseAmount`, `ExtendedUnitBaseBaseAmount`, `TotalPretaxAmount`, `TotalPretaxBaseAmount`
- Tax nodes: `BasisAmount`, `BasisBaseAmount`, `Amount`, `BaseAmount`, `ReportAmount`
- Charge/Allowance tax nodes: same as above

Header-level fields updated:
- `ExtendedAmount`, `ExtendedBaseAmount`
- `ExtendedPretaxAmount`, `ExtendedPretaxBaseAmount`
- `SubTotalAmount`, `SubTotalBaseAmount`
- `PreSubunitRoundedTotalAmount`
- `TotalAmount`, `TotalBaseAmount`
- `BaseCurrencyAmount` (by type)
- `PaymentTerm` > `Term` > `Amount`, `BaseAmount`
- Header Tax nodes: `BasisAmount`, `BasisBaseAmount`, `Amount`, `BaseAmount`, `ReportAmount`

---

## 10. Output Specification

### 10.1 Output Filename Format

```
{countryName}-{erpName}-{scenarioName}-{accountingEntity}.xml
```

Example: `Mexico-M3-Invoice with single line-MX_M3.xml`

For dual-location scenarios, each file appends the location to the scenario name:
```
{countryName}-{erpName}-{scenarioName} {location}-{accountingEntity}.xml
```

The two files are then bundled into a ZIP:
```
{countryName}-{erpName}-{scenarioName}-{accountingEntity}.zip
```

### 10.2 Document ID Format

All countries except India:
```
{CC}-{ERP}-{YYYYMMDD}-{NN}
```
Example: `MX-M3-20260422-01`

- `CC`: 2-letter country code (uppercase)
- `ERP`: ERP id (uppercase)
- `YYYYMMDD`: Today's date
- `NN`: Zero-padded incremental counter (per country)

India (GST IRP format, max 16 characters):
```
INV/{YYYYMMDD}/{NN}
```
Example: `INV/20260422/01`

### 10.3 Document Fields Set

| Field | Value |
|---|---|
| BODID | Formatted document ID |
| DisplayID | Same as BODID |
| DocumentID > ID | Formatted document ID (unless `skipDocumentIdText` is true) |
| DocumentID > ID `@_variationID` | `Date.now() + incrementalId` |
| DocumentDateTime | Today's date as `YYYY-MM-DDT00:00:00Z` |
| ActionExpression `@_actionCode` | `"Replace"` |

### 10.4 Output Directory

All files are written to the `output/` directory at the project root. The directory is created automatically if it does not exist.

---

## 11. IPC Interface (Electron)

All IPC communication uses Electron's `ipcMain.handle` / `ipcRenderer.invoke` pattern (async request-response). Context isolation is enabled; the renderer accesses IPC only through `window.electronAPI` exposed by the preload script.

| Channel | Direction | Parameters | Return Type |
|---|---|---|---|
| `getAvailableERPs` | renderer → main | _(none)_ | `ERPConfig[]` |
| `getAvailableScenarios` | renderer → main | _(none)_ | `ScenarioDefinition[]` |
| `getAvailableCountries` | renderer → main | _(none)_ | `CountryProfile[]` |
| `executeModification` | renderer → main | `erpId: string, scenarioId: string, countryCode: string, accountingEntity: string, baseBodPath: string` | `ModificationResult` |
| `browseBaseBod` | renderer → main | _(none)_ | `{ cancelled: boolean, filePath?: string }` |
| `downloadOutputFile` | renderer → main | `sourcePath: string` | `DownloadResult` |

### Preload API Surface

```ts
window.electronAPI = {
  getAvailableERPs: () => ipcRenderer.invoke("getAvailableERPs"),
  getAvailableScenarios: () => ipcRenderer.invoke("getAvailableScenarios"),
  getAvailableCountries: () => ipcRenderer.invoke("getAvailableCountries"),
  executeModification: (erpId, scenarioId, countryCode, accountingEntity, baseBodPath) =>
    ipcRenderer.invoke("executeModification", erpId, scenarioId, countryCode, accountingEntity, baseBodPath),
  browseBaseBod: () => ipcRenderer.invoke("browseBaseBod"),
  downloadOutputFile: (sourcePath) => ipcRenderer.invoke("downloadOutputFile", sourcePath),
};
```

---

## 12. UI Specification

### 12.1 Window

- Size: 800 × 600 pixels
- Title: "BOD Test Data Generator"
- Content Security Policy: `default-src 'self'; script-src 'self'`

### 12.2 Controls

| Element | Type | Behavior |
|---|---|---|
| ERP dropdown | `<select>` | Populated from `getAvailableERPs`. Default: `"-- Select ERP --"`. Changing resets file selection. |
| Scenario dropdown | `<select>` | Populated from `getAvailableScenarios`. Default: `"-- Select Scenario --"`. |
| Country dropdown | `<select>` | Populated from `getAvailableCountries`. Default: `"-- Select Country --"`. Changing resets file selection. |
| Accounting Entity | `<input type="text">` | Max 20 characters. Placeholder: `"Enter Accounting Entity"`. |
| Upload hint | `<div>` | Shows `"Select ERP and Country first"` until both are selected. Then shows warning: `"⚠ To avoid data inconsistency, ensure the BOD file is from {ERP} for {Country}"`. |
| Browse button | `<button>` | Disabled until ERP and Country are selected. Opens native file dialog filtered to `.xml` files. |
| Selected file name | `<span>` | Shows `"No file selected"` or the filename (not full path). |
| Modify button | `<button>` | Disabled until ALL fields are filled AND a file is selected. Triggers `executeModification`. |
| Download button | `<button>` | Disabled until a successful modification. Opens native save dialog. |
| Status area | `<div>` | Shows success/error messages. Has `role="status"` and `aria-live="polite"` for accessibility. |

### 12.3 UI Flow

1. User selects ERP, Scenario, Country, enters Accounting Entity.
2. Browse button becomes enabled after ERP + Country are selected.
3. User browses and selects a base BOD XML file.
4. Modify button becomes enabled when all 5 inputs are provided.
5. User clicks Modify → status shows success message with output path, Download button enables.
6. User clicks Download → native save dialog → file copied to chosen location.
7. After successful download, UI resets all fields after a 1.5-second delay.

### 12.4 State Reset Rules

- Changing ERP or Country resets the file selection (path and displayed name).
- Successful download triggers a full UI reset after 1500ms: all dropdowns to default, text input cleared, file selection cleared, Download button disabled, Browse button disabled, status cleared.

---

## 13. Build, Run, and Test

### 13.1 Prerequisites

- Node.js (compatible with ES2020)
- npm

### 13.2 Install

```bash
npm install
```

### 13.3 Build

```bash
npm run build
```

This runs two steps:
1. `tsc` — Compiles TypeScript from `src/` to `dist/` (excluding `*.test.ts` files)
2. `node scripts/copy-renderer.js` — Copies `src/renderer/*` (HTML, CSS, JS) to `dist/renderer/`

The `scripts/copy-renderer.js` script:
```js
const fs = require("fs");
const path = require("path");
const src = path.join(__dirname, "..", "src", "renderer");
const dest = path.join(__dirname, "..", "dist", "renderer");
fs.mkdirSync(dest, { recursive: true });
for (const file of fs.readdirSync(src)) {
  fs.copyFileSync(path.join(src, file), path.join(dest, file));
}
```

### 13.4 Run

```bash
npm start
```

This runs `electron .` which loads `dist/main.js` (the compiled Electron main process).

### 13.5 Test

```bash
npm test
```

This runs `vitest --run` (single execution, no watch mode). 57 tests total across 6 test files:

| Test File | Tests | Coverage |
|---|---|---|
| `src/xml-service.test.ts` | 6 | Parse, serialize, round-trip, namespaces |
| `src/config-loader.test.ts` | 12 | Load ERPs, countries, missing dirs, malformed JSON |
| `src/scenario-registry.test.ts` | 11 | Discover, load, validate scenarios |
| `src/bod-modifier-engine.test.ts` | 10 | Scenario actions, country profile, modify pipeline |
| `src/file-output-service.test.ts` | 8 | Filename construction, save, overwrite, copy |
| `src/modification-controller.test.ts` | 10 | Execute flow, errors, overwrite handling |

Watch mode (for development):
```bash
npm run test:watch
```

---

## Appendix A: Adding a New Country

1. Create `config/countries/{CC}.json` where `{CC}` is the ISO 3166-1 alpha-2 code.
2. Populate with the required fields:
   ```json
   {
     "countryCode": "FR",
     "countryName": "France",
     "currency": "EUR",
     "nameFields": {},
     "additionalFields": {
       "taxRate": "20",
       "taxMode": "peppol"
     }
   }
   ```
3. Set `taxMode` to `"peppol"`, `"mexico"`, or `"india"`.
4. Omit `taxRate` if tax rates should come from the base BOD (as with India).
5. Restart the application. The new country appears in the dropdown automatically.

## Appendix B: Adding a New ERP

1. Create `config/erps/{id}.json`.
2. Populate:
   ```json
   {
     "id": "sap",
     "name": "SAP",
     "logicalId": "lid://example.sap.instance"
   }
   ```
3. Omit `logicalId` if the ERP does not require LogicalID override.
4. Restart the application.

## Appendix C: Adding a New Scenario

1. Create `config/scenarios/{id}.json`.
2. Populate with `id`, `name`, `description`, and `modifications` array.
3. For scenarios that need programmatic structural changes (like ensuring minimum charges), add a handler function in `src/engine/scenario-handlers.ts` keyed on the scenario `id`, and call it from the pipeline in `src/engine/index.ts`.
4. Restart the application.

## Appendix D: Error Handling

| Layer | Behavior |
|---|---|
| ConfigLoader | Missing directory → empty array. Malformed JSON → skip file with console warning. |
| ScenarioRegistry | Same as ConfigLoader. Invalid modification shape → skip file. |
| XmlService | Empty input → throws `Error("XML input must not be empty")`. Null parse result → throws. |
| ModificationController | Missing base BOD → `{ success: false, error: "Please upload a Base BOD file." }`. Missing scenario/country → error with ID. All exceptions caught and returned as `ModificationResult.error`. |
| FileOutputService | Directory creation failures, write failures → returned in `SaveResult.error`. |
| Counter persistence | Read/write failures → best-effort (silently continues with counter value). |
| Renderer | IPC errors → displayed in status area. |
