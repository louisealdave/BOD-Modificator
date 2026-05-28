/**
 * Core type definitions for the BOD Test Data Generator.
 */

/** Parsed BOD represented as a JS object from fast-xml-parser. */
export type ParsedBOD = Record<string, unknown>;

/** ERP configuration. */
export interface ERPConfig {
  id: string;
  name: string;
  logicalId?: string;
}

/** Country-specific profile applied during BOD modification. */
export interface CountryProfile {
  countryCode: string;
  countryName: string;
  currency: string;
  nameFields: Record<string, string>;
  additionalFields: Record<string, string>;
}

/** A single modification instruction within a scenario. */
export interface ScenarioModification {
  xpath: string;
  action: "set" | "add" | "remove" | "multiply";
  value?: string | number;
  count?: number;
}

/** A complete scenario definition describing how to transform a BOD. */
export interface ScenarioDefinition {
  id: string;
  name: string;
  description: string;
  modifications: ScenarioModification[];
}

/** Metadata used to construct the output filename. */
export interface OutputMetadata {
  country: string;
  erp: string;
  scenario: string;
  accountingEntity: string;
}

/** Result of a file save operation. */
export interface SaveResult {
  success: boolean;
  filePath: string;
  overwritten: boolean;
  error?: string;
}

/** Result of the full modification flow. */
export interface ModificationResult {
  success: boolean;
  outputFilePath?: string;
  overwriteRequired?: boolean;
  error?: string;
}

/** Result of copying an output file to a destination. */
export interface CopyResult {
  success: boolean;
  destinationPath: string;
  error?: string;
}

/** Result of a download (save dialog + copy) operation. */
export interface DownloadResult {
  success: boolean;
  destinationPath?: string;
  cancelled?: boolean;
  error?: string;
}
