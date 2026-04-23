import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as path from "path";
import { ConfigLoader } from "./config-loader";

const TEST_DIR = path.join("test-fixtures", "config-loader");
const ERP_DIR = path.join(TEST_DIR, "erps");
const COUNTRY_DIR = path.join(TEST_DIR, "countries");

function writeJson(dir: string, filename: string, data: unknown) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, filename), JSON.stringify(data), "utf-8");
}

function cleanup() {
  fs.rmSync(TEST_DIR, { recursive: true, force: true });
}

describe("ConfigLoader", () => {
  beforeEach(cleanup);
  afterEach(cleanup);

  describe("loadERPs", () => {
    it("returns empty array when directory does not exist", () => {
      const loader = new ConfigLoader(ERP_DIR, COUNTRY_DIR);
      expect(loader.loadERPs()).toEqual([]);
    });

    it("loads valid ERP config files", () => {
      writeJson(ERP_DIR, "sap.json", { id: "sap", name: "SAP" });
      const loader = new ConfigLoader(ERP_DIR, COUNTRY_DIR);
      const erps = loader.loadERPs();
      expect(erps).toHaveLength(1);
      expect(erps[0].id).toBe("sap");
    });

    it("skips malformed JSON files", () => {
      fs.mkdirSync(ERP_DIR, { recursive: true });
      fs.writeFileSync(path.join(ERP_DIR, "bad.json"), "not json{{{", "utf-8");
      const loader = new ConfigLoader(ERP_DIR, COUNTRY_DIR);
      expect(loader.loadERPs()).toEqual([]);
    });

    it("skips JSON files with missing required fields", () => {
      writeJson(ERP_DIR, "incomplete.json", { id: "x" }); // missing name
      const loader = new ConfigLoader(ERP_DIR, COUNTRY_DIR);
      expect(loader.loadERPs()).toEqual([]);
    });

    it("ignores non-json files", () => {
      fs.mkdirSync(ERP_DIR, { recursive: true });
      fs.writeFileSync(path.join(ERP_DIR, "readme.txt"), "hello", "utf-8");
      const loader = new ConfigLoader(ERP_DIR, COUNTRY_DIR);
      expect(loader.loadERPs()).toEqual([]);
    });
  });

  describe("loadCountries", () => {
    it("returns empty array when directory does not exist", () => {
      const loader = new ConfigLoader(ERP_DIR, COUNTRY_DIR);
      expect(loader.loadCountries()).toEqual([]);
    });

    it("loads valid country profile files", () => {
      writeJson(COUNTRY_DIR, "DE.json", {
        countryCode: "DE",
        countryName: "Germany",
        currency: "EUR",
        nameFields: { companyName: "Beispiel GmbH" },
        additionalFields: { taxIdPrefix: "DE" },
      });
      const loader = new ConfigLoader(ERP_DIR, COUNTRY_DIR);
      const countries = loader.loadCountries();
      expect(countries).toHaveLength(1);
      expect(countries[0].countryCode).toBe("DE");
      expect(countries[0].currency).toBe("EUR");
    });

    it("skips country profiles with missing required fields", () => {
      writeJson(COUNTRY_DIR, "bad.json", { countryCode: "XX" }); // missing other fields
      const loader = new ConfigLoader(ERP_DIR, COUNTRY_DIR);
      expect(loader.loadCountries()).toEqual([]);
    });
  });

  describe("getERP", () => {
    it("returns the matching ERP config", () => {
      writeJson(ERP_DIR, "sap.json", { id: "sap", name: "SAP" });
      const loader = new ConfigLoader(ERP_DIR, COUNTRY_DIR);
      const erp = loader.getERP("sap");
      expect(erp).toBeDefined();
      expect(erp!.id).toBe("sap");
    });

    it("returns undefined for unknown ERP id", () => {
      const loader = new ConfigLoader(ERP_DIR, COUNTRY_DIR);
      expect(loader.getERP("nonexistent")).toBeUndefined();
    });
  });

  describe("getCountryProfile", () => {
    it("returns the matching country profile", () => {
      writeJson(COUNTRY_DIR, "US.json", {
        countryCode: "US",
        countryName: "United States",
        currency: "USD",
        nameFields: { companyName: "Acme Inc" },
        additionalFields: {},
      });
      const loader = new ConfigLoader(ERP_DIR, COUNTRY_DIR);
      const profile = loader.getCountryProfile("US");
      expect(profile).toBeDefined();
      expect(profile!.currency).toBe("USD");
    });

    it("returns undefined for unknown country code", () => {
      const loader = new ConfigLoader(ERP_DIR, COUNTRY_DIR);
      expect(loader.getCountryProfile("ZZ")).toBeUndefined();
    });
  });
});
