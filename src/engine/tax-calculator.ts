/**
 * Tax Calculation Engine
 *
 * Recalculates all monetary amounts in a BOD based on the country's tax mode:
 * - PEPPOL (EN 16931): VAT grouping by rate, one TaxSubtotal per rate
 * - Mexico (CFDI 4.0): Global taxable base, parallel taxes, ISR withholding
 * - India (GST): Parallel taxes (CGST, SGST, IGST, Cess), all additive
 */

import type { ParsedBOD, CountryProfile } from "../types";
import {
  type PreserveOrderNode,
  getTagName,
  findAllByTag,
  setTextContent,
  getChildText,
  setChildText,
} from "./xml-helpers";

// -- Formatting helper ------------------------------------------------------

/** Format a number to 2 decimal places. */
function fmt(n: number): string {
  return n.toFixed(2);
}

// -- Tax node helpers -------------------------------------------------------

/** Extract the tax rate from a Tax node's Calculation/RateNumeric. */
function getTaxRate(taxChildren: PreserveOrderNode[]): number {
  let rate = 0;
  for (const { node: calcNode } of findAllByTag(taxChildren, "Calculation")) {
    const calcChildren = calcNode["Calculation"] as PreserveOrderNode[];
    if (!Array.isArray(calcChildren)) continue;
    const rateStr = getChildText(calcChildren, "RateNumeric");
    if (rateStr) rate = parseFloat(rateStr);
  }
  return rate;
}

/** Recalculate tax fields within a Tax node given a basis amount and rate. */
function recalcTaxNode(taxChildren: PreserveOrderNode[], basisAmount: number, rate: number): number {
  const taxAmount = parseFloat((basisAmount * (rate / 100)).toFixed(2));
  setChildText(taxChildren, "BasisAmount", fmt(basisAmount));
  setChildText(taxChildren, "BasisBaseAmount", fmt(basisAmount));
  setChildText(taxChildren, "Amount", fmt(taxAmount));
  setChildText(taxChildren, "BaseAmount", fmt(taxAmount));
  for (const { node: ra } of findAllByTag(taxChildren, "ReportAmount")) {
    setTextContent(ra, "ReportAmount", fmt(taxAmount));
  }
  return taxAmount;
}

/**
 * Recalculate charge/allowance tax amounts.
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

    for (const { node: taxNode } of findAllByTag(chargeChildren, "Tax")) {
      const taxChildren = taxNode["Tax"] as PreserveOrderNode[];
      if (!Array.isArray(taxChildren)) continue;
      const rate = getTaxRate(taxChildren);
      chargesTaxTotal += recalcTaxNode(taxChildren, chargeAmt, rate);
    }
  }

  return { chargesTotal, chargesTaxTotal };
}

/** Get the tax type attribute from a Tax node (e.g. "IVA", "ISR"). */
function getTaxType(taxNode: PreserveOrderNode): string {
  const attrs = taxNode[":@"] as Record<string, string> | undefined;
  return attrs?.["@_type"] ?? "";
}

/** Check if a Tax node represents an ISR withholding (subtracted from total). */
function isWithholdingTax(taxNode: PreserveOrderNode): boolean {
  return getTaxType(taxNode).toUpperCase().includes("ISR");
}

/** Read the ExtendedAmount from a line's children. */
function getLineExtendedAmount(lineChildren: PreserveOrderNode[]): number {
  const str = getChildText(lineChildren, "ExtendedAmount");
  return str ? parseFloat(str) : 0;
}

/** Get the first tax rate from a line's direct Tax children. */
function getLineTaxRate(lineChildren: PreserveOrderNode[]): number {
  for (const child of lineChildren) {
    if (getTagName(child) !== "Tax") continue;
    const taxChildren = child["Tax"] as PreserveOrderNode[];
    if (!Array.isArray(taxChildren)) continue;
    return getTaxRate(taxChildren);
  }
  return 0;
}

// -- Common field updaters --------------------------------------------------

/** Update BaseCurrencyAmount elements within a parent's children. */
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

/** Update line-level PricingAmount, BaseCurrencyAmount, and TotalAmount fields. */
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

  for (const { node: pn } of findAllByTag(lineChildren, "PricingAmount")) {
    const pc = pn["PricingAmount"] as PreserveOrderNode[];
    if (!Array.isArray(pc)) continue;
    setChildText(pc, "ExtendedUnitBaseAmount", fmt(extendedAmount));
    setChildText(pc, "ExtendedUnitBaseBaseAmount", fmt(extendedAmount));
    setChildText(pc, "TotalPretaxAmount", fmt(extendedAmount));
    setChildText(pc, "TotalPretaxBaseAmount", fmt(extendedAmount));
  }
}

