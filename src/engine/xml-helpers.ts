/**
 * XML Tree Navigation and Manipulation Helpers
 *
 * Works with fast-xml-parser's preserveOrder format where the parsed BOD
 * is an array of node objects. Each node has a tag-name key whose value is
 * an array of children, and an optional `:@` key for attributes.
 * Text content lives in `{ "#text": "..." }` child nodes.
 */

// The node shape used by fast-xml-parser in preserveOrder mode
export type PreserveOrderNode = Record<string, unknown>;

/** Deep-clone a value using structured clone. */
export function deepClone<T>(value: T): T {
  return structuredClone(value);
}

/**
 * Return the element tag name of a preserveOrder node (ignoring #text and :@).
 */
export function getTagName(node: PreserveOrderNode): string | undefined {
  for (const key of Object.keys(node)) {
    if (key !== "#text" && key !== ":@") return key;
  }
  return undefined;
}

/**
 * Walk the preserveOrder tree following an xpath like "Invoice/InvoiceLine".
 * Returns the parent array, matched nodes, and the final tag name.
 */
export function findByXPath(
  nodes: PreserveOrderNode[],
  xpath: string,
): { parent: PreserveOrderNode[]; matches: PreserveOrderNode[]; tagName: string } | null {
  const segments = xpath.split("/");
  let current: PreserveOrderNode[] = nodes;

  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i];
    const found = current.find((n) => getTagName(n) === seg);
    if (!found) return null;
    current = found[seg] as PreserveOrderNode[];
    if (!Array.isArray(current)) return null;
  }

  const tagName = segments[segments.length - 1];
  const matches = current.filter((n) => getTagName(n) === tagName);
  if (matches.length === 0) return null;

  return { parent: current, matches, tagName };
}

/**
 * Search the entire tree (depth-first) for all nodes with a given tag name.
 * Returns `{ parent, node }` pairs so callers can mutate in-place.
 */
export function findAllByTag(
  nodes: PreserveOrderNode[],
  tagName: string,
): Array<{ parent: PreserveOrderNode[]; node: PreserveOrderNode }> {
  const results: Array<{ parent: PreserveOrderNode[]; node: PreserveOrderNode }> = [];

  function walk(arr: PreserveOrderNode[]) {
    for (const node of arr) {
      const tag = getTagName(node);
      if (tag === tagName) {
        results.push({ parent: arr, node });
      }
      if (tag && Array.isArray(node[tag])) {
        walk(node[tag] as PreserveOrderNode[]);
      }
    }
  }

  walk(nodes);
  return results;
}

/** Set the text content of a preserveOrder node. */
export function setTextContent(node: PreserveOrderNode, tag: string, text: string): void {
  const children = node[tag] as PreserveOrderNode[];
  if (!Array.isArray(children)) return;
  const textNode = children.find((c) => "#text" in c && Object.keys(c).length === 1);
  if (textNode) {
    textNode["#text"] = text;
  } else {
    children.push({ "#text": text });
  }
}

/** Get the text content of a child element by tag name. */
export function getChildText(parentChildren: PreserveOrderNode[], childTag: string): string | undefined {
  for (const child of parentChildren) {
    if (getTagName(child) === childTag) {
      const inner = child[childTag] as PreserveOrderNode[];
      if (!Array.isArray(inner)) continue;
      const textNode = inner.find((c) => "#text" in c);
      if (textNode) return String(textNode["#text"]);
    }
  }
  return undefined;
}

/** Set the text of all child elements matching a tag name. */
export function setChildText(parentChildren: PreserveOrderNode[], childTag: string, value: string): void {
  for (const child of parentChildren) {
    if (getTagName(child) === childTag) {
      setTextContent(child, childTag, value);
    }
  }
}

/**
 * Navigate to a parent container following path segments, searching
 * deeper into the tree if a direct match isn't found at the current level.
 */
export function findParentContainer(
  nodes: PreserveOrderNode[],
  segments: string[],
): PreserveOrderNode[] | null {
  if (segments.length === 0) return nodes;

  let current: PreserveOrderNode[] = nodes;

  for (const seg of segments) {
    let found = current.find((n) => getTagName(n) === seg);

    if (!found) {
      for (const node of current) {
        const tag = getTagName(node);
        if (tag && Array.isArray(node[tag])) {
          found = (node[tag] as PreserveOrderNode[]).find(
            (n) => getTagName(n) === seg,
          );
          if (found) break;
        }
      }
    }

    if (!found) return null;
    current = found[seg] as PreserveOrderNode[];
    if (!Array.isArray(current)) return null;
  }

  return current;
}
