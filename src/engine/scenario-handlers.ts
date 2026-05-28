/**
 * Scenario-Specific Handlers
 *
 * Ensures the BOD has the right structural elements for special scenarios:
 * - multi-charge-invoice: minimum charges per line and header
 * - multi-allowance-invoice: minimum allowances per line and header
 * - multi-tax-header-invoice: minimum distinct tax types at header
 * - header-charge-only-invoice: charges at header only, none on lines
 */

import type { ParsedBOD, ScenarioDefinition, CountryProfile } from "../types";
import {
  type PreserveOrderNode,
  deepClone,
  getTagName,
  findAllByTag,
} from "./xml-helpers";

// -- XML snippet parser (lazy-loaded) ---------------------------------------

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

// -- Templates --------------------------------------------------------------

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

const HEADER_TAX_TEMPLATES = [
  { type: "IVA", id: "IVA", rate: "16", description: "Impuesto al Valor Agregado" },
  { type: "ISR", id: "ISR", rate: "10", description: "Impuesto Sobre la Renta" },
  { type: "IEPS", id: "IEPS", rate: "8", description: "Impuesto Especial sobre Produccion y Servicios" },
];

// -- Helpers ----------------------------------------------------------------

/** Update the ID text within a charge/allowance node to make it unique. */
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

