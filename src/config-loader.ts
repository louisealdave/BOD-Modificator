import * as fs from "fs";
import * as path from "path";
import type { ERPConfig, CountryProfile } from "./types";

/** Default config directory paths relative to project root. */
const DEFAULT_ERP_DIR = path.join("config", "erps");
const DEFAULT_COUNTRY_DIR = path.join("config", "countries");

/**
 * ConfigLoader reads ERP and country profile JSON configs from disk.
 *
 * It gracefully handles missing directories (returns empty arrays)
 * and malformed JSON files (skips them with a console warning).
 */
export class ConfigLoader {
  private erpDir: string;
  private countryDir: string;

  constructor(erpDir: string = DEFAULT_ERP_DIR, countryDir: string = DEFAULT_COUNTRY_DIR) {
    this.erpDir = erpDir;
    this.countryDir = countryDir;
  }

  /**
   * Load all ERP configurations from the erps directory.
   * Returns an empty array if the directory is missing or contains no valid files.
   */
  loadERPs(): ERPConfig[] {
    return this.loadJsonFiles<ERPConfig>(this.erpDir, this.isValidERPConfig);
  }

  /**
   * Load all country profiles from the countries directory.
   * Returns an empty array if the directory is missing or contains no valid files.
   */
  loadCountries(): CountryProfile[] {
    return this.loadJsonFiles<CountryProfile>(this.countryDir, this.isValidCountryProfile);
  }

  /**
   * Look up a single ERP config by its id.
   */
  getERP(erpId: string): ERPConfig | undefined {
    return this.loadERPs().find((erp) => erp.id === erpId);
  }

  /**
   * Look up a single country profile by its country code.
   */
  getCountryProfile(countryCode: string): CountryProfile | undefined {
    return this.loadCountries().find((cp) => cp.countryCode === countryCode);
  }

  // ── Private helpers ──────────────────────────────────────────────

  /**
   * Generic loader: reads every `.json` file in `dir`, parses it,
   * validates with `isValid`, and collects the valid entries.
   */
  private loadJsonFiles<T>(dir: string, isValid: (data: unknown) => data is T): T[] {
    if (!fs.existsSync(dir)) {
      console.warn(`Configuration directory not found: ${dir}`);
      return [];
    }

    let entries: string[];
    try {
      entries = fs.readdirSync(dir).filter((f) => f.endsWith(".json"));
    } catch (err) {
      console.warn(`Failed to read directory ${dir}: ${(err as Error).message}`);
      return [];
    }

    const results: T[] = [];

    for (const file of entries) {
      const filePath = path.join(dir, file);
      try {
        const raw = fs.readFileSync(filePath, "utf-8");
        const parsed: unknown = JSON.parse(raw);

        if (isValid(parsed)) {
          results.push(parsed);
        } else {
          console.warn(`Skipping invalid config file: ${filePath}`);
        }
      } catch (err) {
        console.warn(`Failed to load config ${filePath}: ${(err as Error).message}`);
      }
    }

    return results;
  }

  /** Type guard for ERPConfig. */
  private isValidERPConfig(data: unknown): data is ERPConfig {
    if (typeof data !== "object" || data === null) return false;
    const obj = data as Record<string, unknown>;
    return (
      typeof obj.id === "string" &&
      obj.id.length > 0 &&
      typeof obj.name === "string" &&
      obj.name.length > 0
    );
  }

  /** Type guard for CountryProfile. */
  private isValidCountryProfile(data: unknown): data is CountryProfile {
    if (typeof data !== "object" || data === null) return false;
    const obj = data as Record<string, unknown>;
    return (
      typeof obj.countryCode === "string" &&
      obj.countryCode.length > 0 &&
      typeof obj.countryName === "string" &&
      obj.countryName.length > 0 &&
      typeof obj.currency === "string" &&
      obj.currency.length > 0 &&
      typeof obj.nameFields === "object" &&
      obj.nameFields !== null &&
      typeof obj.additionalFields === "object" &&
      obj.additionalFields !== null
    );
  }
}
