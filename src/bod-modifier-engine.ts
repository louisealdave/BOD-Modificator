import * as fs from "fs";
import * as path from "path";
import type {
  ParsedBOD,
  ScenarioDefinition,
  ScenarioModification,
  CountryProfile,
} from "./types";

/**
 * BOD Modifier Engine
 *
 * Works with fast-xml-parser's preserveOrder format where the parsed BOD
 * is an array of node objects. Each node has a tag-name key whose value is
 * an array of children, and an optional `:@` key for attributes.
 * Text content lives in `{ "#text": "..." }` child nodes.
 */

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type PreserveOrderNode = Record<string, unknown>;

/** Deep-clone a value using structured clone. */
function deepClone<T>(value: T): T {
  return structuredClone(value);
}

/**
 * Return the element tag name of a preserveOrder node (ignoring #text and :@).
 */
function getTagName(node: PreserveOrderNode): string | undefined {
  for (const key of Object.keys(node)) {
    if (key !== "#text" && key !== ":@") return key;
  }
  return undefined;
}

/**
 * Walk the preserveOrder tree following an xpath like "Invoice/InvoiceLine".
 * Returns an object with:
 *   - `parent`: the children array that contains the matched elements
 *   - `matches`: the matched node objects
 *   - `tagName`: the final segment of the xpath
 *
 * The xpath segments are matched against tag names at each level.
 */
function findByXPath(
  nodes: PreserveOrderNode[],
  xpath: string,
): { parent: PreserveOrderNode[]; matches: PreserveOrderNode[]; tagName: string } | null {
  const segments = xpath.split("/");
  let current: PreserveOrderNode[] = nodes;

  // Navigate to the parent level (all segments except the last)
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i];
    const found = current.find((n) => getTagName(n) === seg);
    if (!found) return null;
    current = found[seg] as PreserveOrderNode[];
    if (!Array.isArray(current)) return null;
  }

  const tagName = segments[segments.length - 1];
  const matches = current.filter((n) => getTagName(n) === tagName);
  if (matches.length === 0) return null;

  return { parent: current, matches, tagName };
}

/**
 * Search the entire preserveOrder tree (depth-first) for all nodes
 * whose tag name matches `tagName`. Returns an array of
 * `{ parent, node }` pairs so callers can mutate in-place.
 */
function findAllByTag(
  nodes: PreserveOrderNode[],
  tagName: string,
): Array<{ parent: PreserveOrderNode[]; node: PreserveOrderNode }> {
  const results: Array<{ parent: PreserveOrderNode[]; node: PreserveOrderNode }> = [];

  function walk(arr: PreserveOrderNode[]) {
    for (const node of arr) {
      const tag = getTagName(node);
      if (tag === tagName) {
        results.push({ parent: arr, node });
      }
      // Recurse into children
      if (tag && Array.isArray(node[tag])) {
        walk(node[tag] as PreserveOrderNode[]);
      }
    }
  }

  walk(nodes);
  return results;
}

/**
 * Set the text content of a preserveOrder node.
 */
function setTextContent(node: PreserveOrderNode, tag: string, text: string): void {
  const children = node[tag] as PreserveOrderNode[];
  if (!Array.isArray(children)) return;
  const textNode = children.find((c) => "#text" in c && Object.keys(c).length === 1);
  if (textNode) {
    textNode["#text"] = text;
  } else {
    children.push({ "#text": text });
  }
}

// ---------------------------------------------------------------------------
// Modification actions
// ---------------------------------------------------------------------------

function applySet(
  nodes: PreserveOrderNode[],
  mod: ScenarioModification,
): void {
  const result = findByXPath(nodes, mod.xpath);
  if (!result) return;

  const count = typeof mod.value === "string" ? parseInt(mod.value, 10) : (mod.value ?? 1);
  const { parent, matches, tagName } = result;

  if (isNaN(count) || count < 0) return;

  // Keep only `count` elements of this tag, remove the rest
  const kept: PreserveOrderNode[] = [];
  let seen = 0;
  const toRemove = new Set<PreserveOrderNode>();

  for (const m of matches) {
    seen++;
    if (seen > count) {
      toRemove.add(m);
    } else {
      kept.push(m);
    }
  }

  // Remove excess from parent
  for (let i = parent.length - 1; i >= 0; i--) {
    if (toRemove.has(parent[i])) {
      parent.splice(i, 1);
    }
  }
}

function applyMultiply(
  nodes: PreserveOrderNode[],
  mod: ScenarioModification,
): void {
  const result = findByXPath(nodes, mod.xpath);
  if (!result) return;

  const targetCount = mod.count ?? 1;
  const { parent, matches, tagName } = result;
  const currentCount = matches.length;

  if (targetCount <= currentCount) return;

  // Find the index of the last matching element to insert after it
  let lastIndex = -1;
  for (let i = 0; i < parent.length; i++) {
    if (getTagName(parent[i]) === tagName) {
      lastIndex = i;
    }
  }

  // Clone the first match as template for new elements
  const template = matches[0];
  const toAdd = targetCount - currentCount;

  for (let i = 0; i < toAdd; i++) {
    const clone = deepClone(template);
    // Update LineNumber if present
    updateLineNumber(clone, tagName, currentCount + i + 1);
    parent.splice(lastIndex + 1 + i, 0, clone);
  }
}

/**
 * Update the LineNumber text in a cloned InvoiceLine node.
 */
function updateLineNumber(
  node: PreserveOrderNode,
  tagName: string,
  lineNum: number,
): void {
  const children = node[tagName] as PreserveOrderNode[] | undefined;
  if (!Array.isArray(children)) return;

  for (const child of children) {
    if (getTagName(child) === "LineNumber") {
      setTextContent(child, "LineNumber", String(lineNum));
      return;
    }
  }
}

function applyRemove(
  nodes: PreserveOrderNode[],
  mod: ScenarioModification,
): void {
  const result = findByXPath(nodes, mod.xpath);
  if (!result) return;

  const { parent, matches } = result;
  const toRemove = new Set(matches);

  for (let i = parent.length - 1; i >= 0; i--) {
    if (toRemove.has(parent[i])) {
      parent.splice(i, 1);
    }
  }
}

function applyAdd(
  nodes: PreserveOrderNode[],
  mod: ScenarioModification,
): void {
  const segments = mod.xpath.split("/");
  const newTagName = segments[segments.length - 1];
  const parentPath = segments.slice(0, -1);

  // Find the parent container by navigating the xpath parent segments.
  // Uses the same deep-search strategy as other actions.
  const parentContainer = findParentContainer(nodes, parentPath);
  if (!parentContainer) return;

  // Create the new element
  const newNode: PreserveOrderNode = {
    [newTagName]: [{ "#text": mod.value != null ? String(mod.value) : "" }],
  };
  parentContainer.push(newNode);
}

/**
 * Navigate to a parent container following path segments, searching
 * deeper into the tree if a direct match isn't found at the current level.
 */
