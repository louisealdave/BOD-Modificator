import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as path from "path";
import { ScenarioRegistry } from "./scenario-registry";

const TEST_DIR = path.join("test-fixtures", "scenario-registry");
const SCENARIO_DIR = path.join(TEST_DIR, "scenarios");

function writeJson(dir: string, filename: string, data: unknown) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, filename), JSON.stringify(data), "utf-8");
}

function cleanup() {
  fs.rmSync(TEST_DIR, { recursive: true, force: true });
}

const validScenario = {
  id: "single-line-invoice",
  name: "Invoice with single line",
  description: "Produces a BOD with exactly one invoice line item",
  modifications: [
    { xpath: "Invoice/InvoiceLine", action: "set", value: "1" },
  ],
};

describe("ScenarioRegistry", () => {
  beforeEach(cleanup);
  afterEach(cleanup);

  describe("discoverScenarios", () => {
    it("returns empty array when directory does not exist", () => {
      const registry = new ScenarioRegistry(SCENARIO_DIR);
      expect(registry.discoverScenarios()).toEqual([]);
    });

    it("loads valid scenario definition files", () => {
      writeJson(SCENARIO_DIR, "single-line.json", validScenario);
      const registry = new ScenarioRegistry(SCENARIO_DIR);
      const scenarios = registry.discoverScenarios();
      expect(scenarios).toHaveLength(1);
      expect(scenarios[0].id).toBe("single-line-invoice");
      expect(scenarios[0].modifications).toHaveLength(1);
    });

    it("loads multiple scenario files", () => {
      writeJson(SCENARIO_DIR, "single-line.json", validScenario);
      writeJson(SCENARIO_DIR, "multi-line.json", {
        id: "multi-line-invoice",
        name: "Invoice with more than 10 lines",
        description: "Produces a BOD with 11 invoice line items",
        modifications: [
          { xpath: "Invoice/InvoiceLine", action: "multiply", count: 11 },
        ],
      });
      const registry = new ScenarioRegistry(SCENARIO_DIR);
      const scenarios = registry.discoverScenarios();
      expect(scenarios).toHaveLength(2);
    });

    it("skips malformed JSON files with a warning", () => {
      fs.mkdirSync(SCENARIO_DIR, { recursive: true });
      fs.writeFileSync(path.join(SCENARIO_DIR, "bad.json"), "not json{{{", "utf-8");
      const registry = new ScenarioRegistry(SCENARIO_DIR);
      expect(registry.discoverScenarios()).toEqual([]);
    });

    it("skips JSON files with missing required fields", () => {
      writeJson(SCENARIO_DIR, "incomplete.json", { id: "x" }); // missing name, description, modifications
      const registry = new ScenarioRegistry(SCENARIO_DIR);
      expect(registry.discoverScenarios()).toEqual([]);
    });

    it("skips scenarios with invalid modification actions", () => {
      writeJson(SCENARIO_DIR, "bad-action.json", {
        id: "bad",
        name: "Bad scenario",
        description: "Has invalid action",
        modifications: [
          { xpath: "Invoice/Line", action: "delete" }, // invalid action
        ],
      });
      const registry = new ScenarioRegistry(SCENARIO_DIR);
      expect(registry.discoverScenarios()).toEqual([]);
    });

    it("skips scenarios with modifications missing xpath", () => {
      writeJson(SCENARIO_DIR, "no-xpath.json", {
        id: "no-xpath",
        name: "No xpath",
        description: "Modification missing xpath",
        modifications: [{ action: "set", value: "1" }],
      });
      const registry = new ScenarioRegistry(SCENARIO_DIR);
      expect(registry.discoverScenarios()).toEqual([]);
    });

    it("ignores non-json files", () => {
      fs.mkdirSync(SCENARIO_DIR, { recursive: true });
      fs.writeFileSync(path.join(SCENARIO_DIR, "readme.txt"), "hello", "utf-8");
      const registry = new ScenarioRegistry(SCENARIO_DIR);
      expect(registry.discoverScenarios()).toEqual([]);
    });

    it("accepts scenario with empty modifications array", () => {
      writeJson(SCENARIO_DIR, "empty-mods.json", {
        id: "empty",
        name: "Empty scenario",
        description: "No modifications",
        modifications: [],
      });
      const registry = new ScenarioRegistry(SCENARIO_DIR);
      const scenarios = registry.discoverScenarios();
      expect(scenarios).toHaveLength(1);
      expect(scenarios[0].modifications).toEqual([]);
    });
  });

  describe("getScenario", () => {
    it("returns the matching scenario definition", () => {
      writeJson(SCENARIO_DIR, "single-line.json", validScenario);
      const registry = new ScenarioRegistry(SCENARIO_DIR);
      const scenario = registry.getScenario("single-line-invoice");
      expect(scenario).toBeDefined();
      expect(scenario!.id).toBe("single-line-invoice");
      expect(scenario!.name).toBe("Invoice with single line");
    });

    it("returns undefined for unknown scenario id", () => {
      const registry = new ScenarioRegistry(SCENARIO_DIR);
      expect(registry.getScenario("nonexistent")).toBeUndefined();
    });
  });
});