function buildTaxSnippet(t: { type: string; id: string; rate: string; description: string }, seq: number): string {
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


// -- Public handlers --------------------------------------------------------

/**
 * Ensure minimum charges for the "multi-charge-invoice" scenario.
 * PEPPOL: line-level charges only. Mexico: both header and line charges.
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

  // Ensure InvoiceCharge per InvoiceLine
  for (const { node } of findAllByTag(nodes, "InvoiceLine")) {
    const lineChildren = node["InvoiceLine"] as PreserveOrderNode[];
    if (!Array.isArray(lineChildren)) continue;

    const existingCharges = lineChildren.filter((c) => getTagName(c) === "InvoiceCharge");
    const needed = MIN_CHARGES - existingCharges.length;
    if (needed <= 0) continue;

    for (let i = 0; i < needed; i++) {
      const newCharge = existingCharges.length > 0
        ? deepClone(existingCharges[0])
        : parseSnippet(INVOICE_CHARGE_TEMPLATE_XML)[0];
      updateChargeId(newCharge, "InvoiceCharge", existingCharges.length + i + 1);
      lineChildren.push(newCharge);
    }
  }

  if (isPeppol) {
    // PEPPOL: remove header Charge elements — line-only strategy
    for (const { node } of findAllByTag(nodes, "InvoiceHeader")) {
      const headerChildren = node["InvoiceHeader"] as PreserveOrderNode[];
      if (!Array.isArray(headerChildren)) continue;
      for (let i = headerChildren.length - 1; i >= 0; i--) {
        if (getTagName(headerChildren[i]) === "Charge") headerChildren.splice(i, 1);
      }
    }
  } else {
    // Mexico: also ensure header Charge elements
    for (const { node } of findAllByTag(nodes, "InvoiceHeader")) {
      const headerChildren = node["InvoiceHeader"] as PreserveOrderNode[];
      if (!Array.isArray(headerChildren)) continue;

      const existingCharges = headerChildren.filter((c) => getTagName(c) === "Charge");
      const needed = MIN_CHARGES - existingCharges.length;
      if (needed <= 0) continue;

      for (let i = 0; i < needed; i++) {
        const newCharge = existingCharges.length > 0
          ? deepClone(existingCharges[0])
          : parseSnippet(HEADER_CHARGE_TEMPLATE_XML)[0];
        updateChargeId(newCharge, "Charge", existingCharges.length + i + 1);
        headerChildren.push(newCharge);
      }
    }
  }

  return bod;
}

/**
 * Ensure minimum allowances for the "multi-allowance-invoice" scenario.
 * Each InvoiceLine gets at least 2 InvoiceAllowance children,
 * and InvoiceHeader gets at least 2 Allowance children.
 */
export function ensureMinimumAllowances(
  bod: ParsedBOD,
  scenario: ScenarioDefinition,
): ParsedBOD {
  if (scenario.id !== "multi-allowance-invoice") return bod;

  const nodes = bod as unknown as PreserveOrderNode[];
  if (!Array.isArray(nodes)) return bod;

  const MIN_ALLOWANCES = 2;

  // Ensure InvoiceAllowance per InvoiceLine
  for (const { node } of findAllByTag(nodes, "InvoiceLine")) {
    const lineChildren = node["InvoiceLine"] as PreserveOrderNode[];
    if (!Array.isArray(lineChildren)) continue;

    const existing = lineChildren.filter((c) => getTagName(c) === "InvoiceAllowance");
    const needed = MIN_ALLOWANCES - existing.length;
    if (needed <= 0) continue;

    for (let i = 0; i < needed; i++) {
      const newAllowance = existing.length > 0
        ? deepClone(existing[0])
        : parseSnippet(LINE_ALLOWANCE_TEMPLATE_XML)[0];
      updateChargeId(newAllowance, "InvoiceAllowance", existing.length + i + 1);
      lineChildren.push(newAllowance);
    }
  }

  // Ensure Allowance at InvoiceHeader
  for (const { node } of findAllByTag(nodes, "InvoiceHeader")) {
    const headerChildren = node["InvoiceHeader"] as PreserveOrderNode[];
    if (!Array.isArray(headerChildren)) continue;

    const existing = headerChildren.filter((c) => getTagName(c) === "Allowance");
    const needed = MIN_ALLOWANCES - existing.length;
    if (needed <= 0) continue;

    for (let i = 0; i < needed; i++) {
      const newAllowance = existing.length > 0
        ? deepClone(existing[0])
        : parseSnippet(LINE_ALLOWANCE_TEMPLATE_XML.replace(/InvoiceAllowance/g, "Allowance"))[0];
      updateChargeId(newAllowance, "Allowance", existing.length + i + 1);
      headerChildren.push(newAllowance);
    }
  }

  return bod;
}

/**
 * Ensure minimum Tax elements at InvoiceHeader for "multi-tax-header-invoice".
 * Each tax must have a distinct type (IVA, ISR, IEPS).
 */
export function ensureMinimumHeaderTaxes(
  bod: ParsedBOD,
  scenario: ScenarioDefinition,
): ParsedBOD {
  if (scenario.id !== "multi-tax-header-invoice") return bod;

  const nodes = bod as unknown as PreserveOrderNode[];
  if (!Array.isArray(nodes)) return bod;

  for (const { node } of findAllByTag(nodes, "InvoiceHeader")) {
    const headerChildren = node["InvoiceHeader"] as PreserveOrderNode[];
    if (!Array.isArray(headerChildren)) continue;

    const existingTaxes = headerChildren.filter((c) => getTagName(c) === "Tax");
    const existingTypes = new Set<string>();
    for (const taxNode of existingTaxes) {
      const attrs = taxNode[":@"] as Record<string, string> | undefined;
      if (attrs?.["@_type"]) existingTypes.add(attrs["@_type"]);
    }

    let seq = existingTaxes.length + 1;
    for (const tmpl of HEADER_TAX_TEMPLATES) {
      if (existingTypes.has(tmpl.type)) continue;
      headerChildren.push(parseSnippet(buildTaxSnippet(tmpl, seq))[0]);
      seq++;
    }
  }

  return bod;
}

/**
 * For "header-charge-only-invoice":
 * 1. Remove all InvoiceCharge from every InvoiceLine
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

  // Remove all InvoiceCharge from lines
  for (const { node } of findAllByTag(nodes, "InvoiceLine")) {
    const lineChildren = node["InvoiceLine"] as PreserveOrderNode[];
    if (!Array.isArray(lineChildren)) continue;
    for (let i = lineChildren.length - 1; i >= 0; i--) {
      if (getTagName(lineChildren[i]) === "InvoiceCharge") lineChildren.splice(i, 1);
    }
  }

  // Ensure at least 2 Charge at InvoiceHeader
  for (const { node } of findAllByTag(nodes, "InvoiceHeader")) {
    const headerChildren = node["InvoiceHeader"] as PreserveOrderNode[];
    if (!Array.isArray(headerChildren)) continue;

    const existingCharges = headerChildren.filter((c) => getTagName(c) === "Charge");
    const needed = MIN_CHARGES - existingCharges.length;
    if (needed <= 0) continue;

    for (let i = 0; i < needed; i++) {
      const newCharge = existingCharges.length > 0
        ? deepClone(existingCharges[0])
        : parseSnippet(HEADER_CHARGE_TEMPLATE_XML)[0];
      updateChargeId(newCharge, "Charge", existingCharges.length + i + 1);
      headerChildren.push(newCharge);
    }
  }

  return bod;
}