function findParentContainer(
  nodes: PreserveOrderNode[],
  segments: string[],
): PreserveOrderNode[] | null {
  if (segments.length === 0) return nodes;

  let current: PreserveOrderNode[] = nodes;

  for (const seg of segments) {
    // Try direct match first
    let found = current.find((n) => getTagName(n) === seg);

    // If not found, search one level deeper
    if (!found) {
      for (const node of current) {
        const tag = getTagName(node);
        if (tag && Array.isArray(node[tag])) {
          found = (node[tag] as PreserveOrderNode[]).find(
            (n) => getTagName(n) === seg,
          );
          if (found) break;
        }
      }
    }

    if (!found) return null;
    current = found[seg] as PreserveOrderNode[];
    if (!Array.isArray(current)) return null;
  }

  return current;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Apply scenario modifications to a parsed BOD (mutates in place).
 */
export function applyScenario(
  bod: ParsedBOD,
  scenario: ScenarioDefinition,
): ParsedBOD {
  const nodes = bod as unknown as PreserveOrderNode[];
  if (!Array.isArray(nodes)) return bod;

  // Find the root element (skip ?xml declaration)
  let rootChildren: PreserveOrderNode[] = nodes;
  for (const node of nodes) {
    const tag = getTagName(node);
    if (tag && tag !== "?xml") {
      rootChildren = node[tag] as PreserveOrderNode[];
      break;
    }
  }

  // Navigate into DataArea for Invoice-level xpaths
  for (const mod of scenario.modifications) {
    // The xpath "Invoice/InvoiceLine" means we need to look inside DataArea
    applyModification(rootChildren, mod);
  }

  return bod;
}

function applyModification(
  nodes: PreserveOrderNode[],
  mod: ScenarioModification,
): void {
  // First try direct match at this level
  let result = findByXPath(nodes, mod.xpath);

  // If not found, search deeper — look inside DataArea, etc.
  if (!result) {
    const segments = mod.xpath.split("/");
    const firstSeg = segments[0];

    // Try to find the first segment anywhere in the tree
    for (const node of nodes) {
      const tag = getTagName(node);
      if (tag) {
        const children = node[tag] as PreserveOrderNode[];
        if (Array.isArray(children)) {
          result = findByXPath(children, mod.xpath);
          if (result) {
            nodes = children;
            break;
          }
        }
      }
    }
  }

  if (!result && mod.action !== "add") return;

  switch (mod.action) {
    case "set":
      applySet(nodes, mod);
      break;
    case "multiply":
      applyMultiply(nodes, mod);
      break;
    case "remove":
      applyRemove(nodes, mod);
      break;
    case "add":
      applyAdd(nodes, mod);
      break;
  }
}

/**
 * Apply country profile overrides to a parsed BOD (mutates in place).
 * Overrides currency fields, name fields, and CountryCode elements.
 */
export function applyCountryProfile(
  bod: ParsedBOD,
  profile: CountryProfile,
): ParsedBOD {
  const nodes = bod as unknown as PreserveOrderNode[];
  if (!Array.isArray(nodes)) return bod;

  // Override Currency text elements
  const currencyNodes = findAllByTag(nodes, "Currency");
  for (const { node } of currencyNodes) {
    setTextContent(node, "Currency", profile.currency);
  }

  // Override currencyID attributes on elements like TotalAmount, TaxAmount, UnitPrice, ExtendedAmount
  overrideCurrencyAttributes(nodes, profile.currency);

  // Override all CountryCode text elements with the profile's country code
  const countryCodeNodes = findAllByTag(nodes, "CountryCode");
  for (const { node } of countryCodeNodes) {
    setTextContent(node, "CountryCode", profile.countryCode);
  }

  // Override name fields from the profile
  if (profile.nameFields.companyName) {
    overrideCompanyNames(nodes, profile.nameFields.companyName);
  }
  if (profile.nameFields.contactName) {
    overrideContactNames(nodes, profile.nameFields.contactName);
  }

  return bod;
}

/**
 * Walk the tree and update any `:@` with `@_currencyID` to the new currency.
 */
function overrideCurrencyAttributes(
  nodes: PreserveOrderNode[],
  currency: string,
): void {
  for (const node of nodes) {
    const attrs = node[":@"] as Record<string, string> | undefined;
    if (attrs && "@_currencyID" in attrs) {
      attrs["@_currencyID"] = currency;
    }
    const tag = getTagName(node);
    if (tag && Array.isArray(node[tag])) {
      overrideCurrencyAttributes(node[tag] as PreserveOrderNode[], currency);
    }
  }
}

/**
 * Override company Name elements (direct children of BillToParty, ShipToParty).
 */
function overrideCompanyNames(
  nodes: PreserveOrderNode[],
  companyName: string,
): void {
  const partyTags = ["BillToParty", "ShipToParty"];
  for (const partyTag of partyTags) {
    const parties = findAllByTag(nodes, partyTag);
    for (const { node } of parties) {
      const children = node[partyTag] as PreserveOrderNode[];
      if (!Array.isArray(children)) continue;
      for (const child of children) {
        if (getTagName(child) === "Name") {
          setTextContent(child, "Name", companyName);
        }
      }
    }
  }
}

/**
 * Override contact Name elements (children of Contact elements).
 */
function overrideContactNames(
  nodes: PreserveOrderNode[],
  contactName: string,
): void {
  const contacts = findAllByTag(nodes, "Contact");
  for (const { node } of contacts) {
    const children = node["Contact"] as PreserveOrderNode[];
    if (!Array.isArray(children)) continue;
    for (const child of children) {
      if (getTagName(child) === "Name") {
        setTextContent(child, "Name", contactName);
      }
    }
  }
}

/**
 * Apply an accounting entity value to a parsed BOD (mutates in place).
 * Handles both `AccountingEntity` (SAP-style) and `AccountingEntityID` (M3-style) elements.
 * Also updates `accountingEntity` attributes on `ID` elements throughout the tree.
 */
export function applyAccountingEntity(
  bod: ParsedBOD,
  accountingEntity: string,
): ParsedBOD {
  const nodes = bod as unknown as PreserveOrderNode[];
  if (!Array.isArray(nodes)) return bod;

  let found = false;

  // Try AccountingEntityID first (M3 BODs have this under Sync)
  const entityIdNodes = findAllByTag(nodes, "AccountingEntityID");
  if (entityIdNodes.length > 0) {
    for (const { node } of entityIdNodes) {
      setTextContent(node, "AccountingEntityID", accountingEntity);
    }
    found = true;
  }

  // Also try AccountingEntity (SAP-style)
  const entityNodes = findAllByTag(nodes, "AccountingEntity");
  if (entityNodes.length > 0) {
    for (const { node } of entityNodes) {
      setTextContent(node, "AccountingEntity", accountingEntity);
    }
    found = true;
  }

  // Update accountingEntity attributes on ID elements throughout the tree
  overrideAccountingEntityAttributes(nodes, accountingEntity);

  if (found) return bod;

  // No existing element — create one inside InvoiceHeader
  const invoiceHeaders = findAllByTag(nodes, "InvoiceHeader");
  if (invoiceHeaders.length > 0) {
    const headerNode = invoiceHeaders[0].node;
    const headerChildren = headerNode["InvoiceHeader"] as PreserveOrderNode[];
    if (Array.isArray(headerChildren)) {
      headerChildren.push({
        AccountingEntity: [{ "#text": accountingEntity }],
      });
    }
  }

  return bod;
}

/**
 * Walk the tree and update any `:@` with `@_accountingEntity` to the new value.
 */
function overrideAccountingEntityAttributes(
  nodes: PreserveOrderNode[],
  accountingEntity: string,
): void {
  for (const node of nodes) {
    const attrs = node[":@"] as Record<string, string> | undefined;
    if (attrs && "@_accountingEntity" in attrs) {
      attrs["@_accountingEntity"] = accountingEntity;
    }
    const tag = getTagName(node);
    if (tag && Array.isArray(node[tag])) {
      overrideAccountingEntityAttributes(node[tag] as PreserveOrderNode[], accountingEntity);
    }
  }
}

/**
 * Counter file path for persisting incremental IDs per country.
 * Uses __dirname to resolve relative to the compiled source, ensuring
 * it works regardless of Electron's working directory.
 */
const COUNTER_FILE = path.resolve(__dirname, "..", "config", "counters.json");

/**
 * Read the current counter for a country, increment it, save, and return the new value.
 */
function getNextCounterId(countryCode: string): number {
  let counters: Record<string, number> = {};
  try {
    if (fs.existsSync(COUNTER_FILE)) {
      counters = JSON.parse(fs.readFileSync(COUNTER_FILE, "utf-8"));
    }
  } catch {
    counters = {};
  }
  const next = (counters[countryCode] ?? 0) + 1;
  counters[countryCode] = next;
  try {
    const dir = path.dirname(COUNTER_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(COUNTER_FILE, JSON.stringify(counters, null, 2), "utf-8");
  } catch {
    // best-effort persist
  }
  return next;
}

/**
 * Apply document metadata to a parsed BOD (mutates in place).
 * Sets BODID, DocumentID > ID, DocumentDateTime, variationID, and ActionExpression actionCode.
 * The incremental ID persists per country across generations.
 */
export function applyDocumentMetadata(
  bod: ParsedBOD,
  countryCode: string,
  erpId: string,
  skipDocumentIdText: boolean = false,
): ParsedBOD {
  const nodes = bod as unknown as PreserveOrderNode[];
  if (!Array.isArray(nodes)) return bod;

  const today = new Date();
  const yyyy = today.getFullYear().toString();
  const mm = String(today.getMonth() + 1).padStart(2, "0");
  const dd = String(today.getDate()).padStart(2, "0");
  const dateToday = `${yyyy}${mm}${dd}`;
  const isoDate = `${yyyy}-${mm}-${dd}T00:00:00Z`;

  let incrementalId = getNextCounterId(countryCode);

  const formatId = () => {
    const id = String(incrementalId).padStart(2, "0");
    if (countryCode === "IN") {
      // India GST IRP: max 16 chars, A-Z 0-9 / - _ only, no country code
      // Format: INV/YYYYMMDD/NN (16 chars max)
      return `INV/${dateToday}/${id}`;
    }
    return `${countryCode}-${erpId.toUpperCase()}-${dateToday}-${id}`;
  };

  // Set BODID in ApplicationArea
  const mainId = formatId();
  const bodIdNodes = findAllByTag(nodes, "BODID");
  for (const { node } of bodIdNodes) {
    setTextContent(node, "BODID", mainId);
  }

  // Set DisplayID to match BODID
  const displayIdNodes = findAllByTag(nodes, "DisplayID");
  for (const { node } of displayIdNodes) {
    setTextContent(node, "DisplayID", mainId);
  }

  // Set DocumentID > ID text and variationID attribute
  const documentIdNodes = findAllByTag(nodes, "DocumentID");
  for (const { node } of documentIdNodes) {
    const children = node["DocumentID"] as PreserveOrderNode[];
    if (!Array.isArray(children)) continue;
    for (const child of children) {
      if (getTagName(child) === "ID") {
        if (!skipDocumentIdText) {
          setTextContent(child, "ID", formatId());
        }
        // Always update variationID attribute
        const attrs = child[":@"] as Record<string, string> | undefined;
        if (attrs) {
          attrs["@_variationID"] = String(Date.now() + incrementalId);
        }
        incrementalId++;
      }
    }
  }

  // Set DocumentDateTime to today's ISO date
  const docDateTimeNodes = findAllByTag(nodes, "DocumentDateTime");
  for (const { node } of docDateTimeNodes) {
    setTextContent(node, "DocumentDateTime", isoDate);
  }

  // Set ActionExpression actionCode attribute to "Replace"
  const actionExprNodes = findAllByTag(nodes, "ActionExpression");
  for (const { node } of actionExprNodes) {
    const attrs = node[":@"] as Record<string, string> | undefined;
    if (attrs) {
      attrs["@_actionCode"] = "Replace";
    }
  }

  return bod;
}

/**
 * Get the text content of a child element by tag name within a parent node.
 */
function getChildText(parentChildren: PreserveOrderNode[], childTag: string): string | undefined {
  for (const child of parentChildren) {
    if (getTagName(child) === childTag) {
      const inner = child[childTag] as PreserveOrderNode[];
      if (!Array.isArray(inner)) continue;
      const textNode = inner.find((c) => "#text" in c);
      if (textNode) return String(textNode["#text"]);
    }
  }
  return undefined;
}

/**
 * Set the text of a child element by tag name. If multiple exist, sets all.
 */
function setChildText(parentChildren: PreserveOrderNode[], childTag: string, value: string): void {
  for (const child of parentChildren) {
    if (getTagName(child) === childTag) {
      setTextContent(child, childTag, value);
    }
  }
}

/**
 * Format a number to 2 decimal places.
 */
function fmt(n: number): string {
  return n.toFixed(2);
}

/**
 * Extract the tax rate from a Tax node's Calculation/RateNumeric.
 */
function getTaxRate(taxChildren: PreserveOrderNode[]): number {
  let rate = 0;
  const calcs = findAllByTag(taxChildren, "Calculation");
  for (const { node: calcNode } of calcs) {
    const calcChildren = calcNode["Calculation"] as PreserveOrderNode[];
    if (!Array.isArray(calcChildren)) continue;
    const rateStr = getChildText(calcChildren, "RateNumeric");
    if (rateStr) rate = parseFloat(rateStr);
  }
  return rate;
}

/**
 * Recalculate tax fields within a Tax node given a basis amount and rate.
 */
function recalcTaxNode(taxChildren: PreserveOrderNode[], basisAmount: number, rate: number): number {
  const taxAmount = parseFloat((basisAmount * (rate / 100)).toFixed(2));
  setChildText(taxChildren, "BasisAmount", fmt(basisAmount));
  setChildText(taxChildren, "BasisBaseAmount", fmt(basisAmount));
  setChildText(taxChildren, "Amount", fmt(taxAmount));
  setChildText(taxChildren, "BaseAmount", fmt(taxAmount));
  const reportAmts = findAllByTag(taxChildren, "ReportAmount");
  for (const { node: ra } of reportAmts) {
    setTextContent(ra, "ReportAmount", fmt(taxAmount));
  }
  return taxAmount;
}

/**
 * Recalculate charge tax amounts for a list of charge nodes (InvoiceCharge or Charge).
 * For each charge: Tax Amount = Charge Amount × charge tax rate.
 * Returns { chargesTotal, chargesTaxTotal }.
 */
function recalcCharges(
  parentChildren: PreserveOrderNode[],
  chargeTag: string,
): { chargesTotal: number; chargesTaxTotal: number } {
  let chargesTotal = 0;
  let chargesTaxTotal = 0;

  for (const child of parentChildren) {
    if (getTagName(child) !== chargeTag) continue;
    const chargeChildren = child[chargeTag] as PreserveOrderNode[];
    if (!Array.isArray(chargeChildren)) continue;

    const chargeAmtStr = getChildText(chargeChildren, "Amount");
    const chargeAmt = chargeAmtStr ? parseFloat(chargeAmtStr) : 0;
    chargesTotal += chargeAmt;

    // Recalculate each Tax within this charge
    const chargeTaxes = findAllByTag(chargeChildren, "Tax");
    for (const { node: taxNode } of chargeTaxes) {
      const taxChildren = taxNode["Tax"] as PreserveOrderNode[];
      if (!Array.isArray(taxChildren)) continue;
      const rate = getTaxRate(taxChildren);
      const taxAmt = recalcTaxNode(taxChildren, chargeAmt, rate);
      chargesTaxTotal += taxAmt;
    }
  }

  return { chargesTotal, chargesTaxTotal };
}

/**
 * Get the tax type attribute from a Tax node (e.g. "IVA", "ISR", "IEPS", "VAT").
 */
function getTaxType(taxNode: PreserveOrderNode): string {
  const attrs = taxNode[":@"] as Record<string, string> | undefined;
  return attrs?.["@_type"] ?? "";
}

/**
 * Check if a Tax node represents an ISR withholding (subtracted from total).
 */
function isWithholdingTax(taxNode: PreserveOrderNode): boolean {
  const type = getTaxType(taxNode);
  return type.toUpperCase().includes("ISR");
}

/**
 * Read the ExtendedAmount from a line's children. Returns the parsed value or 0.
 */
function getLineExtendedAmount(lineChildren: PreserveOrderNode[]): number {
  const str = getChildText(lineChildren, "ExtendedAmount");
  return str ? parseFloat(str) : 0;
}

/**
 * Get the first tax rate from a line's direct Tax children.
 */
function getLineTaxRate(lineChildren: PreserveOrderNode[]): number {
  for (const child of lineChildren) {
    if (getTagName(child) !== "Tax") continue;
    const taxChildren = child["Tax"] as PreserveOrderNode[];
    if (!Array.isArray(taxChildren)) continue;
    return getTaxRate(taxChildren);
  }
  return 0;
}

/**
 * Common: update line PricingAmount, BaseCurrencyAmount, and TotalAmount fields.
 */
function updateLineCommonFields(
  lineChildren: PreserveOrderNode[],
  extendedAmount: number,
  lineItemTax: number,
): void {
  const lineTotalAmount = parseFloat((extendedAmount + lineItemTax).toFixed(2));

  setChildText(lineChildren, "ExtendedBaseAmount", fmt(extendedAmount));
  setChildText(lineChildren, "TotalAmount", fmt(lineTotalAmount));
  setChildText(lineChildren, "TotalBaseAmount", fmt(lineTotalAmount));

  updateBaseCurrencyAmounts(lineChildren, extendedAmount, lineTotalAmount);

  const pricingNodes = findAllByTag(lineChildren, "PricingAmount");
  for (const { node: pn } of pricingNodes) {
    const pc = pn["PricingAmount"] as PreserveOrderNode[];
    if (!Array.isArray(pc)) continue;
    setChildText(pc, "ExtendedUnitBaseAmount", fmt(extendedAmount));
    setChildText(pc, "ExtendedUnitBaseBaseAmount", fmt(extendedAmount));
    setChildText(pc, "TotalPretaxAmount", fmt(extendedAmount));
    setChildText(pc, "TotalPretaxBaseAmount", fmt(extendedAmount));
  }
}

/**
 * Common: update header common fields (ExtendedPretaxAmount, SubTotalAmount,
 * PaymentTerm, BaseCurrencyAmount, etc.).
 */
function updateHeaderCommonFields(
  hc: PreserveOrderNode[],
  sumLineExtendedAmounts: number,
  taxableAmount: number,
  totalAmount: number,
): void {
  setChildText(hc, "ExtendedAmount", fmt(sumLineExtendedAmounts));
  setChildText(hc, "ExtendedBaseAmount", fmt(sumLineExtendedAmounts));
  setChildText(hc, "ExtendedPretaxAmount", fmt(taxableAmount));
  setChildText(hc, "ExtendedPretaxBaseAmount", fmt(taxableAmount));
  setChildText(hc, "SubTotalAmount", fmt(taxableAmount));
  setChildText(hc, "SubTotalBaseAmount", fmt(taxableAmount));
  setChildText(hc, "PreSubunitRoundedTotalAmount", fmt(totalAmount));
  setChildText(hc, "TotalAmount", fmt(totalAmount));
  setChildText(hc, "TotalBaseAmount", fmt(totalAmount));

  updateBaseCurrencyAmounts(hc, sumLineExtendedAmounts, totalAmount);

  const paymentTerms = findAllByTag(hc, "PaymentTerm");
  for (const { node: ptNode } of paymentTerms) {
    const ptChildren = ptNode["PaymentTerm"] as PreserveOrderNode[];
    if (!Array.isArray(ptChildren)) continue;
    const terms = findAllByTag(ptChildren, "Term");
    for (const { node: termNode } of terms) {
      const termChildren = termNode["Term"] as PreserveOrderNode[];
      if (!Array.isArray(termChildren)) continue;
      setChildText(termChildren, "Amount", fmt(totalAmount));
      setChildText(termChildren, "BaseAmount", fmt(totalAmount));
    }
  }
}

// ---------------------------------------------------------------------------
// PEPPOL MODE (EN 16931)
// ---------------------------------------------------------------------------

/**
 * Merge duplicate header Tax nodes that share the same rate.
 * EN 16931 requires exactly one TaxSubtotal per VAT rate.
 * Keeps the first Tax node for each rate and removes duplicates.
 */
function mergeHeaderTaxNodes(nodes: PreserveOrderNode[]): void {
  const invoiceHeaders = findAllByTag(nodes, "InvoiceHeader");
  for (const { node } of invoiceHeaders) {
    const hc = node["InvoiceHeader"] as PreserveOrderNode[];
    if (!Array.isArray(hc)) continue;

    const seenRates = new Map<number, number>(); // rate → index of first Tax node
    const toRemove: number[] = [];

    for (let i = 0; i < hc.length; i++) {
      if (getTagName(hc[i]) !== "Tax") continue;
      const taxChildren = hc[i]["Tax"] as PreserveOrderNode[];
      if (!Array.isArray(taxChildren)) continue;
      const rate = getTaxRate(taxChildren);

      if (seenRates.has(rate)) {
        // Duplicate — mark for removal
        toRemove.push(i);
      } else {
        seenRates.set(rate, i);
      }
    }

    // Remove duplicates in reverse order to preserve indices
    for (let i = toRemove.length - 1; i >= 0; i--) {
      hc.splice(toRemove[i], 1);
    }
  }
}

/**
 * PEPPOL mode recalculation:
 * - Merge duplicate header Tax nodes (one per rate)
 * - Line ExtendedAmount is authoritative (not recalculated from Qty × UnitPrice)
 * - VAT grouping by RateNumeric
 * - Header Tax nodes updated per group
 * - Line Tax nodes updated per line's ExtendedAmount and rate
 */
function recalculatePeppol(nodes: PreserveOrderNode[]): void {
  // Step 0: Merge duplicate header Tax nodes — EN 16931 requires one per rate
  mergeHeaderTaxNodes(nodes);

  const invoiceLines = findAllByTag(nodes, "InvoiceLine");

  // Collect per-line data: extendedAmount, charges, allowances, and tax rate
  interface LineInfo {
    lineChildren: PreserveOrderNode[];
    extendedAmount: number;
    lineChargesTotal: number;
    lineAllowancesTotal: number;
    rate: number;
  }
  const lineInfos: LineInfo[] = [];
  let sumLineExtendedAmounts = 0;

  for (const { node } of invoiceLines) {
    const lineChildren = node["InvoiceLine"] as PreserveOrderNode[];
    if (!Array.isArray(lineChildren)) continue;

    // ExtendedAmount is authoritative — read it directly
    const extendedAmount = getLineExtendedAmount(lineChildren);
    const rate = getLineTaxRate(lineChildren);

    // Recalculate line charges/allowances taxes and get totals
    const { chargesTotal: lineChargesTotal } = recalcCharges(lineChildren, "InvoiceCharge");
    const { chargesTotal: lineAllowancesTotal } = recalcCharges(lineChildren, "InvoiceAllowance");
    recalcCharges(lineChildren, "Allowance");

    // Update line Tax nodes based on this line's ExtendedAmount and rate
    let lineItemTax = 0;
    for (const child of lineChildren) {
      if (getTagName(child) !== "Tax") continue;
      const taxChildren = child["Tax"] as PreserveOrderNode[];
      if (!Array.isArray(taxChildren)) continue;
      const lineRate = getTaxRate(taxChildren);
      const taxAmt = recalcTaxNode(taxChildren, extendedAmount, lineRate);
      lineItemTax += taxAmt;
    }

    // Update line common fields
    updateLineCommonFields(lineChildren, extendedAmount, lineItemTax);

    lineInfos.push({ lineChildren, extendedAmount, lineChargesTotal, lineAllowancesTotal, rate });
    sumLineExtendedAmounts += extendedAmount;
  }

  // --- Header recalculation with VAT grouping ---
  const invoiceHeaders = findAllByTag(nodes, "InvoiceHeader");
  for (const { node } of invoiceHeaders) {
    const hc = node["InvoiceHeader"] as PreserveOrderNode[];
    if (!Array.isArray(hc)) continue;

    // Recalculate header charge/allowance taxes
    recalcCharges(hc, "Charge");
    recalcCharges(hc, "Allowance");

    // Group lines by tax rate — include line charges and allowances in the group sum
    const rateGroups = new Map<number, { lines: LineInfo[]; sumExtended: number; sumLineCharges: number; sumLineAllowances: number }>();
    for (const info of lineInfos) {
      const existing = rateGroups.get(info.rate);
      if (existing) {
        existing.lines.push(info);
        existing.sumExtended += info.extendedAmount;
        existing.sumLineCharges += info.lineChargesTotal;
        existing.sumLineAllowances += info.lineAllowancesTotal;
      } else {
        rateGroups.set(info.rate, {
          lines: [info],
          sumExtended: info.extendedAmount,
          sumLineCharges: info.lineChargesTotal,
          sumLineAllowances: info.lineAllowancesTotal,
        });
      }
    }

    // Allocate header charges per VAT rate by reading each Charge's own Tax/RateNumeric
    const chargeAdjustmentByRate = new Map<number, number>();
    for (const child of hc) {
      const tag = getTagName(child);
      if (tag !== "Charge" && tag !== "Allowance") continue;
      const chargeChildren = child[tag] as PreserveOrderNode[];
      if (!Array.isArray(chargeChildren)) continue;

      const chargeAmtStr = getChildText(chargeChildren, "Amount");
      const chargeAmt = chargeAmtStr ? parseFloat(chargeAmtStr) : 0;
      const sign = tag === "Charge" ? 1 : -1;

      // Read the charge's own tax rate
      let chargeRate = 0;
      const chargeTaxes = findAllByTag(chargeChildren, "Tax");
      for (const { node: taxNode } of chargeTaxes) {
        const taxChildren = taxNode["Tax"] as PreserveOrderNode[];
        if (Array.isArray(taxChildren)) {
          chargeRate = getTaxRate(taxChildren);
          break;
        }
      }

      // If no tax on the charge, default to the first/only rate group
      if (chargeRate === 0 && rateGroups.size > 0) {
        chargeRate = rateGroups.keys().next().value ?? 0;
      }

      const current = chargeAdjustmentByRate.get(chargeRate) ?? 0;
      chargeAdjustmentByRate.set(chargeRate, current + (sign * chargeAmt));
    }

    // Calculate taxable amounts and tax amounts per group
    let totalTaxAmount = 0;
    let totalTaxableAmount = 0;

    // Update each header Tax node with its group's amounts
    for (const child of hc) {
      if (getTagName(child) !== "Tax") continue;
      const taxChildren = child["Tax"] as PreserveOrderNode[];
      if (!Array.isArray(taxChildren)) continue;
      const rate = getTaxRate(taxChildren);

      const group = rateGroups.get(rate);
      // Taxable base = line ExtendedAmounts + line charges - line allowances for this rate
      let groupTaxableBase = group
        ? parseFloat((group.sumExtended + group.sumLineCharges - group.sumLineAllowances).toFixed(2))
        : 0;

      // Apply header charges/allowances allocated to this rate
      const adjustment = chargeAdjustmentByRate.get(rate) ?? 0;
      groupTaxableBase = parseFloat((groupTaxableBase + adjustment).toFixed(2));

      const taxAmount = parseFloat((groupTaxableBase * (rate / 100)).toFixed(2));

      setChildText(taxChildren, "BasisAmount", fmt(groupTaxableBase));
      setChildText(taxChildren, "BasisBaseAmount", fmt(groupTaxableBase));
      setChildText(taxChildren, "Amount", fmt(taxAmount));
      setChildText(taxChildren, "BaseAmount", fmt(taxAmount));
      const reportAmts = findAllByTag(taxChildren, "ReportAmount");
      for (const { node: ra } of reportAmts) {
        setTextContent(ra, "ReportAmount", fmt(taxAmount));
      }

      totalTaxAmount += taxAmount;
      totalTaxableAmount += groupTaxableBase;
    }

    // TotalAmount = SUM(taxableAmount + taxAmount) across all groups
    const totalAmount = parseFloat((totalTaxableAmount + totalTaxAmount).toFixed(2));

    updateHeaderCommonFields(hc, sumLineExtendedAmounts, totalTaxableAmount, totalAmount);
  }
}

// ---------------------------------------------------------------------------
// MEXICO MODE (CFDI 4.0)
// ---------------------------------------------------------------------------

/**
 * MEXICO mode recalculation:
 * - GlobalTaxableBase = SUM(line ExtendedAmounts) + header charges - header allowances
 * - Each header Tax computes independently on GlobalTaxableBase
 * - ISR withholding is subtracted from total
 * - TotalAmount = Subtotal + IVA + IEPS - ISR
 */
function recalculateMexico(nodes: PreserveOrderNode[]): void {
  const invoiceLines = findAllByTag(nodes, "InvoiceLine");
  let sumLineExtendedAmounts = 0;

  // --- Recalculate each line ---
  for (const { node } of invoiceLines) {
    const lineChildren = node["InvoiceLine"] as PreserveOrderNode[];
    if (!Array.isArray(lineChildren)) continue;

    // ExtendedAmount is authoritative
    const extendedAmount = getLineExtendedAmount(lineChildren);

    // Recalculate line charges/allowances taxes
    recalcCharges(lineChildren, "InvoiceCharge");
    recalcCharges(lineChildren, "InvoiceAllowance");
    recalcCharges(lineChildren, "Allowance");

    // Update line Tax nodes based on this line's ExtendedAmount and rate
    let lineItemTax = 0;
    for (const child of lineChildren) {
      if (getTagName(child) !== "Tax") continue;
      const taxChildren = child["Tax"] as PreserveOrderNode[];
      if (!Array.isArray(taxChildren)) continue;
      const rate = getTaxRate(taxChildren);
      const taxAmt = recalcTaxNode(taxChildren, extendedAmount, rate);
      // ISR withholding at line level is subtracted
      if (isWithholdingTax(child)) {
        lineItemTax -= taxAmt;
      } else {
        lineItemTax += taxAmt;
      }
    }

    // Update line common fields
    updateLineCommonFields(lineChildren, extendedAmount, lineItemTax);

    sumLineExtendedAmounts += extendedAmount;
  }

  // --- Header recalculation ---
  const invoiceHeaders = findAllByTag(nodes, "InvoiceHeader");
  for (const { node } of invoiceHeaders) {
    const hc = node["InvoiceHeader"] as PreserveOrderNode[];
    if (!Array.isArray(hc)) continue;

    // Header charges/allowances
    const { chargesTotal: headerChargesTotal } = recalcCharges(hc, "Charge");
    const { chargesTotal: headerAllowancesTotal } = recalcCharges(hc, "Allowance");

    // GlobalTaxableBase
    const globalTaxableBase = parseFloat(
      (sumLineExtendedAmounts + headerChargesTotal - headerAllowancesTotal).toFixed(2),
    );

    // Each header Tax computes independently on GlobalTaxableBase
    let additiveTax = 0; // IVA, IEPS
    let withholdingTax = 0; // ISR

    for (const child of hc) {
      if (getTagName(child) !== "Tax") continue;
      const taxChildren = child["Tax"] as PreserveOrderNode[];
      if (!Array.isArray(taxChildren)) continue;
      const rate = getTaxRate(taxChildren);
      const taxAmount = parseFloat((globalTaxableBase * (rate / 100)).toFixed(2));

      setChildText(taxChildren, "BasisAmount", fmt(globalTaxableBase));
      setChildText(taxChildren, "BasisBaseAmount", fmt(globalTaxableBase));
      setChildText(taxChildren, "Amount", fmt(taxAmount));
      setChildText(taxChildren, "BaseAmount", fmt(taxAmount));
      const reportAmts = findAllByTag(taxChildren, "ReportAmount");
      for (const { node: ra } of reportAmts) {
        setTextContent(ra, "ReportAmount", fmt(taxAmount));
      }

      if (isWithholdingTax(child)) {
        withholdingTax += taxAmount;
      } else {
        additiveTax += taxAmount;
      }
    }

    // TotalAmount = Subtotal + additive taxes - withholding taxes
    const totalAmount = parseFloat((globalTaxableBase + additiveTax - withholdingTax).toFixed(2));

    updateHeaderCommonFields(hc, sumLineExtendedAmounts, globalTaxableBase, totalAmount);
  }
}

// ---------------------------------------------------------------------------
// INDIA GST MODE
// ---------------------------------------------------------------------------

/**
 * India GST recalculation:
 * - Taxable value = SUM(line ExtendedAmounts) + header charges - header allowances
 * - Parallel taxes (CGST, SGST, IGST, Cess) computed independently on the taxable value
 * - All taxes are additive (no withholding in GST)
 * - Header-level tax computation is authoritative
 * - No VAT grouping, no single-charge-strategy enforcement
 */
function recalculateIndiaGST(nodes: PreserveOrderNode[]): void {
  const invoiceLines = findAllByTag(nodes, "InvoiceLine");
  let sumLineExtendedAmounts = 0;

  for (const { node } of invoiceLines) {
    const lineChildren = node["InvoiceLine"] as PreserveOrderNode[];
    if (!Array.isArray(lineChildren)) continue;

    const extendedAmount = getLineExtendedAmount(lineChildren);

    recalcCharges(lineChildren, "InvoiceCharge");
    recalcCharges(lineChildren, "InvoiceAllowance");
    recalcCharges(lineChildren, "Allowance");

    let lineItemTax = 0;
    for (const child of lineChildren) {
      if (getTagName(child) !== "Tax") continue;
      const taxChildren = child["Tax"] as PreserveOrderNode[];
      if (!Array.isArray(taxChildren)) continue;
      const rate = getTaxRate(taxChildren);
      const taxAmt = recalcTaxNode(taxChildren, extendedAmount, rate);
      lineItemTax += taxAmt;
    }

    updateLineCommonFields(lineChildren, extendedAmount, lineItemTax);
    sumLineExtendedAmounts += extendedAmount;
  }

  const invoiceHeaders = findAllByTag(nodes, "InvoiceHeader");
  for (const { node } of invoiceHeaders) {
    const hc = node["InvoiceHeader"] as PreserveOrderNode[];
    if (!Array.isArray(hc)) continue;

    const { chargesTotal: headerChargesTotal } = recalcCharges(hc, "Charge");
    const { chargesTotal: headerAllowancesTotal } = recalcCharges(hc, "Allowance");

    const taxableValue = parseFloat(
      (sumLineExtendedAmounts + headerChargesTotal - headerAllowancesTotal).toFixed(2),
    );

    let totalTaxAmount = 0;
    for (const child of hc) {
      if (getTagName(child) !== "Tax") continue;
      const taxChildren = child["Tax"] as PreserveOrderNode[];
      if (!Array.isArray(taxChildren)) continue;
      const rate = getTaxRate(taxChildren);
      const taxAmount = parseFloat((taxableValue * (rate / 100)).toFixed(2));

      setChildText(taxChildren, "BasisAmount", fmt(taxableValue));
      setChildText(taxChildren, "BasisBaseAmount", fmt(taxableValue));
      setChildText(taxChildren, "Amount", fmt(taxAmount));
      setChildText(taxChildren, "BaseAmount", fmt(taxAmount));
      const reportAmts = findAllByTag(taxChildren, "ReportAmount");
      for (const { node: ra } of reportAmts) {
        setTextContent(ra, "ReportAmount", fmt(taxAmount));
      }

      totalTaxAmount += taxAmount;
    }

    const totalAmount = parseFloat((taxableValue + totalTaxAmount).toFixed(2));
    updateHeaderCommonFields(hc, sumLineExtendedAmounts, taxableValue, totalAmount);
  }
}

/**
 * Recalculate all amounts in the BOD. Supports three modes:
 *
 * - PEPPOL MODE (EN 16931, default): Line ExtendedAmount is authoritative,
 *   VAT grouping by rate, header taxes computed per group.
 * - MEXICO MODE (CFDI 4.0): Global taxable base, parallel taxes (IVA, IEPS),
 *   ISR withholding subtracted from total.
 *
 * Mode is determined by `profile.additionalFields.taxMode`:
 *   "mexico" → MEXICO MODE, "india" → INDIA GST MODE, anything else → PEPPOL MODE.
 */
export function recalculateAmounts(bod: ParsedBOD, profile: CountryProfile): ParsedBOD {
  const nodes = bod as unknown as PreserveOrderNode[];
  if (!Array.isArray(nodes)) return bod;

  const taxMode = profile.additionalFields?.taxMode;

  if (taxMode === "mexico") {
    recalculateMexico(nodes);
  } else if (taxMode === "india") {
    recalculateIndiaGST(nodes);
  } else {
    recalculatePeppol(nodes);
  }

  return bod;
}

/**
 * Update BaseCurrencyAmount elements within a parent's children.
 * Sets type="ExtendedAmount" to extendedVal and type="TotalAmount" to totalVal.
 */
function updateBaseCurrencyAmounts(
  parentChildren: PreserveOrderNode[],
  extendedVal: number,
  totalVal: number,
): void {
  for (const child of parentChildren) {
    if (getTagName(child) !== "BaseCurrencyAmount") continue;
    const attrs = child[":@"] as Record<string, string> | undefined;
    const bcChildren = child["BaseCurrencyAmount"] as PreserveOrderNode[];
    if (!Array.isArray(bcChildren)) continue;

    const typeAttr = attrs?.["@_type"];
    if (typeAttr === "ExtendedAmount") {
      setChildText(bcChildren, "Amount", fmt(extendedVal));
    } else if (typeAttr === "TotalAmount") {
      setChildText(bcChildren, "Amount", fmt(totalVal));
    }
  }
}

/**
 * Override all tax RateNumeric values in the BOD if the country profile
 * specifies a taxRate in additionalFields.
 * For example, Mexico CFDI 4.0 requires IVA at 16%.
 */
export function applyTaxRateOverride(
  bod: ParsedBOD,
  profile: CountryProfile,
): ParsedBOD {
  const taxRate = profile.additionalFields?.taxRate;
  if (!taxRate) return bod;

  const nodes = bod as unknown as PreserveOrderNode[];
  if (!Array.isArray(nodes)) return bod;

  const rateNodes = findAllByTag(nodes, "RateNumeric");
  for (const { node } of rateNodes) {
    setTextContent(node, "RateNumeric", taxRate);
  }

  return bod;
}

/**
 * Parse an XML snippet string into preserveOrder nodes using fast-xml-parser.
 */
function parseSnippet(xml: string): PreserveOrderNode[] {
  const { XMLParser: FXP } = require("fast-xml-parser");
  const p = new FXP({
    attributeNamePrefix: "@_",
    ignoreAttributes: false,
    preserveOrder: true,
    textNodeName: "#text",
    parseTagValue: false,
    parseAttributeValue: false,
    trimValues: true,
  });
  return p.parse(xml) as PreserveOrderNode[];
}

const INVOICE_CHARGE_TEMPLATE_XML = `<InvoiceCharge>
  <ID accountingEntity="TEMPLATE">CHG01</ID>
  <Description>External charge</Description>
  <Amount currencyID="USD">100.00</Amount>
  <BaseAmount currencyID="USD">100.00</BaseAmount>
  <Tax type="VAT">
    <ID accountingEntity="TEMPLATE">01</ID>
    <BasisAmount currencyID="USD">100.00</BasisAmount>
    <BasisBaseAmount currencyID="USD">100.00</BasisBaseAmount>
    <Calculation><RateNumeric>0.16</RateNumeric></Calculation>
    <Description>VAT</Description>
    <Amount currencyID="USD">16.00</Amount>
    <BaseAmount currencyID="USD">16.00</BaseAmount>
  </Tax>
</InvoiceCharge>`;

const HEADER_CHARGE_TEMPLATE_XML = `<Charge>
  <ID accountingEntity="TEMPLATE">CHG01</ID>
  <Description>External charge</Description>
  <Amount currencyID="USD">100.00</Amount>
  <BaseAmount currencyID="USD">100.00</BaseAmount>
  <Tax type="VAT">
    <ID accountingEntity="TEMPLATE">01</ID>
    <BasisAmount currencyID="USD">100.00</BasisAmount>
    <BasisBaseAmount currencyID="USD">100.00</BasisBaseAmount>
    <Calculation><RateNumeric>0.16</RateNumeric></Calculation>
    <Description>VAT</Description>
    <Amount currencyID="USD">16.00</Amount>
    <BaseAmount currencyID="USD">16.00</BaseAmount>
  </Tax>
</Charge>`;

const LINE_ALLOWANCE_TEMPLATE_XML = `<InvoiceAllowance>
  <ID accountingEntity="TEMPLATE">ALW01</ID>
  <Amount currencyID="USD">20.00</Amount>
  <BaseAmount currencyID="USD">20.00</BaseAmount>
  <Tax>
    <ID accountingEntity="TEMPLATE">01</ID>
    <BasisAmount currencyID="USD">20.00</BasisAmount>
    <BasisBaseAmount currencyID="USD">20.00</BasisBaseAmount>
    <Calculation><RateNumeric>0.16</RateNumeric></Calculation>
    <Description>VAT</Description>
    <Amount currencyID="USD">3.20</Amount>
    <BaseAmount currencyID="USD">3.20</BaseAmount>
  </Tax>
</InvoiceAllowance>`;

/**
 * Update the ID text content within a charge node to make it unique.
 * Looks for an ID child element and appends the given suffix number.
 */
function updateChargeId(node: PreserveOrderNode, chargeTag: string, suffix: number): void {
  const children = node[chargeTag] as PreserveOrderNode[] | undefined;
  if (!Array.isArray(children)) return;
  for (const child of children) {
    if (getTagName(child) === "ID") {
      const idChildren = child["ID"] as PreserveOrderNode[];
      if (!Array.isArray(idChildren)) continue;
      const textNode = idChildren.find((c) => "#text" in c);
      if (textNode) {
        textNode["#text"] = String(textNode["#text"]) + "_" + suffix;
      }
      return;
    }
  }
}

/**
 * Ensure minimum charges exist for the "multi-charge-invoice" scenario.
 * For PEPPOL countries: line-level charges only (remove header Charge elements).
 * For Mexico: both header and line charges allowed.
 * Only applies when scenario.id === "multi-charge-invoice".
 */
export function ensureMinimumCharges(
  bod: ParsedBOD,
  scenario: ScenarioDefinition,
  profile?: CountryProfile,
): ParsedBOD {
  if (scenario.id !== "multi-charge-invoice") return bod;

  const nodes = bod as unknown as PreserveOrderNode[];
  if (!Array.isArray(nodes)) return bod;

  const MIN_CHARGES = 2;
  const isPeppol = (profile?.additionalFields?.taxMode ?? "peppol") !== "mexico";

  // --- Ensure InvoiceCharge per InvoiceLine ---
  const invoiceLines = findAllByTag(nodes, "InvoiceLine");
  for (const { node } of invoiceLines) {
    const lineChildren = node["InvoiceLine"] as PreserveOrderNode[];
    if (!Array.isArray(lineChildren)) continue;

    const existingCharges = lineChildren.filter((c) => getTagName(c) === "InvoiceCharge");
    const needed = MIN_CHARGES - existingCharges.length;

    if (needed <= 0) continue;

    for (let i = 0; i < needed; i++) {
      let newCharge: PreserveOrderNode;
      if (existingCharges.length > 0) {
        newCharge = deepClone(existingCharges[0]);
      } else {
        const parsed = parseSnippet(INVOICE_CHARGE_TEMPLATE_XML);
        newCharge = parsed[0];
      }
      updateChargeId(newCharge, "InvoiceCharge", existingCharges.length + i + 1);
      lineChildren.push(newCharge);
    }
  }

  if (isPeppol) {
    // PEPPOL: remove header Charge elements — line-only strategy
    const invoiceHeaders = findAllByTag(nodes, "InvoiceHeader");
    for (const { node } of invoiceHeaders) {
      const headerChildren = node["InvoiceHeader"] as PreserveOrderNode[];
      if (!Array.isArray(headerChildren)) continue;
      for (let i = headerChildren.length - 1; i >= 0; i--) {
        if (getTagName(headerChildren[i]) === "Charge") {
          headerChildren.splice(i, 1);
        }
      }
    }
  } else {
    // Mexico: also ensure header Charge elements
    const invoiceHeaders = findAllByTag(nodes, "InvoiceHeader");
    for (const { node } of invoiceHeaders) {
      const headerChildren = node["InvoiceHeader"] as PreserveOrderNode[];
      if (!Array.isArray(headerChildren)) continue;

      const existingCharges = headerChildren.filter((c) => getTagName(c) === "Charge");
      const needed = MIN_CHARGES - existingCharges.length;

      if (needed <= 0) continue;

      for (let i = 0; i < needed; i++) {
        let newCharge: PreserveOrderNode;
        if (existingCharges.length > 0) {
          newCharge = deepClone(existingCharges[0]);
        } else {
          const parsed = parseSnippet(HEADER_CHARGE_TEMPLATE_XML);
          newCharge = parsed[0];
        }
        updateChargeId(newCharge, "Charge", existingCharges.length + i + 1);
        headerChildren.push(newCharge);
      }
    }
  }

  return bod;
}

/**
 * Ensure minimum allowances exist for the "multi-allowance-invoice" scenario.
 * - Each InvoiceLine must have at least 2 InvoiceAllowance children.
 * - The InvoiceHeader must have at least 2 Allowance children.
 * If fewer exist, clone the first one (or create from template) to reach 2.
 * Only applies when scenario.id === "multi-allowance-invoice".
 */
export function ensureMinimumAllowances(
  bod: ParsedBOD,
  scenario: ScenarioDefinition,
): ParsedBOD {
  if (scenario.id !== "multi-allowance-invoice") return bod;

  const nodes = bod as unknown as PreserveOrderNode[];
  if (!Array.isArray(nodes)) return bod;

  const MIN_ALLOWANCES = 2;

  // --- Ensure InvoiceAllowance per InvoiceLine ---
  const invoiceLines = findAllByTag(nodes, "InvoiceLine");
  for (const { node } of invoiceLines) {
    const lineChildren = node["InvoiceLine"] as PreserveOrderNode[];
    if (!Array.isArray(lineChildren)) continue;

    const existing = lineChildren.filter((c) => getTagName(c) === "InvoiceAllowance");
    const needed = MIN_ALLOWANCES - existing.length;

    if (needed <= 0) continue;

    for (let i = 0; i < needed; i++) {
      let newAllowance: PreserveOrderNode;
      if (existing.length > 0) {
        newAllowance = deepClone(existing[0]);
      } else {
        const parsed = parseSnippet(LINE_ALLOWANCE_TEMPLATE_XML);
        newAllowance = parsed[0];
      }
      updateChargeId(newAllowance, "InvoiceAllowance", existing.length + i + 1);
      lineChildren.push(newAllowance);
    }
  }

  // --- Ensure Allowance at InvoiceHeader ---
  const invoiceHeaders = findAllByTag(nodes, "InvoiceHeader");
  for (const { node } of invoiceHeaders) {
    const headerChildren = node["InvoiceHeader"] as PreserveOrderNode[];
    if (!Array.isArray(headerChildren)) continue;

    const existing = headerChildren.filter((c) => getTagName(c) === "Allowance");
    const needed = MIN_ALLOWANCES - existing.length;

    if (needed <= 0) continue;

    for (let i = 0; i < needed; i++) {
      let newAllowance: PreserveOrderNode;
      if (existing.length > 0) {
        newAllowance = deepClone(existing[0]);
      } else {
        const parsed = parseSnippet(LINE_ALLOWANCE_TEMPLATE_XML.replace(/InvoiceAllowance/g, "Allowance"));
        newAllowance = parsed[0];
      }
      updateChargeId(newAllowance, "Allowance", existing.length + i + 1);
      headerChildren.push(newAllowance);
    }
  }

  return bod;
}

const HEADER_TAX_TEMPLATES = [
  { type: "IVA", id: "IVA", rate: "16", description: "Impuesto al Valor Agregado" },
  { type: "ISR", id: "ISR", rate: "10", description: "Impuesto Sobre la Renta" },
  { type: "IEPS", id: "IEPS", rate: "8", description: "Impuesto Especial sobre Produccion y Servicios" },
];

function buildTaxSnippet(t: { type: string; id: string; rate: string; description: string }, seq: number = 1): string {
  return `<Tax type="${t.type}" sequenceNumber="${seq}">
  <ID accountingEntity="TEMPLATE">${t.id}</ID>
  <BasisAmount currencyID="USD">0.00</BasisAmount>
  <BasisBaseAmount currencyID="USD">0.00</BasisBaseAmount>
  <Calculation><RateNumeric>${t.rate}</RateNumeric></Calculation>
  <Description>${t.description}</Description>
  <Amount currencyID="USD">0.00</Amount>
  <BaseAmount currencyID="USD">0.00</BaseAmount>
</Tax>`;
}

/**
 * Ensure minimum Tax elements at InvoiceHeader for the "multi-tax-header-invoice" scenario.
 * Each tax must have a distinct type (IVA, ISR, IEPS).
 * If fewer than 3 Tax elements exist, add missing tax types from the template list.
 * Only applies when scenario.id === "multi-tax-header-invoice".
 */
export function ensureMinimumHeaderTaxes(
  bod: ParsedBOD,
  scenario: ScenarioDefinition,
): ParsedBOD {
  if (scenario.id !== "multi-tax-header-invoice") return bod;

  const nodes = bod as unknown as PreserveOrderNode[];
  if (!Array.isArray(nodes)) return bod;

  const invoiceHeaders = findAllByTag(nodes, "InvoiceHeader");
  for (const { node } of invoiceHeaders) {
    const headerChildren = node["InvoiceHeader"] as PreserveOrderNode[];
    if (!Array.isArray(headerChildren)) continue;

    // Collect existing tax types
    const existingTaxes = headerChildren.filter((c) => getTagName(c) === "Tax");
    const existingTypes = new Set<string>();
    for (const taxNode of existingTaxes) {
      const attrs = taxNode[":@"] as Record<string, string> | undefined;
      if (attrs?.["@_type"]) {
        existingTypes.add(attrs["@_type"]);
      }
    }

    // Add missing tax types with incrementing sequence numbers
    let seq = existingTaxes.length + 1;
    for (const tmpl of HEADER_TAX_TEMPLATES) {
      if (existingTypes.has(tmpl.type)) continue;
      const parsed = parseSnippet(buildTaxSnippet(tmpl, seq));
      headerChildren.push(parsed[0]);
      seq++;
    }
  }

  return bod;
}

/**
 * For the "header-charge-only-invoice" scenario:
 * 1. Remove all InvoiceCharge elements from every InvoiceLine
 * 2. Ensure at least 2 Charge elements at InvoiceHeader
 */
export function ensureHeaderChargesOnly(
  bod: ParsedBOD,
  scenario: ScenarioDefinition,
): ParsedBOD {
  if (scenario.id !== "header-charge-only-invoice") return bod;

  const nodes = bod as unknown as PreserveOrderNode[];
  if (!Array.isArray(nodes)) return bod;

  const MIN_CHARGES = 2;

  // 1. Remove all InvoiceCharge from every InvoiceLine
  const invoiceLines = findAllByTag(nodes, "InvoiceLine");
  for (const { node } of invoiceLines) {
    const lineChildren = node["InvoiceLine"] as PreserveOrderNode[];
    if (!Array.isArray(lineChildren)) continue;
    for (let i = lineChildren.length - 1; i >= 0; i--) {
      if (getTagName(lineChildren[i]) === "InvoiceCharge") {
        lineChildren.splice(i, 1);
      }
    }
  }

  // 2. Ensure at least 2 Charge at InvoiceHeader
  const invoiceHeaders = findAllByTag(nodes, "InvoiceHeader");
  for (const { node } of invoiceHeaders) {
    const headerChildren = node["InvoiceHeader"] as PreserveOrderNode[];
    if (!Array.isArray(headerChildren)) continue;

    const existingCharges = headerChildren.filter((c) => getTagName(c) === "Charge");
    const needed = MIN_CHARGES - existingCharges.length;

    if (needed <= 0) continue;

    for (let i = 0; i < needed; i++) {
      let newCharge: PreserveOrderNode;
      if (existingCharges.length > 0) {
        newCharge = deepClone(existingCharges[0]);
      } else {
        const parsed = parseSnippet(HEADER_CHARGE_TEMPLATE_XML);
        newCharge = parsed[0];
      }
      updateChargeId(newCharge, "Charge", existingCharges.length + i + 1);
      headerChildren.push(newCharge);
    }
  }

  return bod;
}

/**
 * Set the LocationID in the Sync element and location attributes on ID elements.
 */
export function applyLocation(bod: ParsedBOD, location: string): ParsedBOD {
  const nodes = bod as unknown as PreserveOrderNode[];
  if (!Array.isArray(nodes)) return bod;

  // Set LocationID text
  const locationIdNodes = findAllByTag(nodes, "LocationID");
  for (const { node } of locationIdNodes) {
    setTextContent(node, "LocationID", location);
  }

  // Set location attributes on ID elements
  function walkLocation(arr: PreserveOrderNode[]) {
    for (const node of arr) {
      const attrs = node[":@"] as Record<string, string> | undefined;
      if (attrs && "@_location" in attrs) {
        attrs["@_location"] = location;
      }
      const tag = getTagName(node);
      if (tag && Array.isArray(node[tag])) {
        walkLocation(node[tag] as PreserveOrderNode[]);
      }
    }
  }
  walkLocation(nodes);

  return bod;
}

/**
 * Override the LogicalID text in the Sender element and all lid attributes.
 */
export function applyLogicalId(bod: ParsedBOD, logicalId: string): ParsedBOD {
  const nodes = bod as unknown as PreserveOrderNode[];
  if (!Array.isArray(nodes)) return bod;

  // Set LogicalID text content
  const logicalIdNodes = findAllByTag(nodes, "LogicalID");
  for (const { node } of logicalIdNodes) {
    setTextContent(node, "LogicalID", logicalId);
  }

  // Update lid attributes on ID elements throughout the tree
  function walkLid(arr: PreserveOrderNode[]) {
    for (const node of arr) {
      const attrs = node[":@"] as Record<string, string> | undefined;
      if (attrs && "@_lid" in attrs) {
        attrs["@_lid"] = logicalId;
      }
      const tag = getTagName(node);
      if (tag && Array.isArray(node[tag])) {
        walkLid(node[tag] as PreserveOrderNode[]);
      }
    }
  }
  walkLid(nodes);

  return bod;
}

/**
 * Main entry point: deep-clones the base BOD, applies scenario modifications,
 * ensures minimum charges (for multi-charge scenario), applies country profile
 * overrides, tax rate override, accounting entity, document metadata,
 * and recalculates amounts.
 */
export function modify(
  baseBod: ParsedBOD,
  scenario: ScenarioDefinition,
  profile: CountryProfile,
  accountingEntity: string,
  erpId: string = "",
  countryCode: string = "",
  skipDocumentIdText: boolean = false,
  logicalId: string = "",
): ParsedBOD {
  const cloned = deepClone(baseBod);
  applyScenario(cloned, scenario);
  ensureMinimumCharges(cloned, scenario, profile);
  ensureMinimumAllowances(cloned, scenario);
  ensureMinimumHeaderTaxes(cloned, scenario);
  ensureHeaderChargesOnly(cloned, scenario);
  applyCountryProfile(cloned, profile);
  applyTaxRateOverride(cloned, profile);
  applyAccountingEntity(cloned, accountingEntity);
  if (logicalId) {
    applyLogicalId(cloned, logicalId);
  }
  if (erpId && countryCode) {
    applyDocumentMetadata(cloned, countryCode, erpId, skipDocumentIdText);
  }
  recalculateAmounts(cloned, profile);
  return cloned;
}
