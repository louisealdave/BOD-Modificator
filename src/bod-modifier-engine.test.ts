import { describe, it, expect } from "vitest";
import { parse, serialize } from "./xml-service";
import { modify, applyScenario, applyCountryProfile } from "./bod-modifier-engine";
import type {
  CountryProfile,
  ScenarioDefinition,
} from "./types";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const baseBodXml = `<?xml version="1.0" encoding="UTF-8"?>
<SyncInvoice>
  <DataArea>
    <Sync>
      <AccountingEntityID>MX</AccountingEntityID>
      <ActionCriteria>
        <ActionExpression actionCode="Replace">Replace</ActionExpression>
      </ActionCriteria>
    </Sync>
    <Invoice type="Invoice">
      <InvoiceHeader>
        <DocumentID agencyRole="Supplier">
          <ID variationID="123" accountingEntity="MX_M3">MX-DOC-001</ID>
        </DocumentID>
        <TotalAmount currencyID="MXN">3000.00</TotalAmount>
        <ShipToParty><Name>Old Ship Co</Name></ShipToParty>
        <BillToParty><Name>Old Bill Co</Name></BillToParty>
      </InvoiceHeader>
      <InvoiceLine><LineNumber>1</LineNumber></InvoiceLine>
    </Invoice>
  </DataArea>
</SyncInvoice>`;

const singleLineScenario: ScenarioDefinition = {
  id: "single-line-invoice",
  name: "Invoice with single line",
  description: "Produces a BOD with exactly one invoice line item",
  modifications: [
    { xpath: "Invoice/InvoiceLine", action: "set", value: "1" },
  ],
};

const multiLineScenario: ScenarioDefinition = {
  id: "multi-line-invoice",
  name: "Invoice with more than 10 lines",
  description: "Produces a BOD with 11 invoice line items",
  modifications: [
    { xpath: "Invoice/InvoiceLine", action: "multiply", count: 11 },
  ],
};

const deProfile: CountryProfile = {
  countryCode: "DE",
  countryName: "Germany",
  currency: "EUR",
  nameFields: { companyName: "Beispiel GmbH", contactName: "Max Mustermann" },
  additionalFields: { taxIdPrefix: "DE", dateFormat: "DD.MM.YYYY" },
};

const inProfile: CountryProfile = {
  countryCode: "IN",
  countryName: "India",
  currency: "INR",
  nameFields: { companyName: "Udaharana Pvt Ltd", contactName: "Priya Sharma" },
  additionalFields: { taxIdPrefix: "IN", dateFormat: "DD/MM/YYYY" },
};

/** Count occurrences of a tag in the serialized XML. */
function countTag(xml: string, tag: string): number {
  const regex = new RegExp(`<${tag}[\\s>]`, "g");
  return (xml.match(regex) || []).length;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("BODModifierEngine", () => {
  describe("applyScenario", () => {
    it("set action: single-line scenario keeps exactly 1 InvoiceLine", () => {
      const bod = parse(baseBodXml);
      const result = applyScenario(structuredClone(bod), singleLineScenario);
      const xml = serialize(result as any);
      expect(countTag(xml, "InvoiceLine")).toBe(1);
    });

    it("multiply action: multi-line scenario produces 11 InvoiceLines", () => {
      const bod = parse(baseBodXml);
      const result = applyScenario(structuredClone(bod), multiLineScenario);
      const xml = serialize(result as any);
      expect(countTag(xml, "InvoiceLine")).toBe(11);
    });

    it("remove action: removes matching elements", () => {
      const bod = parse(baseBodXml);
      const removeScenario: ScenarioDefinition = {
        id: "remove-lines",
        name: "Remove all lines",
        description: "Removes all InvoiceLine elements",
        modifications: [
          { xpath: "Invoice/InvoiceLine", action: "remove" },
        ],
      };
      const result = applyScenario(structuredClone(bod), removeScenario);
      const xml = serialize(result as any);
      expect(countTag(xml, "InvoiceLine")).toBe(0);
    });

    it("add action: adds a new element", () => {
      const bod = parse(baseBodXml);
      const addScenario: ScenarioDefinition = {
        id: "add-note",
        name: "Add note",
        description: "Adds a Note element to Invoice",
        modifications: [
          { xpath: "Invoice/Note", action: "add", value: "Test note" },
        ],
      };
      const result = applyScenario(structuredClone(bod), addScenario);
      const xml = serialize(result as any);
      expect(xml).toContain("<Note>");
      expect(xml).toContain("Test note");
    });
  });

  describe("applyCountryProfile", () => {
    it("overrides currency to EUR for DE profile", () => {
      const bod = parse(baseBodXml);
      const result = applyCountryProfile(structuredClone(bod), deProfile);
      const xml = serialize(result as any);
      expect(xml).toContain('currencyID="EUR"');
      expect(xml).not.toContain('currencyID="MXN"');
    });

    it("overrides company and contact names for DE profile", () => {
      const bod = parse(baseBodXml);
      const result = applyCountryProfile(structuredClone(bod), deProfile);
      const xml = serialize(result as any);
      expect(xml).toContain("Beispiel GmbH");
    });

    it("overrides currency to INR for IN profile", () => {
      const bod = parse(baseBodXml);
      const result = applyCountryProfile(structuredClone(bod), inProfile);
      const xml = serialize(result as any);
      expect(xml).toContain('currencyID="INR"');
      expect(xml).not.toContain('currencyID="MXN"');
    });
  });

  describe("modify (combined)", () => {
    it("applies both scenario and country profile", () => {
      const bod = parse(baseBodXml);
      const result = modify(bod, singleLineScenario, deProfile, "ACME-001");
      const xml = serialize(result as any);

      // Scenario: single line
      expect(countTag(xml, "InvoiceLine")).toBe(1);
      // Country: EUR
      expect(xml).toContain('currencyID="EUR"');
      expect(xml).toContain("Beispiel GmbH");
    });

    it("does not mutate the original base BOD", () => {
      const bod = parse(baseBodXml);
      const originalSerialized = serialize(bod as any);

      modify(bod, multiLineScenario, inProfile, "ENTITY-X");

      const afterSerialized = serialize(bod as any);
      expect(afterSerialized).toBe(originalSerialized);
    });

    it("produces valid XML that can be re-parsed", () => {
      const bod = parse(baseBodXml);
      const result = modify(bod, multiLineScenario, deProfile, "TEST-ENTITY");
      const xml = serialize(result as any);

      // Should not throw
      const reparsed = parse(xml);
      expect(reparsed).toBeDefined();
    });
  });
});
