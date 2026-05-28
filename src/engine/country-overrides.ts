/**
 * Country Profile, Accounting Entity, Tax Rate, Location, and LogicalId Overrides
 *
 * Applies country-specific values (currency, names, country codes),
 * accounting entity IDs, tax rate overrides, location, and logical IDs
 * to a parsed BOD.
 */

import type { ParsedBOD, CountryProfile } from "../types";
import {
  type PreserveOrderNode,
  getTagName,
  findAllByTag,
  setTextContent,
} from "./xml-helpers";

// -- Country profile --------------------------------------------------------

/** Apply country profile overrides to a parsed BOD (mutates in place). */
export function applyCountryProfile(
  bod: ParsedBOD,
  profile: CountryProfile,
): ParsedBOD {
  const nodes = bod as unknown as PreserveOrderNode[];
  if (!Array.isArray(nodes)) return bod;

  // Override Currency text elements
  for (const { node } of findAllByTag(nodes, "Currency")) {
    setTextContent(node, "Currency", profile.currency);
  }

  overrideCurrencyAttributes(nodes, profile.currency);

  // Override CountryCode text elements
  for (const { node } of findAllByTag(nodes, "CountryCode")) {
    setTextContent(node, "CountryCode", profile.countryCode);
  }

  if (profile.nameFields.companyName) {
    overrideCompanyNames(nodes, profile.nameFields.companyName);
  }
  if (profile.nameFields.contactName) {
    overrideContactNames(nodes, profile.nameFields.contactName);
  }

  return bod;
}

/** Walk the tree and update any `@_currencyID` attribute to the new currency. */
function overrideCurrencyAttributes(nodes: PreserveOrderNode[], currency: string): void {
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

/** Override company Name elements (children of BillToParty, ShipToParty). */
function overrideCompanyNames(nodes: PreserveOrderNode[], companyName: string): void {
  for (const partyTag of ["BillToParty", "ShipToParty"]) {
    for (const { node } of findAllByTag(nodes, partyTag)) {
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

/** Override contact Name elements (children of Contact elements). */
function overrideContactNames(nodes: PreserveOrderNode[], contactName: string): void {
  for (const { node } of findAllByTag(nodes, "Contact")) {
    const children = node["Contact"] as PreserveOrderNode[];
    if (!Array.isArray(children)) continue;
    for (const child of children) {
      if (getTagName(child) === "Name") {
        setTextContent(child, "Name", contactName);
      }
    }
  }
}

// -- Accounting entity ------------------------------------------------------

/**
 * Apply an accounting entity value to a parsed BOD (mutates in place).
 * Handles both AccountingEntity (SAP-style) and AccountingEntityID (M3-style).
 */
export function applyAccountingEntity(
  bod: ParsedBOD,
  accountingEntity: string,
): ParsedBOD {
  const nodes = bod as unknown as PreserveOrderNode[];
  if (!Array.isArray(nodes)) return bod;

  let found = false;

  const entityIdNodes = findAllByTag(nodes, "AccountingEntityID");
  if (entityIdNodes.length > 0) {
    for (const { node } of entityIdNodes) {
      setTextContent(node, "AccountingEntityID", accountingEntity);
    }
    found = true;
  }

  const entityNodes = findAllByTag(nodes, "AccountingEntity");
  if (entityNodes.length > 0) {
    for (const { node } of entityNodes) {
      setTextContent(node, "AccountingEntity", accountingEntity);
    }
    found = true;
  }

  overrideAccountingEntityAttributes(nodes, accountingEntity);

  if (found) return bod;

  // No existing element — create one inside InvoiceHeader
  const invoiceHeaders = findAllByTag(nodes, "InvoiceHeader");
  if (invoiceHeaders.length > 0) {
    const headerChildren = invoiceHeaders[0].node["InvoiceHeader"] as PreserveOrderNode[];
    if (Array.isArray(headerChildren)) {
      headerChildren.push({
        AccountingEntity: [{ "#text": accountingEntity }],
      });
    }
  }

  return bod;
}

/** Walk the tree and update any `@_accountingEntity` attribute. */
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

// -- Tax rate override ------------------------------------------------------

/**
 * Override all tax RateNumeric values if the country profile specifies a taxRate.
 */
export function applyTaxRateOverride(
  bod: ParsedBOD,
  profile: CountryProfile,
): ParsedBOD {
  const taxRate = profile.additionalFields?.taxRate;
  if (!taxRate) return bod;

  const nodes = bod as unknown as PreserveOrderNode[];
  if (!Array.isArray(nodes)) return bod;

  for (const { node } of findAllByTag(nodes, "RateNumeric")) {
    setTextContent(node, "RateNumeric", taxRate);
  }

  return bod;
}

// -- Location ---------------------------------------------------------------

/** Set the LocationID and location attributes throughout the BOD. */
export function applyLocation(bod: ParsedBOD, location: string): ParsedBOD {
  const nodes = bod as unknown as PreserveOrderNode[];
  if (!Array.isArray(nodes)) return bod;

  for (const { node } of findAllByTag(nodes, "LocationID")) {
    setTextContent(node, "LocationID", location);
  }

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

// -- LogicalId --------------------------------------------------------------

/** Override the LogicalID text and all lid attributes. */
export function applyLogicalId(bod: ParsedBOD, logicalId: string): ParsedBOD {
  const nodes = bod as unknown as PreserveOrderNode[];
  if (!Array.isArray(nodes)) return bod;

  for (const { node } of findAllByTag(nodes, "LogicalID")) {
    setTextContent(node, "LogicalID", logicalId);
  }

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
