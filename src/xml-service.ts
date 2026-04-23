import { XMLParser, XMLBuilder } from "fast-xml-parser";
import type { ParsedBOD } from "./types";

/**
 * Shared options that must stay in sync between parser and builder
 * to guarantee round-trip fidelity.
 */
const sharedOptions = {
  attributeNamePrefix: "@_",
  ignoreAttributes: false,
  preserveOrder: true,
  textNodeName: "#text",
  cdataPropName: "__cdata",
  commentPropName: "__comment",
  processEntities: true,
} as const;

const parser = new XMLParser({
  ...sharedOptions,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
  ignoreDeclaration: false,
  ignorePiTags: false,
});

const builder = new XMLBuilder({
  ...sharedOptions,
  format: true,
  indentBy: "  ",
  suppressEmptyNode: false,
  suppressBooleanAttributes: false,
});

/**
 * Parse a BOD XML string into a JS object.
 * Throws if the input is not valid XML.
 */
export function parse(xml: string): ParsedBOD {
  if (!xml || xml.trim().length === 0) {
    throw new Error("XML input must not be empty");
  }
  const result = parser.parse(xml);
  if (result === undefined || result === null) {
    throw new Error("Failed to parse XML: result is empty");
  }
  return result as ParsedBOD;
}

/**
 * Serialize a parsed BOD object back to an XML string.
 * Re-parses with trimValues to strip whitespace-only text nodes
 * that cause double-indentation in the output.
 */
export function serialize(bod: ParsedBOD): string {
  // First pass: build without formatting to get raw XML
  const rawBuilder = new XMLBuilder({
    ...sharedOptions,
    format: false,
    suppressEmptyNode: false,
    suppressBooleanAttributes: false,
  });
  const rawXml = rawBuilder.build(bod);

  // Re-parse with trimValues to strip whitespace artifacts
  const trimParser = new XMLParser({
    ...sharedOptions,
    parseTagValue: false,
    parseAttributeValue: false,
    trimValues: true,
    ignoreDeclaration: false,
    ignorePiTags: false,
  });
  const trimmed = trimParser.parse(rawXml);

  // Final build with formatting
  return builder.build(trimmed);
}
