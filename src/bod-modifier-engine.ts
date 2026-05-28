/**
 * BOD Modifier Engine — Thin re-export
 *
 * All implementation has moved to src/engine/.
 * This file preserves the original import path for backward compatibility.
 */

export {
  modify,
  applyScenario,
  applyCountryProfile,
  applyAccountingEntity,
  applyTaxRateOverride,
  applyLocation,
  applyLogicalId,
  applyDocumentMetadata,
  recalculateAmounts,
  ensureMinimumCharges,
  ensureMinimumAllowances,
  ensureMinimumHeaderTaxes,
  ensureHeaderChargesOnly,
} from "./engine/index";
