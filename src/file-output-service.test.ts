import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as path from "path";
import { buildFilename, fileExists, save } from "./file-output-service";
import type { OutputMetadata, ParsedBOD } from "./types";

const TEST_OUTPUT_DIR = path.join(__dirname, "..", "test-fixtures", "output-test");

/** Minimal valid ParsedBOD that fast-xml-parser preserveOrder produces. */
const sampleBod: ParsedBOD = [
  { Invoice: [{ InvoiceLine: [{ "#text": "1" }] }] },
] as unknown as ParsedBOD;

beforeEach(() => {
  if (!fs.existsSync(TEST_OUTPUT_DIR)) {
    fs.mkdirSync(TEST_OUTPUT_DIR, { recursive: true });
  }
});

afterEach(() => {
  if (fs.existsSync(TEST_OUTPUT_DIR)) {
    fs.rmSync(TEST_OUTPUT_DIR, { recursive: true, force: true });
  }
});

describe("buildFilename", () => {
  it("constructs filename in {country}-{erp}-{scenario}-{accountingEntity}.xml format", () => {
    const meta: OutputMetadata = {
      country: "Germany",
      erp: "M3",
      scenario: "Invoice with single line",
      accountingEntity: "ACME",
    };
    expect(buildFilename(meta)).toBe("Germany-M3-Invoice with single line-ACME.xml");
  });

  it("preserves spaces within individual metadata fields", () => {
    const meta: OutputMetadata = {
      country: "United States",
      erp: "SAP",
      scenario: "Credit Note",
      accountingEntity: "CORP-01",
    };
    expect(buildFilename(meta)).toBe("United States-SAP-Credit Note-CORP-01.xml");
  });
});

describe("fileExists", () => {
  it("returns true when the file exists", () => {
    const filePath = path.join(TEST_OUTPUT_DIR, "exists.xml");
    fs.writeFileSync(filePath, "<root/>", "utf-8");
    expect(fileExists(filePath)).toBe(true);
  });

  it("returns false when the file does not exist", () => {
    const filePath = path.join(TEST_OUTPUT_DIR, "nope.xml");
    expect(fileExists(filePath)).toBe(false);
  });
});

describe("save", () => {
  it("saves a BOD to the output directory and returns success", () => {
    const meta: OutputMetadata = {
      country: "DE",
      erp: "M3",
      scenario: "Invoice",
      accountingEntity: "TEST",
    };
    const result = save(sampleBod, TEST_OUTPUT_DIR, meta);

    expect(result.success).toBe(true);
    expect(result.overwritten).toBe(false);
    expect(result.filePath).toBe(path.join(TEST_OUTPUT_DIR, "DE-M3-Invoice-TEST.xml"));
    expect(fs.existsSync(result.filePath)).toBe(true);
  });

  it("reports overwritten=true when file already exists", () => {
    const meta: OutputMetadata = {
      country: "DE",
      erp: "SAP",
      scenario: "Invoice",
      accountingEntity: "OVR",
    };
    save(sampleBod, TEST_OUTPUT_DIR, meta);
    const result = save(sampleBod, TEST_OUTPUT_DIR, meta);

    expect(result.success).toBe(true);
    expect(result.overwritten).toBe(true);
  });

  it("creates the output directory if it does not exist", () => {
    const nestedDir = path.join(TEST_OUTPUT_DIR, "nested", "deep");
    const meta: OutputMetadata = {
      country: "IN",
      erp: "LN",
      scenario: "PO",
      accountingEntity: "NEW",
    };
    const result = save(sampleBod, nestedDir, meta);

    expect(result.success).toBe(true);
    expect(fs.existsSync(result.filePath)).toBe(true);
  });

  it("returns an error result when write fails", () => {
    const blockingFile = path.join(TEST_OUTPUT_DIR, "blocker");
    fs.writeFileSync(blockingFile, "x", "utf-8");
    const badDir = path.join(blockingFile, "subdir");

    const meta: OutputMetadata = {
      country: "US",
      erp: "SAP",
      scenario: "Inv",
      accountingEntity: "ERR",
    };
    const result = save(sampleBod, badDir, meta);

    expect(result.success).toBe(false);
    expect(result.error).toBeDefined();
  });
});