/** Update header-level common fields (subtotals, payment terms, etc.). */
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

  for (const { node: ptNode } of findAllByTag(hc, "PaymentTerm")) {
    const ptChildren = ptNode["PaymentTerm"] as PreserveOrderNode[];
    if (!Array.isArray(ptChildren)) continue;
    for (const { node: termNode } of findAllByTag(ptChildren, "Term")) {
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
 */
function mergeHeaderTaxNodes(nodes: PreserveOrderNode[]): void {
  for (const { node } of findAllByTag(nodes, "InvoiceHeader")) {
    const hc = node["InvoiceHeader"] as PreserveOrderNode[];
    if (!Array.isArray(hc)) continue;

    const seenRates = new Map<number, number>();
    const toRemove: number[] = [];

    for (let i = 0; i < hc.length; i++) {
      if (getTagName(hc[i]) !== "Tax") continue;
      const taxChildren = hc[i]["Tax"] as PreserveOrderNode[];
      if (!Array.isArray(taxChildren)) continue;
      const rate = getTaxRate(taxChildren);

      if (seenRates.has(rate)) {
        toRemove.push(i);
      } else {
        seenRates.set(rate, i);
      }
    }

    for (let i = toRemove.length - 1; i >= 0; i--) {
      hc.splice(toRemove[i], 1);
    }
  }
}

interface LineInfo {
  lineChildren: PreserveOrderNode[];
  extendedAmount: number;
  lineChargesTotal: number;
  lineAllowancesTotal: number;
  rate: number;
}

/**
 * PEPPOL mode: Line ExtendedAmount is authoritative, VAT grouping by rate,
 * header Tax nodes updated per group.
 */
function recalculatePeppol(nodes: PreserveOrderNode[]): void {
  mergeHeaderTaxNodes(nodes);

  const invoiceLines = findAllByTag(nodes, "InvoiceLine");
  const lineInfos: LineInfo[] = [];
  let sumLineExtendedAmounts = 0;

  for (const { node } of invoiceLines) {
    const lineChildren = node["InvoiceLine"] as PreserveOrderNode[];
    if (!Array.isArray(lineChildren)) continue;

    const extendedAmount = getLineExtendedAmount(lineChildren);
    const rate = getLineTaxRate(lineChildren);

    const { chargesTotal: lineChargesTotal } = recalcCharges(lineChildren, "InvoiceCharge");
    const { chargesTotal: lineAllowancesTotal } = recalcCharges(lineChildren, "InvoiceAllowance");
    recalcCharges(lineChildren, "Allowance");

    let lineItemTax = 0;
    for (const child of lineChildren) {
      if (getTagName(child) !== "Tax") continue;
      const taxChildren = child["Tax"] as PreserveOrderNode[];
      if (!Array.isArray(taxChildren)) continue;
      const lineRate = getTaxRate(taxChildren);
      lineItemTax += recalcTaxNode(taxChildren, extendedAmount, lineRate);
    }

    updateLineCommonFields(lineChildren, extendedAmount, lineItemTax);

    lineInfos.push({ lineChildren, extendedAmount, lineChargesTotal, lineAllowancesTotal, rate });
    sumLineExtendedAmounts += extendedAmount;
  }

  // --- Header recalculation with VAT grouping ---
  for (const { node } of findAllByTag(nodes, "InvoiceHeader")) {
    const hc = node["InvoiceHeader"] as PreserveOrderNode[];
    if (!Array.isArray(hc)) continue;

    recalcCharges(hc, "Charge");
    recalcCharges(hc, "Allowance");

    // Group lines by tax rate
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

    // Allocate header charges per VAT rate
    const chargeAdjustmentByRate = new Map<number, number>();
    for (const child of hc) {
      const tag = getTagName(child);
      if (tag !== "Charge" && tag !== "Allowance") continue;
      const chargeChildren = child[tag] as PreserveOrderNode[];
      if (!Array.isArray(chargeChildren)) continue;

      const chargeAmtStr = getChildText(chargeChildren, "Amount");
      const chargeAmt = chargeAmtStr ? parseFloat(chargeAmtStr) : 0;
      const sign = tag === "Charge" ? 1 : -1;

      let chargeRate = 0;
      for (const { node: taxNode } of findAllByTag(chargeChildren, "Tax")) {
        const taxChildren = taxNode["Tax"] as PreserveOrderNode[];
        if (Array.isArray(taxChildren)) {
          chargeRate = getTaxRate(taxChildren);
          break;
        }
      }

      if (chargeRate === 0 && rateGroups.size > 0) {
        chargeRate = rateGroups.keys().next().value ?? 0;
      }

      const current = chargeAdjustmentByRate.get(chargeRate) ?? 0;
      chargeAdjustmentByRate.set(chargeRate, current + (sign * chargeAmt));
    }

    // Calculate totals per group and update header Tax nodes
    let totalTaxAmount = 0;
    let totalTaxableAmount = 0;

    for (const child of hc) {
      if (getTagName(child) !== "Tax") continue;
      const taxChildren = child["Tax"] as PreserveOrderNode[];
      if (!Array.isArray(taxChildren)) continue;
      const rate = getTaxRate(taxChildren);

      const group = rateGroups.get(rate);
      let groupTaxableBase = group
        ? parseFloat((group.sumExtended + group.sumLineCharges - group.sumLineAllowances).toFixed(2))
        : 0;

      const adjustment = chargeAdjustmentByRate.get(rate) ?? 0;
      groupTaxableBase = parseFloat((groupTaxableBase + adjustment).toFixed(2));

      const taxAmount = parseFloat((groupTaxableBase * (rate / 100)).toFixed(2));

      setChildText(taxChildren, "BasisAmount", fmt(groupTaxableBase));
      setChildText(taxChildren, "BasisBaseAmount", fmt(groupTaxableBase));
      setChildText(taxChildren, "Amount", fmt(taxAmount));
      setChildText(taxChildren, "BaseAmount", fmt(taxAmount));
      for (const { node: ra } of findAllByTag(taxChildren, "ReportAmount")) {
        setTextContent(ra, "ReportAmount", fmt(taxAmount));
      }

      totalTaxAmount += taxAmount;
      totalTaxableAmount += groupTaxableBase;
    }

    const totalAmount = parseFloat((totalTaxableAmount + totalTaxAmount).toFixed(2));
    updateHeaderCommonFields(hc, sumLineExtendedAmounts, totalTaxableAmount, totalAmount);
  }
}

// ---------------------------------------------------------------------------
// MEXICO MODE (CFDI 4.0)
// ---------------------------------------------------------------------------

/**
 * Mexico mode: Global taxable base, parallel taxes (IVA, IEPS),
 * ISR withholding subtracted from total.
 */
function recalculateMexico(nodes: PreserveOrderNode[]): void {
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
      if (isWithholdingTax(child)) {
        lineItemTax -= taxAmt;
      } else {
        lineItemTax += taxAmt;
      }
    }

    updateLineCommonFields(lineChildren, extendedAmount, lineItemTax);
    sumLineExtendedAmounts += extendedAmount;
  }

  for (const { node } of findAllByTag(nodes, "InvoiceHeader")) {
    const hc = node["InvoiceHeader"] as PreserveOrderNode[];
    if (!Array.isArray(hc)) continue;

    const { chargesTotal: headerChargesTotal } = recalcCharges(hc, "Charge");
    const { chargesTotal: headerAllowancesTotal } = recalcCharges(hc, "Allowance");

    const globalTaxableBase = parseFloat(
      (sumLineExtendedAmounts + headerChargesTotal - headerAllowancesTotal).toFixed(2),
    );

    let additiveTax = 0;
    let withholdingTax = 0;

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
      for (const { node: ra } of findAllByTag(taxChildren, "ReportAmount")) {
        setTextContent(ra, "ReportAmount", fmt(taxAmount));
      }

      if (isWithholdingTax(child)) {
        withholdingTax += taxAmount;
      } else {
        additiveTax += taxAmount;
      }
    }

    const totalAmount = parseFloat((globalTaxableBase + additiveTax - withholdingTax).toFixed(2));
    updateHeaderCommonFields(hc, sumLineExtendedAmounts, globalTaxableBase, totalAmount);
  }
}

