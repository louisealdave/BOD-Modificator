/**
 * BOD Modifier Engine — Public API
 *
 * Re-exports everything that external modules need.
 */

import type { ParsedBOD, ScenarioDefinition, CountryProfile } from "../types";
import { deepClone } from "./xml-helpers";
import { applyScenario } from "./scenario-actions";
import {
  applyCountryProfile,
  applyAccountingEntity,
  applyTaxRateOverride,
  applyLocation,
  applyLogicalId,
} from "./country-overrides";
import { applyDocumentMetadata } from "./document-metadata";
import { recalculateAmounts } from "./tax-calculator";
import {
  ensureMinimumCharges,
  ensureMinimumAllowances,
  ensureMinimumHeaderTaxes,
  ensureHeaderChargesOnly,
} from "./scenario-handlers";

// Re-export individual functions for direct use
export { applyScenario } from "./scenario-actions";
export {
  applyCountryProfile,
  applyAccountingEntity,
  applyTaxRateOverride,
  applyLocation,
  applyLogicalId,
} from "./country-overrides";
export { applyDocumentMetadata } from "./document-metadata";
export { recalculateAmounts } from "./tax-calculator";
export {
  ensureMinimumCharges,
  ensureMinimumAllowances,
  ensureMinimumHeaderTaxes,
  ensureHeaderChargesOnly,
} from "./scenario-handlers";

/**
 * Main entry point: deep-clones the base BOD, applies all transformations
 * in the correct order, and returns the modified copy.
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
