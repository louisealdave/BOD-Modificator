import { describe, it, expect } from "vitest";
import { parse, serialize } from "./xml-service";

describe("xml-service", () => {
  const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:example">
  <Header id="H1">
    <Date>2024-01-01</Date>
  </Header>
  <Line num="1">
    <Amount currency="EUR">100.00</Amount>
  </Line>
</Invoice>`;

  it("should parse valid XML into a non-empty object", () => {
    const result = parse(sampleXml);
    expect(result).toBeDefined();
    expect(Array.isArray(result) ? result.length : Object.keys(result).length).toBeGreaterThan(0);
  });

  it("should throw on empty XML input", () => {
    expect(() => parse("")).toThrow("XML input must not be empty");
    expect(() => parse("   ")).toThrow("XML input must not be empty");
  });

  it("should serialize a parsed BOD back to XML string", () => {
    const parsed = parse(sampleXml);
    const xml = serialize(parsed);
    expect(typeof xml).toBe("string");
    expect(xml.length).toBeGreaterThan(0);
    expect(xml).toContain("Invoice");
    expect(xml).toContain("Header");
  });

  it("should preserve attributes through round-trip", () => {
    const parsed = parse(sampleXml);
    const serialized = serialize(parsed);
    // Attributes and element structure are preserved; whitespace text nodes
    // may differ because the builder reformats indentation.
    expect(serialized).toContain('id="H1"');
    expect(serialized).toContain('num="1"');
    expect(serialized).toContain('currency="EUR"');
    expect(serialized).toContain('xmlns="urn:example"');
    expect(serialized).toContain("2024-01-01");
    expect(serialized).toContain("100.00");
  });

  it("should preserve element order through round-trip", () => {
    const xml = `<Root><First>1</First><Second>2</Second><Third>3</Third></Root>`;
    const serialized = serialize(parse(xml));
    // Elements must appear in the same order
    const firstIdx = serialized.indexOf("<First>");
    const secondIdx = serialized.indexOf("<Second>");
    const thirdIdx = serialized.indexOf("<Third>");
    expect(firstIdx).toBeLessThan(secondIdx);
    expect(secondIdx).toBeLessThan(thirdIdx);
  });

  it("should handle XML with namespaces", () => {
    const xml = `<ns:Root xmlns:ns="urn:test"><ns:Child>value</ns:Child></ns:Root>`;
    const parsed = parse(xml);
    const serialized = serialize(parsed);
    expect(serialized).toContain("ns:Root");
    expect(serialized).toContain("ns:Child");
  });
});
