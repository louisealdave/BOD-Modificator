/**
 * Document Metadata
 *
 * Applies unique document IDs, dates, and action codes to a parsed BOD.
 * Persists an incremental counter per country in config/counters.json.
 */

import * as fs from "fs";
import * as path from "path";
import type { ParsedBOD } from "../types";
import {
  type PreserveOrderNode,
  getTagName,
  findAllByTag,
  setTextContent,
} from "./xml-helpers";

/** Counter file path — resolved relative to compiled source. */
const COUNTER_FILE = path.resolve(__dirname, "..", "..", "config", "counters.json");

/** Read the current counter for a country, increment it, save, and return the new value. */
function getNextCounterId(countryCode: string): number {
  let counters: Record<string, number> = {};
  try {
    if (fs.existsSync(COUNTER_FILE)) {
      counters = JSON.parse(fs.readFileSync(COUNTER_FILE, "utf-8"));
    }
  } catch {
    counters = {};
  }
  const next = (counters[countryCode] ?? 0) + 1;
  counters[countryCode] = next;
  try {
    const dir = path.dirname(COUNTER_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(COUNTER_FILE, JSON.stringify(counters, null, 2), "utf-8");
  } catch {
    // best-effort persist
  }
  return next;
}

/**
 * Apply document metadata to a parsed BOD (mutates in place).
 * Sets BODID, DocumentID > ID, DocumentDateTime, variationID, and ActionExpression actionCode.
 */
export function applyDocumentMetadata(
  bod: ParsedBOD,
  countryCode: string,
  erpId: string,
  skipDocumentIdText: boolean = false,
): ParsedBOD {
  const nodes = bod as unknown as PreserveOrderNode[];
  if (!Array.isArray(nodes)) return bod;

  const today = new Date();
  const yyyy = today.getFullYear().toString();
  const mm = String(today.getMonth() + 1).padStart(2, "0");
  const dd = String(today.getDate()).padStart(2, "0");
  const dateToday = `${yyyy}${mm}${dd}`;
  const isoDate = `${yyyy}-${mm}-${dd}T00:00:00Z`;

  let incrementalId = getNextCounterId(countryCode);

  const formatId = () => {
    const id = String(incrementalId).padStart(2, "0");
    if (countryCode === "IN") {
      // India GST IRP: max 16 chars, A-Z 0-9 / - _ only
      return `INV/${dateToday}/${id}`;
    }
    return `${countryCode}-${erpId.toUpperCase()}-${dateToday}-${id}`;
  };

  // Set BODID
  const mainId = formatId();
  for (const { node } of findAllByTag(nodes, "BODID")) {
    setTextContent(node, "BODID", mainId);
  }

  // Set DisplayID to match BODID
  for (const { node } of findAllByTag(nodes, "DisplayID")) {
    setTextContent(node, "DisplayID", mainId);
  }

  // Set DocumentID > ID text and variationID attribute
  for (const { node } of findAllByTag(nodes, "DocumentID")) {
    const children = node["DocumentID"] as PreserveOrderNode[];
    if (!Array.isArray(children)) continue;
    for (const child of children) {
      if (getTagName(child) === "ID") {
        if (!skipDocumentIdText) {
          setTextContent(child, "ID", formatId());
        }
        const attrs = child[":@"] as Record<string, string> | undefined;
        if (attrs) {
          attrs["@_variationID"] = String(Date.now() + incrementalId);
        }
        incrementalId++;
      }
    }
  }

  // Set DocumentDateTime to today's ISO date
  for (const { node } of findAllByTag(nodes, "DocumentDateTime")) {
    setTextContent(node, "DocumentDateTime", isoDate);
  }

  // Set ActionExpression actionCode to "Replace"
  for (const { node } of findAllByTag(nodes, "ActionExpression")) {
    const attrs = node[":@"] as Record<string, string> | undefined;
    if (attrs) {
      attrs["@_actionCode"] = "Replace";
    }
  }

  return bod;
}
