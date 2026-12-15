import {
  SyntaxKind,
  applyEdits,
  createScanner,
  findNodeAtLocation,
  modify,
  parseTree,
} from "jsonc-parser";

/** Edit just the property and one delimiter. jsonc-parser's default removal
 * leaves `{,}` for a sole property with a trailing comma, and can swallow an
 * adjacent comment. Use syntax offsets; comments can themselves contain commas. */
export function editProperty(text: string, key: string[], value: unknown): string {
  const input = text.replace(/^\uFEFF/, " ");
  if (value !== undefined) return applyEdits(text, modify(input, key, value, {}));
  const tree = parseTree(input, [], { allowTrailingComma: true });
  if (!tree) throw new Error("Expected JSONC document");
  const property = findNodeAtLocation(tree, key)?.parent;
  if (!property) return text;
  const siblings = property.parent?.children;
  if (!siblings || property.type !== "property") throw new Error("Expected JSONC property");
  const edits = [{ offset: property.offset, length: property.length, content: "" }];
  const scanner = createScanner(input, true);
  const commaAt = (offset: number) => {
    scanner.setPosition(offset);
    if (scanner.scan() !== SyntaxKind.CommaToken) return false;
    edits.push({ offset: scanner.getTokenOffset(), length: 1, content: "" });
    return true;
  };
  const previous = siblings[siblings.indexOf(property) - 1];
  if (
    !commaAt(property.offset + property.length) &&
    previous &&
    !commaAt(previous.offset + previous.length)
  )
    throw new Error("Missing JSONC delimiter");
  return applyEdits(text, edits);
}
