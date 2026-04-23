import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as path from "path";
import { ModificationController } from "./modification-controller";
import { ConfigLoader } from "./config-loader";
import { ScenarioRegistry } from "./scenario-registry";

const TEST_DIR = path.join("test-fixtures", "mod-controller");
const ERP_DIR = path.join(TEST_DIR, "erps");
const COUNTRY_DIR = path.join(TEST_DIR, "countries");
const SCENARIO_DIR = path.join(TEST_DIR, "scenarios");
const BOD_DIR = path.join(TEST_DIR, "base-bods");
const OUTPUT_DIR = path.join(TEST_DIR, "output");

const SAMPLE_BOD_XML = `<?xml version="1.0" encoding="UTF-8"?>
<SyncInvoice>
  <DataArea>
    <Invoice>
      <InvoiceHeader>
        <TotalAmount currencyID="USD">100.00</TotalAmount>
        <BillToParty><Name>Old Co</Name></BillToParty>
      </InvoiceHeader>
      <InvoiceLine><LineNumber>1</LineNumber></InvoiceLine>
      <InvoiceLine><LineNumber>2</LineNumber></InvoiceLine>
    </Invoice>
  </DataArea>
</SyncInvoice>`;

const BOD_FILE = path.join(BOD_DIR, "test-base.xml");

function writeJson(dir: string, filename: string, data: unknown) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, filename), JSON.stringify(data), "utf-8");
}

function writeFile(dir: string, filename: string, content: string) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, filename), content, "utf-8");
}

function cleanup() {
  fs.rmSync(TEST_DIR, { recursive: true, force: true });
}

function setupFixtures() {
  writeJson(ERP_DIR, "sap.json", { id: "sap", name: "SAP" });
  writeJson(COUNTRY_DIR, "DE.json", {
    countryCode: "DE",
    countryName: "Germany",
    currency: "EUR",
    nameFields: { companyName: "Beispiel GmbH", contactName: "Max Mustermann" },
    additionalFields: { taxIdPrefix: "DE" },
  });
  writeJson(SCENARIO_DIR, "single-line-invoice.json", {
    id: "single-line-invoice",
    name: "Invoice with single line",
    description: "Produces a BOD with exactly one invoice line item",
    modifications: [{ xpath: "Invoice/InvoiceLine", action: "set", value: "1" }],
  });
  writeFile(BOD_DIR, "test-base.xml", SAMPLE_BOD_XML);
}

function createController(): ModificationController {
  const configLoader = new ConfigLoader(ERP_DIR, COUNTRY_DIR);
  const scenarioRegistry = new ScenarioRegistry(SCENARIO_DIR);
  return new ModificationController(configLoader, scenarioRegistry, OUTPUT_DIR);
}

describe("ModificationController", () => {
  beforeEach(() => { cleanup(); setupFixtures(); });
  afterEach(cleanup);

  describe("getAvailableERPs", () => {
    it("returns loaded ERP configs", () => {
      const erps = createController().getAvailableERPs();
      expect(erps).toHaveLength(1);
      expect(erps[0].id).toBe("sap");
    });
  });

  describe("getAvailableScenarios", () => {
    it("returns discovered scenarios", () => {
      const scenarios = createController().getAvailableScenarios();
      expect(scenarios).toHaveLength(1);
      expect(scenarios[0].id).toBe("single-line-invoice");
    });
  });

  describe("getAvailableCountries", () => {
    it("returns loaded country profiles", () => {
      const countries = createController().getAvailableCountries();
      expect(countries).toHaveLength(1);
      expect(countries[0].countryCode).toBe("DE");
    });
  });

  describe("executeModification", () => {
    it("returns success with output file path for valid inputs", async () => {
      const result = await createController().executeModification("sap", "single-line-invoice", "DE", "ACME", BOD_FILE);
      expect(result.success).toBe(true);
      expect(result.outputFilePath).toBeDefined();
      expect(result.outputFilePath).toContain("Germany");
      expect(fs.existsSync(result.outputFilePath!)).toBe(true);
    });

    it("returns error when no BOD file provided", async () => {
      const result = await createController().executeModification("sap", "single-line-invoice", "DE", "ACME", "");
      expect(result.success).toBe(false);
      expect(result.error).toContain("upload");
    });

    it("returns error when BOD file does not exist", async () => {
      const result = await createController().executeModification("sap", "single-line-invoice", "DE", "ACME", "/nonexistent.xml");
      expect(result.success).toBe(false);
      expect(result.error).toContain("upload");
    });

    it("returns error when scenario is not found", async () => {
      const result = await createController().executeModification("sap", "nonexistent", "DE", "ACME", BOD_FILE);
      expect(result.success).toBe(false);
      expect(result.error).toContain("Scenario not found");
    });

    it("returns error when country profile is not found", async () => {
      const result = await createController().executeModification("sap", "single-line-invoice", "ZZ", "ACME", BOD_FILE);
      expect(result.success).toBe(false);
      expect(result.error).toContain("Country profile not found");
    });

    it("reports overwrite when output file already exists", async () => {
      const c = createController();
      await c.executeModification("sap", "single-line-invoice", "DE", "ACME", BOD_FILE);
      const result = await c.executeModification("sap", "single-line-invoice", "DE", "ACME", BOD_FILE);
      expect(result.success).toBe(true);
      expect(result.overwriteRequired).toBe(true);
    });

    it("produces valid XML output", async () => {
      const result = await createController().executeModification("sap", "single-line-invoice", "DE", "ACME", BOD_FILE);
      expect(result.success).toBe(true);
      const content = fs.readFileSync(result.outputFilePath!, "utf-8");
      expect(content).toContain("<SyncInvoice");
    });
  });
});