// ---------------------------------------------------------------------------
// INDIA GST MODE
// ---------------------------------------------------------------------------

/**
 * India GST: Parallel taxes (CGST, SGST, IGST, Cess), all additive,
 * header-level tax computation is authoritative.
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
      lineItemTax += recalcTaxNode(taxChildren, extendedAmount, rate);
    }

    updateLineCommonFields(lineChildren, extendedAmount, lineItemTax);
    sumLineExtendedAmounts += extendedAmount;
  }

  for (const { node } of findAllByTag(nodes, "InvoiceHeader")) {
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
      for (const { node: ra } of findAllByTag(taxChildren, "ReportAmount")) {
        setTextContent(ra, "ReportAmount", fmt(taxAmount));
      }

      totalTaxAmount += taxAmount;
    }

    const totalAmount = parseFloat((taxableValue + totalTaxAmount).toFixed(2));
    updateHeaderCommonFields(hc, sumLineExtendedAmounts, taxableValue, totalAmount);
  }
}

// -- Public entry point -----------------------------------------------------

/**
 * Recalculate all amounts in the BOD based on the country's tax mode.
 * Mode is determined by `profile.additionalFields.taxMode`:
 *   "mexico" → Mexico CFDI, "india" → India GST, anything else → PEPPOL.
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
