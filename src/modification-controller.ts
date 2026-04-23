import * as fs from "fs";
import * as path from "path";
import { dialog, BrowserWindow } from "electron";
import { ConfigLoader } from "./config-loader";
import { ScenarioRegistry } from "./scenario-registry";
import { modify, applyLocation } from "./bod-modifier-engine";
import { parse } from "./xml-service";
import { save, copyToDestination, zipFiles } from "./file-output-service";
import type {
  ERPConfig,
  ScenarioDefinition,
  CountryProfile,
  ModificationResult,
  DownloadResult,
} from "./types";

/** Default output directory relative to project root. */
const DEFAULT_OUTPUT_DIR = "output";

/**
 * ModificationController orchestrates the full BOD modification flow.
 */
export class ModificationController {
  private configLoader: ConfigLoader;
  private scenarioRegistry: ScenarioRegistry;
  private outputDir: string;

  constructor(
    configLoader?: ConfigLoader,
    scenarioRegistry?: ScenarioRegistry,
    outputDir?: string,
  ) {
    this.configLoader = configLoader ?? new ConfigLoader();
    this.scenarioRegistry = scenarioRegistry ?? new ScenarioRegistry();
    this.outputDir = outputDir ?? DEFAULT_OUTPUT_DIR;
  }

  /** Return all available ERP configurations. */
  getAvailableERPs(): ERPConfig[] {
    return this.configLoader.loadERPs();
  }

  /** Return all available scenario definitions. */
  getAvailableScenarios(): ScenarioDefinition[] {
    return this.scenarioRegistry.discoverScenarios();
  }

  /** Return all available country profiles. */
  getAvailableCountries(): CountryProfile[] {
    return this.configLoader.loadCountries();
  }

  /**
   * Execute the full modification flow:
   * read uploaded BOD → apply scenario → apply country profile → save output.
   */
  async executeModification(
    erpId: string,
    scenarioId: string,
    countryCode: string,
    accountingEntity: string,
    baseBodPath: string,
  ): Promise<ModificationResult> {
    try {
      // 1. Load the user-uploaded base BOD
      if (!baseBodPath || !fs.existsSync(baseBodPath)) {
        return { success: false, error: "Please upload a Base BOD file." };
      }
      const xml = fs.readFileSync(baseBodPath, "utf-8");
      const baseBod = parse(xml);

      // 2. Get the scenario definition
      const scenario = this.scenarioRegistry.getScenario(scenarioId);
      if (!scenario) {
        return { success: false, error: `Scenario not found: ${scenarioId}` };
      }

      // 3. Get the country profile
      const profile = this.configLoader.getCountryProfile(countryCode);
      if (!profile) {
        return { success: false, error: `Country profile not found: ${countryCode}` };
      }

      // 4. Apply modifications
      const isDualLocation = scenario.id === "same-invoice-diff-locations" || scenario.id === "same-docid-diff-locations";
      const skipDocumentId = scenario.id === "same-docid-diff-locations";
      const erp = this.configLoader.getERP(erpId);
      const logicalId = erp?.logicalId ?? "";

      if (isDualLocation) {
        // Generate two BODs with different locations
        const locations = ["LOC1", "LOC2"];
        const outputPaths: string[] = [];

        for (const loc of locations) {
          const modifiedBod = skipDocumentId
            ? modify(baseBod, scenario, profile, accountingEntity, erpId, countryCode, true, logicalId)
            : modify(baseBod, scenario, profile, accountingEntity, erpId, countryCode, false, logicalId);
          applyLocation(modifiedBod, loc);

          const metadata = {
            country: profile.countryName,
            erp: erp?.name ?? erpId,
            scenario: `${scenario.name} ${loc}`,
            accountingEntity,
          };

          const saveResult = save(modifiedBod, this.outputDir, metadata);
          if (!saveResult.success) {
            return { success: false, error: saveResult.error };
          }
          outputPaths.push(saveResult.filePath);
        }

        // Zip the multiple files for download
        const zipName = `${profile.countryName}-${erp?.name ?? erpId}-${scenario.name}-${accountingEntity}.zip`;
        const zipPath = path.join(this.outputDir, zipName);
        const zipResult = await zipFiles(outputPaths, zipPath);
        if (!zipResult.success) {
          return { success: false, error: zipResult.error };
        }

        return {
          success: true,
          outputFilePath: zipResult.zipPath,
          overwriteRequired: false,
        };
      }

      const modifiedBod = modify(baseBod, scenario, profile, accountingEntity, erpId, countryCode, false, logicalId);

      // 5. Save the output file
      const metadata = {
        country: profile.countryName,
        erp: erp?.name ?? erpId,
        scenario: scenario.name,
        accountingEntity,
      };

      const saveResult = save(modifiedBod, this.outputDir, metadata);

      if (!saveResult.success) {
        return { success: false, error: saveResult.error };
      }

      return {
        success: true,
        outputFilePath: saveResult.filePath,
        overwriteRequired: saveResult.overwritten,
      };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      return { success: false, error: message };
    }
  }

  /**
   * Open an Electron save dialog and copy the output file to the
   * user-selected destination.
   */
  async downloadOutputFile(
    sourcePath: string,
    parentWindow: BrowserWindow,
  ): Promise<DownloadResult> {
    try {
      const { canceled, filePath } = await dialog.showSaveDialog(parentWindow, {
        defaultPath: sourcePath,
      });

      if (canceled || !filePath) {
        return { success: false, cancelled: true };
      }

      const result = copyToDestination(sourcePath, filePath);

      if (!result.success) {
        return { success: false, error: result.error };
      }

      return { success: true, destinationPath: result.destinationPath };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      return { success: false, error: message };
    }
  }
}
