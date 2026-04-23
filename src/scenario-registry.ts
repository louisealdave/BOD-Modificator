import * as fs from "fs";
import * as path from "path";
import type { ScenarioDefinition, ScenarioModification } from "./types";

/** Default scenario directory path relative to project root. */
const DEFAULT_SCENARIO_DIR = path.join("config", "scenarios");

/**
 * ScenarioRegistry discovers and loads scenario definitions from disk.
 *
 * It reads all JSON files from the scenarios directory at startup,
 * gracefully handling missing directories (returns empty arrays)
 * and malformed JSON files (skips them with a console warning).
 */
export class ScenarioRegistry {
  private scenarioDir: string;

  constructor(scenarioDir: string = DEFAULT_SCENARIO_DIR) {
    this.scenarioDir = scenarioDir;
  }

  /**
   * Discover and load all scenario definitions from the scenarios directory.
   * Returns an empty array if the directory is missing or contains no valid files.
   */
  discoverScenarios(): ScenarioDefinition[] {
    return this.loadJsonFiles(this.scenarioDir);
  }

  /**
   * Look up a single scenario definition by its id.
   */
  getScenario(scenarioId: string): ScenarioDefinition | undefined {
    return this.discoverScenarios().find((s) => s.id === scenarioId);
  }

  // ── Private helpers ──────────────────────────────────────────────

  /**
   * Reads every `.json` file in `dir`, parses it,
   * validates the shape, and collects valid scenario definitions.
   */
  private loadJsonFiles(dir: string): ScenarioDefinition[] {
    if (!fs.existsSync(dir)) {
      console.warn(`Scenario directory not found: ${dir}`);
      return [];
    }

    let entries: string[];
    try {
      entries = fs.readdirSync(dir).filter((f) => f.endsWith(".json"));
    } catch (err) {
      console.warn(`Failed to read directory ${dir}: ${(err as Error).message}`);
      return [];
    }

    const results: ScenarioDefinition[] = [];

    for (const file of entries) {
      const filePath = path.join(dir, file);
      try {
        const raw = fs.readFileSync(filePath, "utf-8");
        const parsed: unknown = JSON.parse(raw);

        if (this.isValidScenarioDefinition(parsed)) {
          results.push(parsed);
        } else {
          console.warn(`Skipping invalid scenario file: ${filePath}`);
        }
      } catch (err) {
        console.warn(`Failed to load scenario ${filePath}: ${(err as Error).message}`);
      }
    }

    return results;
  }

  /** Type guard for ScenarioDefinition. */
  private isValidScenarioDefinition(data: unknown): data is ScenarioDefinition {
    if (typeof data !== "object" || data === null) return false;
    const obj = data as Record<string, unknown>;
    return (
      typeof obj.id === "string" &&
      obj.id.length > 0 &&
      typeof obj.name === "string" &&
      obj.name.length > 0 &&
      typeof obj.description === "string" &&
      Array.isArray(obj.modifications) &&
      obj.modifications.every((m: unknown) => this.isValidModification(m))
    );
  }

  /** Type guard for ScenarioModification. */
  private isValidModification(data: unknown): data is ScenarioModification {
    if (typeof data !== "object" || data === null) return false;
    const obj = data as Record<string, unknown>;
    const validActions = ["set", "add", "remove", "multiply"];
    return (
      typeof obj.xpath === "string" &&
      obj.xpath.length > 0 &&
      typeof obj.action === "string" &&
      validActions.includes(obj.action)
    );
  }
}
