/**
 * Scenario Modification Actions
 *
 * Applies set, multiply, remove, and add operations to a parsed BOD
 * based on scenario modification instructions.
 */

import type { ParsedBOD, ScenarioDefinition, ScenarioModification } from "../types";
import {
  type PreserveOrderNode,
  deepClone,
  getTagName,
  findByXPath,
  setTextContent,
  findParentContainer,
} from "./xml-helpers";

// -- Individual actions -----------------------------------------------------

function applySet(
  nodes: PreserveOrderNode[],
  mod: ScenarioModification,
): void {
  const result = findByXPath(nodes, mod.xpath);
  if (!result) return;

  const count = typeof mod.value === "string" ? parseInt(mod.value, 10) : (mod.value ?? 1);
  const { parent, matches } = result;

  if (isNaN(count) || count < 0) return;

  const toRemove = new Set<PreserveOrderNode>();
  let seen = 0;
  for (const m of matches) {
    seen++;
    if (seen > count) toRemove.add(m);
  }

  for (let i = parent.length - 1; i >= 0; i--) {
    if (toRemove.has(parent[i])) parent.splice(i, 1);
  }
}

function applyMultiply(
  nodes: PreserveOrderNode[],
  mod: ScenarioModification,
): void {
  const result = findByXPath(nodes, mod.xpath);
  if (!result) return;

  const targetCount = mod.count ?? 1;
  const { parent, matches, tagName } = result;
  const currentCount = matches.length;

  if (targetCount <= currentCount) return;

  let lastIndex = -1;
  for (let i = 0; i < parent.length; i++) {
    if (getTagName(parent[i]) === tagName) lastIndex = i;
  }

  const template = matches[0];
  const toAdd = targetCount - currentCount;

  for (let i = 0; i < toAdd; i++) {
    const clone = deepClone(template);
    updateLineNumber(clone, tagName, currentCount + i + 1);
    parent.splice(lastIndex + 1 + i, 0, clone);
  }
}

/** Update the LineNumber text in a cloned InvoiceLine node. */
function updateLineNumber(
  node: PreserveOrderNode,
  tagName: string,
  lineNum: number,
): void {
  const children = node[tagName] as PreserveOrderNode[] | undefined;
  if (!Array.isArray(children)) return;

  for (const child of children) {
    if (getTagName(child) === "LineNumber") {
      setTextContent(child, "LineNumber", String(lineNum));
      return;
    }
  }
}

function applyRemove(
  nodes: PreserveOrderNode[],
  mod: ScenarioModification,
): void {
  const result = findByXPath(nodes, mod.xpath);
  if (!result) return;

  const { parent, matches } = result;
  const toRemove = new Set(matches);

  for (let i = parent.length - 1; i >= 0; i--) {
    if (toRemove.has(parent[i])) parent.splice(i, 1);
  }
}

function applyAdd(
  nodes: PreserveOrderNode[],
  mod: ScenarioModification,
): void {
  const segments = mod.xpath.split("/");
  const newTagName = segments[segments.length - 1];
  const parentPath = segments.slice(0, -1);

  const parentContainer = findParentContainer(nodes, parentPath);
  if (!parentContainer) return;

  const newNode: PreserveOrderNode = {
    [newTagName]: [{ "#text": mod.value != null ? String(mod.value) : "" }],
  };
  parentContainer.push(newNode);
}

// -- Routing ----------------------------------------------------------------

function applyModification(
  nodes: PreserveOrderNode[],
  mod: ScenarioModification,
): void {
  let result = findByXPath(nodes, mod.xpath);

  // If not found at this level, search one level deeper (e.g. inside DataArea)
  if (!result) {
    for (const node of nodes) {
      const tag = getTagName(node);
      if (tag) {
        const children = node[tag] as PreserveOrderNode[];
        if (Array.isArray(children)) {
          result = findByXPath(children, mod.xpath);
          if (result) {
            nodes = children;
            break;
          }
        }
      }
    }
  }

  if (!result && mod.action !== "add") return;

  switch (mod.action) {
    case "set":      applySet(nodes, mod); break;
    case "multiply": applyMultiply(nodes, mod); break;
    case "remove":   applyRemove(nodes, mod); break;
    case "add":      applyAdd(nodes, mod); break;
  }
}

// -- Public API -------------------------------------------------------------

/** Apply scenario modifications to a parsed BOD (mutates in place). */
export function applyScenario(
  bod: ParsedBOD,
  scenario: ScenarioDefinition,
): ParsedBOD {
  const nodes = bod as unknown as PreserveOrderNode[];
  if (!Array.isArray(nodes)) return bod;

  // Find the root element (skip ?xml declaration)
  let rootChildren: PreserveOrderNode[] = nodes;
  for (const node of nodes) {
    const tag = getTagName(node);
    if (tag && tag !== "?xml") {
      rootChildren = node[tag] as PreserveOrderNode[];
      break;
    }
  }

  for (const mod of scenario.modifications) {
    applyModification(rootChildren, mod);
  }

  return bod;
}
