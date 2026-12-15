import type Parser from 'web-tree-sitter';
import { SyntaxNodeRange, TextObjectKind } from '../core/types';

/**
 * Language-agnostic + language-specific AST node classification matching Helix's `textobjects.scm` queries.
 * Solves `vscode-helix`'s biggest limitation: genuine inner vs. around AST textobjects (`mif` vs `maf`,
 * `mit` vs `mat`, `mia` vs `maa`, `mic` vs `mac`) across TS, JS, Python, Rust, Go, C, C++, Java, Ruby, etc.
 */

export const LANGUAGE_TO_WASM: Record<string, string> = {
  typescript: 'tree-sitter-typescript.wasm',
  typescriptreact: 'tree-sitter-tsx.wasm',
  javascript: 'tree-sitter-javascript.wasm',
  javascriptreact: 'tree-sitter-javascript.wasm',
  python: 'tree-sitter-python.wasm',
  rust: 'tree-sitter-rust.wasm',
  go: 'tree-sitter-go.wasm',
  c: 'tree-sitter-c.wasm',
  cpp: 'tree-sitter-cpp.wasm',
  java: 'tree-sitter-java.wasm',
  json: 'tree-sitter-json.wasm',
  jsonc: 'tree-sitter-json.wasm',
  html: 'tree-sitter-html.wasm',
  css: 'tree-sitter-css.wasm',
  shellscript: 'tree-sitter-bash.wasm',
  bash: 'tree-sitter-bash.wasm',
  ruby: 'tree-sitter-ruby.wasm',
  csharp: 'tree-sitter-c_sharp.wasm',
  php: 'tree-sitter-php.wasm',
  yaml: 'tree-sitter-yaml.wasm',
  toml: 'tree-sitter-toml.wasm',
};

const FUNCTION_NODE_TYPES = new Set([
  'function_declaration',
  'function_definition',
  'function_expression',
  'function_item',
  'arrow_function',
  'method_definition',
  'method_declaration',
  'func_literal',
  'closure_expression',
  'lambda',
  'method',
  'singleton_method',
  'function',
  'generator_function_declaration',
  'generator_function',
]);

const CLASS_NODE_TYPES = new Set([
  'class_declaration',
  'class_definition',
  'class_expression',
  'interface_declaration',
  'type_alias_declaration',
  'enum_declaration',
  'struct_item',
  'enum_item',
  'trait_item',
  'impl_item',
  'type_item',
  'type_declaration',
  'struct_specifier',
  'class_specifier',
  'enum_specifier',
  'record_declaration',
  'module',
  'class',
]);

const COMMENT_NODE_TYPES = new Set([
  'comment',
  'line_comment',
  'block_comment',
  'doc_comment',
]);

const PARAMETER_CONTAINER_TYPES = new Set([
  'formal_parameters',
  'parameters',
  'parameter_list',
  'arguments',
  'argument_list',
  'type_parameters',
  'type_arguments',
  'closure_parameters',
]);

const ENTRY_NODE_TYPES = new Set([
  'pair',
  'property',
  'shorthand_property_identifier',
  'field_initializer',
  'keyed_element',
  'dictionary_splat',
  'block_mapping_pair',
]);

export function matchesTextObjectKind(node: Parser.SyntaxNode, kind: TextObjectKind): boolean {
  const t = node.type;
  switch (kind) {
    case 'function':
      return FUNCTION_NODE_TYPES.has(t);
    case 'class':
      return CLASS_NODE_TYPES.has(t);
    case 'comment':
      return COMMENT_NODE_TYPES.has(t);
    case 'entry':
      return ENTRY_NODE_TYPES.has(t);
    case 'parameter':
      return (
        node.isNamed &&
        node.parent !== null &&
        PARAMETER_CONTAINER_TYPES.has(node.parent.type)
      );
    case 'test':
      if (!FUNCTION_NODE_TYPES.has(t)) return false;
      return isTestNode(node);
    default:
      return false;
  }
}

function isTestNode(node: Parser.SyntaxNode): boolean {
  const nameNode = node.childForFieldName('name');
  if (nameNode && /^test[_A-Z]|_test$/i.test(nameNode.text)) {
    return true;
  }
  // Check preceding attribute/decorator (e.g., #[test] in Rust, @pytest in Python)
  let prev = node.previousNamedSibling;
  while (prev && (prev.type === 'attribute_item' || prev.type === 'decorator')) {
    if (/test/i.test(prev.text)) return true;
    prev = prev.previousNamedSibling;
  }
  // Check JS/TS it("...", () => {}) / test("...", () => {})
  if (node.parent?.type === 'arguments' && node.parent.parent?.type === 'call_expression') {
    const fn = node.parent.parent.childForFieldName('function');
    if (fn && /^(it|test|describe)$/.test(fn.text)) return true;
  }
  return false;
}

/**
 * Compute exact inner or around span for a matched AST node.
 */
export function extractTextObjectRange(
  node: Parser.SyntaxNode,
  kind: TextObjectKind,
  inner: boolean,
  source: string,
): SyntaxNodeRange {
  if (!inner) {
    if (kind === 'parameter') {
      return expandParameterAround(node, source);
    }
    return { start: node.startIndex, end: node.endIndex, type: node.type };
  }

  // Inner ranges:
  if (kind === 'function' || kind === 'test' || kind === 'class') {
    const body =
      node.childForFieldName('body') ??
      node.namedChildren.find((c) =>
        /block|body|statement_block|compound_statement|class_body|interface_body|declaration_list|field_declaration_list|object_type/.test(
          c.type,
        ),
      );

    if (body) {
      let start = body.startIndex;
      let end = body.endIndex;
      // Strip surrounding `{ ... }` for brace-delimited bodies so `mif` selects the true inner body!
      if (source[start] === '{' && source[end - 1] === '}') {
        start++;
        end--;
        if (source[start] === '\r' && source[start + 1] === '\n') start += 2;
        else if (source[start] === '\n') start += 1;
        while (end > start && (source[end - 1] === ' ' || source[end - 1] === '\t')) end--;
      }
      return { start, end: Math.max(start, end), type: body.type };
    }
  }

  if (kind === 'comment') {
    let start = node.startIndex;
    let end = node.endIndex;
    const text = source.slice(start, end);
    if (text.startsWith('/*') && text.endsWith('*/')) {
      start += 2;
      end -= 2;
    } else if (text.startsWith('//')) {
      start += 2;
      if (source[start] === '/') start++;
    } else if (text.startsWith('#')) {
      start += 1;
    } else if (text.startsWith('--')) {
      start += 2;
    }
    while (start < end && source[start] === ' ') start++;
    while (end > start && source[end - 1] === ' ') end--;
    return { start, end: Math.max(start, end), type: node.type };
  }

  if (kind === 'entry') {
    const val = node.childForFieldName('value');
    if (val) {
      return { start: val.startIndex, end: val.endIndex, type: val.type };
    }
  }

  return { start: node.startIndex, end: node.endIndex, type: node.type };
}

function expandParameterAround(node: Parser.SyntaxNode, source: string): SyntaxNodeRange {
  let start = node.startIndex;
  let end = node.endIndex;

  // Include trailing comma + whitespace if followed by another sibling, else leading comma
  const nextSib = node.nextSibling;
  if (nextSib && nextSib.text === ',') {
    end = nextSib.endIndex;
    while (end < source.length && (source[end] === ' ' || source[end] === '\t')) end++;
  } else {
    const prevSib = node.previousSibling;
    if (prevSib && prevSib.text === ',') {
      start = prevSib.startIndex;
    }
  }

  return { start, end, type: node.type };
}
