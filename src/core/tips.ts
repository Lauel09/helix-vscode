/**
 * Curated catalog of 160+ practical Helix tips & reading-time pacing helpers.
 * Pure TypeScript (zero `vscode` imports) so every tip and timing rule is unit-tested.
 */

export type TipCategory =
  | 'Selection & Motions'
  | 'Goto & Navigation'
  | 'Multi-Cursor & Regex'
  | 'Surround & Textobjects'
  | 'Tree-sitter AST'
  | 'Editing & Formatting'
  | 'Registers & Macros'
  | 'Search & LSP'
  | 'Windows & Views'
  | 'Shell & Commands'
  | 'Markdown & Config';

export interface HelixTip {
  id: string;
  category: TipCategory;
  keys: string;
  text: string;
}

export const HELIX_TIPS: readonly HelixTip[] = [
  // === Selection & Motions (24) ===
  { id: 'sel-first', category: 'Selection & Motions', keys: 'select → act', text: 'Helix is selection-first: select text with motions, then act with d, c, or y.' },
  { id: 'sel-x', category: 'Selection & Motions', keys: 'x', text: 'Press x to select the whole line; press x again to extend down line by line.' },
  { id: 'sel-X', category: 'Selection & Motions', keys: 'X', text: 'Press X to extend your current selection to cover full line boundaries.' },
  { id: 'sel-alt-x', category: 'Selection & Motions', keys: 'Alt-x', text: 'Press Alt-x to shrink a multi-line selection to full lines inside it.' },
  { id: 'sel-v', category: 'Selection & Motions', keys: 'v', text: 'Press v to toggle Select mode so every motion extends your selection.' },
  { id: 'sel-semicolon', category: 'Selection & Motions', keys: ';', text: 'Press ; to collapse your selection down to a single cursor at its head.' },
  { id: 'sel-alt-semi', category: 'Selection & Motions', keys: 'Alt-;', text: 'Press Alt-; to flip selection anchor and head to edit the other end.' },
  { id: 'sel-alt-colon', category: 'Selection & Motions', keys: 'Alt-:', text: 'Press Alt-: to force every selection to face forward (anchor before head).' },
  { id: 'sel-percent', category: 'Selection & Motions', keys: '%', text: 'Press % to select the entire file—great before =, :sort, or y.' },
  { id: 'mot-w', category: 'Selection & Motions', keys: 'w', text: 'Press w to move forward to the start of the next word (with count: 3w).' },
  { id: 'mot-b', category: 'Selection & Motions', keys: 'b', text: 'Press b to jump backward to the start of the previous word.' },
  { id: 'mot-e', category: 'Selection & Motions', keys: 'e', text: 'Press e to jump forward to the end of the current or next word.' },
  { id: 'mot-W', category: 'Selection & Motions', keys: 'W', text: 'Use W (uppercase) to leap across whitespace-delimited WORDs like foo.bar(1).' },
  { id: 'mot-B', category: 'Selection & Motions', keys: 'B', text: 'Use B to jump backward across whole whitespace-delimited WORDs.' },
  { id: 'mot-E', category: 'Selection & Motions', keys: 'E', text: 'Use E to reach the end of a full whitespace-delimited WORD.' },
  { id: 'mot-subword-w', category: 'Selection & Motions', keys: 'Alt-w', text: 'Press Alt-w to step by subword inside camelCase and snake_case names.' },
  { id: 'mot-subword-b', category: 'Selection & Motions', keys: 'Alt-b', text: 'Press Alt-b to move backward by subword in camelCase or snake_case.' },
  { id: 'mot-subword-e', category: 'Selection & Motions', keys: 'Alt-e', text: 'Press Alt-e to jump to the end of the next camelCase/snake_case subword.' },
  { id: 'mot-f', category: 'Selection & Motions', keys: 'f<char>', text: 'Press f followed by any character to jump directly onto its next occurrence.' },
  { id: 'mot-t', category: 'Selection & Motions', keys: 't<char>', text: 'Press t followed by a character to stop just before its next occurrence.' },
  { id: 'mot-F', category: 'Selection & Motions', keys: 'F<char>', text: 'Press F<char> to search backward across lines onto a character.' },
  { id: 'mot-T', category: 'Selection & Motions', keys: 'T<char>', text: 'Press T<char> to jump backward right up to a character.' },
  { id: 'mot-alt-dot', category: 'Selection & Motions', keys: 'Alt-.', text: 'Press Alt-. to repeat your last f, F, t, or T character jump.' },
  { id: 'mot-counts', category: 'Selection & Motions', keys: '<n><motion>', text: 'Prefix almost any motion with a number—try 5j, 3w, or 2x.' },

  // === Goto & Navigation (20) ===
  { id: 'goto-gg', category: 'Goto & Navigation', keys: 'gg', text: 'Press gg to jump to line 1, or type 42gg to jump straight to line 42.' },
  { id: 'goto-ge', category: 'Goto & Navigation', keys: 'ge', text: 'Press ge to jump straight to the last line of the file.' },
  { id: 'goto-G', category: 'Goto & Navigation', keys: 'G', text: 'Type a line number then G (like 100G) to jump straight to that line.' },
  { id: 'goto-gh', category: 'Goto & Navigation', keys: 'gh', text: 'Press gh to jump to column 0 (start of the current line).' },
  { id: 'goto-gs', category: 'Goto & Navigation', keys: 'gs', text: 'Press gs to jump to the first non-whitespace character on the line.' },
  { id: 'goto-gl', category: 'Goto & Navigation', keys: 'gl', text: 'Press gl to jump to the end of the current line.' },
  { id: 'goto-gt', category: 'Goto & Navigation', keys: 'gt / gc / gb', text: 'Use gt, gc, and gb to jump to the top, center, or bottom of the viewport.' },
  { id: 'goto-gd', category: 'Goto & Navigation', keys: 'gd', text: 'Press gd to jump to the LSP definition of the symbol under the cursor.' },
  { id: 'goto-gD', category: 'Goto & Navigation', keys: 'gD', text: 'Press gD to jump to the declaration of the symbol under the cursor.' },
  { id: 'goto-gy', category: 'Goto & Navigation', keys: 'gy', text: 'Press gy to jump to the type definition of the symbol under the cursor.' },
  { id: 'goto-gr', category: 'Goto & Navigation', keys: 'gr', text: 'Press gr to list and jump to all references of the symbol under cursor.' },
  { id: 'goto-gi', category: 'Goto & Navigation', keys: 'gi', text: 'Press gi to jump to trait or interface implementations via LSP.' },
  { id: 'goto-H-L', category: 'Goto & Navigation', keys: 'H / L', text: 'Press H and L in Normal mode to switch to the previous or next editor tab.' },
  { id: 'goto-gn-gp', category: 'Goto & Navigation', keys: 'gn / gp', text: 'Press gn and gp to cycle forward and backward through open tabs.' },
  { id: 'goto-ga', category: 'Goto & Navigation', keys: 'ga', text: 'Press ga to toggle back to your previously active buffer.' },
  { id: 'goto-gm', category: 'Goto & Navigation', keys: 'gm', text: 'Press gm to jump to the last modified buffer.' },
  { id: 'goto-jump-save', category: 'Goto & Navigation', keys: 'Ctrl-s', text: 'Press Ctrl-s to save your current multi-cursor position onto the jumplist.' },
  { id: 'goto-jump-nav', category: 'Goto & Navigation', keys: 'Ctrl-o / Ctrl-i', text: 'Use Ctrl-o and Ctrl-i to step backward and forward through your jumplist.' },
  { id: 'goto-space-j', category: 'Goto & Navigation', keys: 'Space j', text: 'Press Space j to open the interactive jumplist picker.' },
  { id: 'goto-col', category: 'Goto & Navigation', keys: '<n>g|', text: 'Type a column number then g| (e.g. 40g|) to jump to that exact column.' },

  // === Multi-Cursor & Regex (22) ===
  { id: 'mc-s', category: 'Multi-Cursor & Regex', keys: 's', text: 'Press s to select all regex matches inside your current selection(s).' },
  { id: 'mc-S', category: 'Multi-Cursor & Regex', keys: 'S', text: 'Press S to split your selection on a regex delimiter (like , or \\s+).' },
  { id: 'mc-alt-s', category: 'Multi-Cursor & Regex', keys: 'Alt-s', text: 'Select multiple lines with x, then press Alt-s to put a cursor on every line.' },
  { id: 'mc-K', category: 'Multi-Cursor & Regex', keys: 'K', text: 'With multiple selections, press K to keep only selections matching a regex.' },
  { id: 'mc-alt-K', category: 'Multi-Cursor & Regex', keys: 'Alt-K', text: 'Press Alt-K to drop any selections that match a regex pattern.' },
  { id: 'mc-C', category: 'Multi-Cursor & Regex', keys: 'C', text: 'Press C to duplicate your cursor onto the line directly below.' },
  { id: 'mc-alt-C', category: 'Multi-Cursor & Regex', keys: 'Alt-C', text: 'Press Alt-C to duplicate your cursor onto the line directly above.' },
  { id: 'mc-comma', category: 'Multi-Cursor & Regex', keys: ',', text: 'Press , to collapse multiple cursors back to just the primary selection.' },
  { id: 'mc-alt-comma', category: 'Multi-Cursor & Regex', keys: 'Alt-,', text: 'Press Alt-, to remove only the primary cursor while keeping the others.' },
  { id: 'mc-parens', category: 'Multi-Cursor & Regex', keys: '( / )', text: 'Use ( and ) to cycle which multi-cursor selection is the primary one.' },
  { id: 'mc-alt-parens', category: 'Multi-Cursor & Regex', keys: 'Alt-( / Alt-)', text: 'Use Alt-( and Alt-) to rotate the text contents between selections.' },
  { id: 'mc-amp', category: 'Multi-Cursor & Regex', keys: '&', text: 'Select assignments with s= then press & to align columns with spaces.' },
  { id: 'mc-underscore', category: 'Multi-Cursor & Regex', keys: '_', text: 'Press _ to trim leading and trailing whitespace from every selection.' },
  { id: 'mc-alt-dash', category: 'Multi-Cursor & Regex', keys: 'Alt--', text: 'Press Alt-- to merge all selections into one spanning selection.' },
  { id: 'mc-alt-under', category: 'Multi-Cursor & Regex', keys: 'Alt-_', text: 'Press Alt-_ to merge consecutive adjacent selections together.' },
  { id: 'mc-inc-dec', category: 'Multi-Cursor & Regex', keys: 'Ctrl-a / Ctrl-x', text: 'Use Ctrl-a and Ctrl-x to increment or decrement numbers under all cursors.' },
  { id: 'mc-file-s', category: 'Multi-Cursor & Regex', keys: '% then s', text: 'Press % then s to multi-cursor edit every regex match in the entire file.' },
  { id: 'mc-line-edit', category: 'Multi-Cursor & Regex', keys: 'x… Alt-s I', text: 'Select a block with x, split lines with Alt-s, then press I to prepend all lines.' },
  { id: 'mc-line-append', category: 'Multi-Cursor & Regex', keys: 'x… Alt-s A', text: 'Select lines with x, press Alt-s, then A to append to every line at once.' },
  { id: 'mc-trim-split', category: 'Multi-Cursor & Regex', keys: 'S , then _', text: 'Split a comma list with S then , and clean spaces around items with _.' },
  { id: 'mc-hash-reg', category: 'Multi-Cursor & Regex', keys: '"#p', text: 'With multiple cursors, paste the # register ("#p) to insert 1, 2, 3… indices!' },
  { id: 'mc-keep-filter', category: 'Multi-Cursor & Regex', keys: '% Alt-s K', text: 'Press % then Alt-s then K to select every line in the file matching a regex.' },

  // === Surround & Textobjects (18) ===
  { id: 'sur-mm', category: 'Surround & Textobjects', keys: 'mm', text: 'Press mm to jump to the matching bracket, parenthesis, or brace.' },
  { id: 'sur-ms', category: 'Surround & Textobjects', keys: 'ms<c>', text: 'Select text and press ms" or ms( to wrap every selection in quotes or parens.' },
  { id: 'sur-mr', category: 'Surround & Textobjects', keys: 'mr<old><new>', text: 'Press mr"\' to replace surrounding double quotes with single quotes.' },
  { id: 'sur-mrm', category: 'Surround & Textobjects', keys: 'mrm<new>', text: 'Press mrm[ to replace the closest surrounding bracket pair with [ ].' },
  { id: 'sur-md', category: 'Surround & Textobjects', keys: 'md<c>', text: 'Press md( or md" to delete surrounding delimiters around the cursor.' },
  { id: 'sur-mdm', category: 'Surround & Textobjects', keys: 'mdm', text: 'Press mdm to delete the nearest surrounding delimiter pair automatically.' },
  { id: 'to-miw', category: 'Surround & Textobjects', keys: 'miw / maw', text: 'Press miw to select inner word, or maw to include surrounding whitespace.' },
  { id: 'to-miW', category: 'Surround & Textobjects', keys: 'miW / maW', text: 'Press miW or maW to select an entire whitespace-delimited WORD.' },
  { id: 'to-mip', category: 'Surround & Textobjects', keys: 'mip / map', text: 'Press mip to select the current paragraph, or map to include blank lines.' },
  { id: 'to-quotes', category: 'Surround & Textobjects', keys: 'mi" / ma"', text: 'Press mi" to select inside quotes, or ma" to include the quotes too.' },
  { id: 'to-parens', category: 'Surround & Textobjects', keys: 'mi( / ma(', text: 'Press mi( to select inside parentheses, or ma( to select including parens.' },
  { id: 'to-braces', category: 'Surround & Textobjects', keys: 'mi{ / ma{', text: 'Press mi{ to select inside a { } block, or ma{ to include the braces.' },
  { id: 'to-brackets', category: 'Surround & Textobjects', keys: 'mi[ / ma[', text: 'Press mi[ or ma[ to select inside or around square brackets.' },
  { id: 'to-angles', category: 'Surround & Textobjects', keys: 'mi< / ma<', text: 'Press mi< or ma< to select inside or around generic <T> angle brackets.' },
  { id: 'to-mim', category: 'Surround & Textobjects', keys: 'mim / mam', text: 'Press mim or mam to select inside or around the nearest matching pair.' },
  { id: 'to-mif', category: 'Surround & Textobjects', keys: 'mif / maf', text: 'Press mif to select a function body, or maf to select the entire function.' },
  { id: 'to-mit', category: 'Surround & Textobjects', keys: 'mit / mat', text: 'Press mit or mat to select inside or around a class, struct, or type.' },
  { id: 'to-mia', category: 'Surround & Textobjects', keys: 'mia / maa', text: 'Press mia or maa to select a function argument or parameter.' },

  // === Tree-sitter AST (12) ===
  { id: 'ts-expand', category: 'Tree-sitter AST', keys: 'Alt-o', text: 'Press Alt-o (or Alt-Up) to expand selection outward to the parent AST node.' },
  { id: 'ts-shrink', category: 'Tree-sitter AST', keys: 'Alt-i', text: 'Press Alt-i (or Alt-Down) to shrink selection inward to a child AST node.' },
  { id: 'ts-prev', category: 'Tree-sitter AST', keys: 'Alt-p', text: 'Press Alt-p (or Alt-Left) to jump to the previous sibling AST node.' },
  { id: 'ts-next', category: 'Tree-sitter AST', keys: 'Alt-n', text: 'Press Alt-n (or Alt-Right) to jump to the next sibling AST node.' },
  { id: 'ts-siblings', category: 'Tree-sitter AST', keys: 'Alt-a', text: 'Press Alt-a to select all sibling AST nodes at the current syntax level.' },
  { id: 'ts-children', category: 'Tree-sitter AST', keys: 'Alt-I', text: 'Press Alt-I to select all direct child nodes of the current AST node.' },
  { id: 'ts-fn-nav', category: 'Tree-sitter AST', keys: ']f / [f', text: 'Press ]f and [f to jump to the next or previous function definition.' },
  { id: 'ts-type-nav', category: 'Tree-sitter AST', keys: ']t / [t', text: 'Press ]t and [t to jump between class, struct, and type definitions.' },
  { id: 'ts-arg-nav', category: 'Tree-sitter AST', keys: ']a / [a', text: 'Press ]a and [a to step between function arguments and parameters.' },
  { id: 'ts-cmt-nav', category: 'Tree-sitter AST', keys: ']c / [c', text: 'Press ]c and [c to jump to the next or previous comment block.' },
  { id: 'ts-mic', category: 'Tree-sitter AST', keys: 'mic / mac', text: 'Press mic or mac to select a comment via Tree-sitter.' },
  { id: 'ts-swap-args', category: 'Tree-sitter AST', keys: 'mia… Alt-)', text: 'Select two arguments with multi-cursor and press Alt-) to swap them.' },

  // === Editing & Formatting (20) ===
  { id: 'ed-i-a', category: 'Editing & Formatting', keys: 'i / a', text: 'Press i to insert before the selection, or a to append after the selection.' },
  { id: 'ed-I-A', category: 'Editing & Formatting', keys: 'I / A', text: 'Press I to insert at line start (first non-blank), or A at line end.' },
  { id: 'ed-o-O', category: 'Editing & Formatting', keys: 'o / O', text: 'Press o or O to open a line below/above—auto-indents after {, (, [, or :.' },
  { id: 'ed-d-c', category: 'Editing & Formatting', keys: 'd / c', text: 'Press d to delete and yank selection, or c to delete and enter Insert mode.' },
  { id: 'ed-alt-dc', category: 'Editing & Formatting', keys: 'Alt-d / Alt-c', text: 'Use Alt-d or Alt-c to delete/change without overwriting your clipboard.' },
  { id: 'ed-r', category: 'Editing & Formatting', keys: 'r<char>', text: 'Press r followed by a character to replace every char in the selection.' },
  { id: 'ed-R', category: 'Editing & Formatting', keys: 'R', text: 'Press R to replace the current selection directly with yanked text.' },
  { id: 'ed-tilde', category: 'Editing & Formatting', keys: '~', text: 'Press ~ to toggle uppercase/lowercase on every character in the selection.' },
  { id: 'ed-backtick', category: 'Editing & Formatting', keys: '` / Alt-`', text: 'Press ` to lowercase the selection, or Alt-` to UPPERCASE it.' },
  { id: 'ed-J', category: 'Editing & Formatting', keys: 'J', text: 'Press J to join selected lines together with a single space.' },
  { id: 'ed-alt-J', category: 'Editing & Formatting', keys: 'Alt-J', text: 'Press Alt-J to join lines while keeping the spaces selected.' },
  { id: 'ed-indent', category: 'Editing & Formatting', keys: '> / <', text: 'Press > to indent and < to unindent selected lines (works with counts: 2>).' },
  { id: 'ed-format', category: 'Editing & Formatting', keys: '=', text: 'Press = to run VS Code formatting on the document or selection.' },
  { id: 'ed-comment', category: 'Editing & Formatting', keys: 'Ctrl-c', text: 'Press Ctrl-c (or Space c) to toggle line comments on selected lines.' },
  { id: 'ed-block-cmt', category: 'Editing & Formatting', keys: 'Space C', text: 'Press Space C to toggle block comments around your selections.' },
  { id: 'ed-undo-redo', category: 'Editing & Formatting', keys: 'u / U', text: 'Press u to undo and U (Shift-u) to redo edits.' },
  { id: 'ed-dot', category: 'Editing & Formatting', keys: '.', text: 'Press . to repeat your last insert or edit action at the current cursor.' },
  { id: 'ed-insert-del', category: 'Editing & Formatting', keys: 'Ctrl-w / Ctrl-u', text: 'In Insert mode, Ctrl-w deletes the previous word and Ctrl-u deletes to line start.' },
  { id: 'ed-insert-esc', category: 'Editing & Formatting', keys: 'Ctrl-[', text: 'Press Ctrl-[ as an ergonomic home-row alternative to Escape.' },
  { id: 'ed-blank-lines', category: 'Editing & Formatting', keys: '[Space / ]Space', text: 'Press [Space or ]Space to add a blank line above or below without leaving Normal mode.' },

  // === Registers & Macros (14) ===
  { id: 'reg-unified', category: 'Registers & Macros', keys: 'y / p / P', text: 'y, d, p, and P share your OS clipboard by default (toggle via helix.useSystemClipboard).' },
  { id: 'reg-p-P', category: 'Registers & Macros', keys: 'p / P', text: 'Press p to paste after the selection, or P to paste before the selection.' },
  { id: 'reg-space-y', category: 'Registers & Macros', keys: 'Space y / Space Y', text: 'Space y yanks all selections to clipboard; Space Y yanks only the primary one.' },
  { id: 'reg-space-p', category: 'Registers & Macros', keys: 'Space p / Space P', text: 'Space p pastes system clipboard after selection; Space P pastes before.' },
  { id: 'reg-named', category: 'Registers & Macros', keys: '"a y / "a p', text: 'Prefix y, d, or p with "a through "z to store text in named registers.' },
  { id: 'reg-blackhole', category: 'Registers & Macros', keys: '"_d', text: 'Use the black-hole register ("_d) to delete text without touching your clipboard.' },
  { id: 'reg-percent', category: 'Registers & Macros', keys: '"%p', text: 'Paste the % register ("%p) to insert the current file path.' },
  { id: 'reg-slash', category: 'Registers & Macros', keys: '"/p', text: 'Paste the / register ("/p) to insert your last search pattern.' },
  { id: 'reg-ctrl-r', category: 'Registers & Macros', keys: 'Ctrl-r', text: 'In Insert mode, press Ctrl-r to pick and insert any register at the cursor.' },
  { id: 'mac-record', category: 'Registers & Macros', keys: 'Q', text: 'Press Q to start recording a macro into @, and press Q again to stop.' },
  { id: 'mac-play', category: 'Registers & Macros', keys: 'q', text: 'Press q to replay your recorded macro (or 5q to replay it 5 times).' },
  { id: 'mac-named', category: 'Registers & Macros', keys: '"a Q / "a q', text: 'Record multiple macros by selecting a register first: "a Q … Q, then "a q.' },
  { id: 'reg-dot', category: 'Registers & Macros', keys: '".p', text: 'The . register holds the last inserted text—paste it anytime with ".p.' },
  { id: 'reg-replace', category: 'Registers & Macros', keys: 'Space R', text: 'Press Space R to replace your current selection(s) with the system clipboard.' },

  // === Search & LSP (18) ===
  { id: 'src-fwd', category: 'Search & LSP', keys: '/', text: 'Press / to search forward with smart-case regex and live viewport preview.' },
  { id: 'src-bwd', category: 'Search & LSP', keys: '?', text: 'Press ? to search backward through the current file.' },
  { id: 'src-n-N', category: 'Search & LSP', keys: 'n / N', text: 'Press n to jump to the next search match and N for the previous match.' },
  { id: 'src-star', category: 'Search & LSP', keys: '*', text: 'Press * to load the current selection (with word boundaries) as your search term.' },
  { id: 'src-alt-star', category: 'Search & LSP', keys: 'Alt-*', text: 'Press Alt-* to search the exact selection text without word boundaries.' },
  { id: 'lsp-space-f', category: 'Search & LSP', keys: 'Space f', text: 'Press Space f to open VS Code’s fuzzy file picker.' },
  { id: 'lsp-space-b', category: 'Search & LSP', keys: 'Space b', text: 'Press Space b to switch between all open buffers/tabs.' },
  { id: 'lsp-space-e', category: 'Search & LSP', keys: 'Space e', text: 'Press Space e to focus the workspace file explorer.' },
  { id: 'lsp-space-slash', category: 'Search & LSP', keys: 'Space /', text: 'Press Space / to run global workspace search across all files.' },
  { id: 'lsp-space-s', category: 'Search & LSP', keys: 'Space s', text: 'Press Space s to jump to any symbol in the current file.' },
  { id: 'lsp-space-S', category: 'Search & LSP', keys: 'Space S', text: 'Press Space S to fuzzy-search symbols across the entire workspace.' },
  { id: 'lsp-space-d', category: 'Search & LSP', keys: 'Space d', text: 'Press Space d to open the diagnostics / Problems panel.' },
  { id: 'lsp-space-a', category: 'Search & LSP', keys: 'Space a', text: 'Press Space a to trigger LSP code actions and quick fixes.' },
  { id: 'lsp-space-k', category: 'Search & LSP', keys: 'Space k', text: 'Press Space k to show hover documentation for the symbol under cursor.' },
  { id: 'lsp-space-r', category: 'Search & LSP', keys: 'Space r', text: 'Press Space r to rename the symbol under cursor across the workspace.' },
  { id: 'lsp-space-h', category: 'Search & LSP', keys: 'Space h', text: 'Press Space h to select all LSP references of the symbol under cursor.' },
  { id: 'lsp-space-q', category: 'Search & LSP', keys: 'Space ?', text: 'Press Space ? to open the searchable Helix Command Palette with all bindings.' },
  { id: 'lsp-diags-cfg', category: 'Search & LSP', keys: 'inlineDiagnostics', text: 'Customize inline errors via helix.inlineDiagnostics: cursor-line, all-lines, top-right, or off.' },

  // === Windows & Views (14) ===
  { id: 'win-zz', category: 'Windows & Views', keys: 'zz / zt / zb', text: 'Press zz to center the cursor line, zt for top of screen, or zb for bottom.' },
  { id: 'win-Z', category: 'Windows & Views', keys: 'Z', text: 'Press Z (sticky View mode) to scroll repeatedly with j/k/d/u until Escape.' },
  { id: 'win-scroll-half', category: 'Windows & Views', keys: 'Ctrl-d / Ctrl-u', text: 'Press Ctrl-d and Ctrl-u to scroll down or up half a page.' },
  { id: 'win-scroll-full', category: 'Windows & Views', keys: 'Ctrl-f / Ctrl-b', text: 'Press Ctrl-f and Ctrl-b to page forward or backward a full screen.' },
  { id: 'win-split-v', category: 'Windows & Views', keys: 'Ctrl-w v', text: 'Press Ctrl-w v (or Space w v) to split the editor vertically side-by-side.' },
  { id: 'win-split-s', category: 'Windows & Views', keys: 'Ctrl-w s', text: 'Press Ctrl-w s (or Space w s) to split the editor horizontally.' },
  { id: 'win-focus', category: 'Windows & Views', keys: 'Ctrl-w h/j/k/l', text: 'Use Ctrl-w followed by h, j, k, or l to focus adjacent editor splits.' },
  { id: 'win-close', category: 'Windows & Views', keys: 'Ctrl-w q / o', text: 'Press Ctrl-w q to close the active tab, or Ctrl-w o to close all other groups.' },
  { id: 'win-swap', category: 'Windows & Views', keys: 'Ctrl-w w', text: 'Press Ctrl-w w to cycle focus across all open editor split groups.' },
  { id: 'unimp-diag', category: 'Windows & Views', keys: ']d / [d', text: 'Press ]d and [d to jump directly to the next or previous diagnostic.' },
  { id: 'unimp-git', category: 'Windows & Views', keys: ']g / [g', text: 'Press ]g and [g to jump between modified Git hunks in the file.' },
  { id: 'unimp-para', category: 'Windows & Views', keys: ']p / [p', text: 'Press ]p and [p to jump cleanly between paragraphs.' },
  { id: 'win-whichkey', category: 'Windows & Views', keys: 'Space / g / m / z', text: 'Every minor mode pops up an instant interactive menu—press a key or click an item.' },
  { id: 'win-relnum', category: 'Windows & Views', keys: 'helix.lineNumber', text: 'Set helix.lineNumber to "relative" for relative lines in Normal mode and absolute in Insert.' },

  // === Shell & Commands (12) ===
  { id: 'sh-pipe', category: 'Shell & Commands', keys: '|', text: 'Press | to pipe every selection through a shell command and replace it with stdout.' },
  { id: 'sh-pipe-to', category: 'Shell & Commands', keys: 'Alt-|', text: 'Press Alt-| to pipe selections to a shell command without replacing buffer text.' },
  { id: 'sh-insert', category: 'Shell & Commands', keys: '!', text: 'Press ! to run a shell command and insert its output before the selection.' },
  { id: 'sh-append', category: 'Shell & Commands', keys: 'Alt-!', text: 'Press Alt-! to run a shell command and append its output after the selection.' },
  { id: 'sh-filter', category: 'Shell & Commands', keys: '$', text: 'Press $ to keep only selections where a shell predicate exits with code 0.' },
  { id: 'cmd-colon', category: 'Shell & Commands', keys: ':', text: 'Press : to open the fuzzy-completed Helix command line (:w, :q, :wq, :sort…).' },
  { id: 'cmd-sort', category: 'Shell & Commands', keys: ':sort / :rsort', text: 'Select multiple lines or cursors and run :sort or :rsort to sort them.' },
  { id: 'cmd-reflow', category: 'Shell & Commands', keys: ':reflow', text: 'Select a paragraph and run :reflow (or :reflow 100) to hard-wrap lines cleanly.' },
  { id: 'cmd-bc', category: 'Shell & Commands', keys: ':bc / :bca', text: 'Run :bc to close the current buffer or :bca to close all open buffers.' },
  { id: 'cmd-w-wq', category: 'Shell & Commands', keys: ':w / :wa / :wq', text: 'Use :w to save, :wa to save all files, and :wq to save and close.' },
  { id: 'cmd-reload', category: 'Shell & Commands', keys: ':config-reload', text: 'Run :config-reload after editing ~/.config/helix/config.toml to apply changes live.' },
  { id: 'cmd-line', category: 'Shell & Commands', keys: ':<number>', text: 'Type :120 and press Enter to jump straight to line 120.' },

  // === Markdown & Config (10) ===
  { id: 'md-motions', category: 'Markdown & Config', keys: 'Markdown Preview', text: 'Markdown Preview supports h/j/k/l, w/b/e, gg/ge/G, I/A, Ctrl-d/u, and zz/zt/zb.' },
  { id: 'md-search', category: 'Markdown & Config', keys: '/ and ? (Preview)', text: 'In Markdown Preview, press / or ? for live highlighted search and n/N to step matches.' },
  { id: 'md-yank', category: 'Markdown & Config', keys: 'v / x / y (Preview)', text: 'In Markdown Preview, press v or x to select rendered text and y to copy to clipboard.' },
  { id: 'md-star', category: 'Markdown & Config', keys: '* (Preview)', text: 'In Markdown Preview, press * to search all occurrences of the word under the caret.' },
  { id: 'cfg-toml', category: 'Markdown & Config', keys: 'config.toml', text: 'Helix automatically reads ~/.config/helix/config.toml—your custom bindings carry over.' },
  { id: 'cfg-jk', category: 'Markdown & Config', keys: 'helix.keys.insert', text: 'Want jk to exit Insert mode? Map {"j": {"k": "normal_mode"}} in helix.keys.insert.' },
  { id: 'cfg-theme', category: 'Markdown & Config', keys: 'activeLineNumberColor', text: 'helix.activeLineNumberColor: "auto" derives a matching gutter accent from your active theme.' },
  { id: 'cfg-toggle', category: 'Markdown & Config', keys: 'Helix: Toggle', text: 'Run "Helix: Toggle Enabled" from the Command Palette to pause Helix anytime.' },
  { id: 'cfg-disable-hints', category: 'Markdown & Config', keys: 'learningHints', text: 'Tip: set "helix.learningHints.enabled": false in settings.json to hide these hints anytime.' },
  { id: 'cfg-next-hint', category: 'Markdown & Config', keys: 'Alt+Shift+H', text: 'Press Alt+Shift+H to dismiss this hint, or run "Helix: Don\'t Show Current Tip Again" once mastered.' },
];

/**
 * Wrap a tip description cleanly on word boundaries so every word is visible
 * inside the floating top-right card without ever cutting off text.
 */
export function wrapTipLines(text: string, maxChars = 44, maxLines = 6): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const lines: string[] = [];
  let current = '';

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars || !current) {
      current = candidate;
    } else {
      lines.push(current);
      if (lines.length === maxLines - 1) {
        current = words.slice(i).join(' ');
        break;
      }
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Calculate a comfortable human reading duration in milliseconds for a given tip.
 * Uses reading WPM (default 160 WPM) + a 2.5s glance/recognition buffer, clamped to [6s, 14s].
 */
export function computeTipDisplayMs(tip: HelixTip, readingWpm = 160): number {
  const safeWpm = Math.max(80, Math.min(400, readingWpm || 160));
  const combined = `${tip.keys} ${tip.text}`.trim();
  const words = combined.length > 0 ? combined.split(/\s+/).length : 1;
  const readingMs = (words / safeWpm) * 60_000;
  const bufferMs = 2_500;
  return Math.round(Math.max(6_000, Math.min(14_000, readingMs + bufferMs)));
}

/**
 * Shuffled, non-repeating tip queue that cycles through the entire catalog before reshuffling.
 * Supports mastered-tip tracking ("don't show again").
 */
export class HelixTipRotator {
  private queue: HelixTip[] = [];
  private lastTipId: string | null = null;
  private masteredIds = new Set<string>();

  constructor(
    private readonly tips: readonly HelixTip[] = HELIX_TIPS,
    private readonly rng: () => number = Math.random,
    initialMastered: Iterable<string> = [],
  ) {
    for (const id of initialMastered) {
      this.masteredIds.add(id);
    }
  }

  setMasteredIds(ids: Iterable<string>): void {
    this.masteredIds = new Set(ids);
    this.queue = this.queue.filter((t) => !this.masteredIds.has(t.id));
  }

  markMastered(id: string): void {
    this.masteredIds.add(id);
    this.queue = this.queue.filter((t) => t.id !== id);
  }

  getMasteredIds(): string[] {
    return [...this.masteredIds];
  }

  resetMastered(): void {
    this.masteredIds.clear();
    this.queue = [];
  }

  next(): HelixTip | undefined {
    const available = this.tips.filter((t) => !this.masteredIds.has(t.id));
    if (available.length === 0) return undefined;
    if (this.queue.length === 0) {
      this.refill(available);
    }
    const tip = this.queue.pop()!;
    this.lastTipId = tip.id;
    return tip;
  }

  private refill(available: HelixTip[]): void {
    const copy = [...available];
    // Fisher-Yates shuffle
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    // Avoid immediate back-to-back repeat across cycle boundaries
    if (copy.length > 1 && this.lastTipId && copy[copy.length - 1].id === this.lastTipId) {
      const swap = copy[0];
      copy[0] = copy[copy.length - 1];
      copy[copy.length - 1] = swap;
    }
    this.queue = copy;
  }
}

export type TipCardPosition = 'top-right' | 'top-left' | 'bottom-right';
export type TipCardSize = 'compact' | 'normal' | 'wide';

export interface TipCardLayoutOptions {
  position?: TipCardPosition;
  size?: TipCardSize;
}

export interface TipCardLayout {
  width: string;
  headerHeight: string;
  left: string;
  headerCss: string;
  bodyCss: string;
}

const CARD_WIDTH_BY_SIZE: Record<TipCardSize, string> = {
  compact: 'clamp(230px, 19vw, 360px)',
  normal: 'clamp(280px, 24vw, 480px)',
  wide: 'clamp(340px, 30vw, 580px)',
};
const HEADER_HEIGHT_CSS = 'clamp(36px, 2.4vw, 48px)';
const HEADER_FONT_CSS = 'clamp(14px, 0.95vw, 18px)';
const BODY_FONT_CSS = 'clamp(13.5px, 0.9vw, 17px)';
const PADDING_X_CSS = 'clamp(14px, 1.1vw, 22px)';
const BODY_PAD_TOP_CSS = 'clamp(10px, 0.75vw, 14px)';
const BODY_PAD_BOTTOM_CSS = 'clamp(12px, 0.95vw, 18px)';
const RADIUS_CSS = 'clamp(8px, 0.6vw, 12px)';
const SIDEBAR_RESERVE_CSS = 'clamp(300px, 18vw, 380px)';

/**
 * Build viewport-proportional CSS for the floating Helix learning card
 * so its size, typography, spacing, and placement scale smoothly from 13" laptops
 * up to large desktop displays, maintaining a constant gap beside the minimap
 * whether the Explorer sidebar is open or closed.
 */
export function buildTipCardLayout(
  minimapEnabled: boolean,
  editorColumns = 1,
  sidebarOpen = false,
  options: TipCardLayoutOptions = {},
): TipCardLayout {
  const cols = Math.max(1, Math.floor(editorColumns));
  const position = options.position ?? 'top-right';
  const size = options.size ?? 'normal';
  const cardWidth = CARD_WIDTH_BY_SIZE[size] ?? CARD_WIDTH_BY_SIZE.normal;
  const singleChromePx = minimapEnabled ? 270 : 140;
  const splitChromePx = minimapEnabled ? 220 : 100;

  let left: string;
  if (position === 'top-left') {
    left = '24px';
  } else if (cols === 1) {
    left = sidebarOpen
      ? `max(24px, calc(100vw - ${SIDEBAR_RESERVE_CSS} - ${singleChromePx}px - ${cardWidth}))`
      : `max(24px, calc(100vw - ${singleChromePx}px - ${cardWidth}))`;
  } else {
    left = sidebarOpen
      ? `max(24px, calc((100vw - ${SIDEBAR_RESERVE_CSS} - 48px) / ${cols} - ${splitChromePx}px - ${cardWidth}))`
      : `max(24px, calc((100vw - 48px) / ${cols} - ${splitChromePx}px - ${cardWidth}))`;
  }

  const headerTop = position === 'bottom-right' ? 'calc(100vh - 190px)' : '0px';
  const bodyTop =
    position === 'bottom-right'
      ? `calc(100vh - 190px + ${HEADER_HEIGHT_CSS})`
      : HEADER_HEIGHT_CSS;

  const headerCss =
    `none; position: absolute; left: ${left}; top: ${headerTop}; ` +
    `width: ${cardWidth}; height: ${HEADER_HEIGHT_CSS}; ` +
    `box-sizing: border-box; padding: 0 ${PADDING_X_CSS}; display: flex; align-items: center; ` +
    'font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; ' +
    `font-size: ${HEADER_FONT_CSS}; font-weight: 600; letter-spacing: 0.01em; ` +
    'white-space: nowrap; overflow: hidden; text-overflow: ellipsis; ' +
    'background: color-mix(in srgb, var(--vscode-editorWidget-background, #252526) 38%, transparent); ' +
    'border: 1px solid color-mix(in srgb, var(--vscode-editorWidget-border, #888) 45%, transparent); ' +
    'border-bottom: 1px solid color-mix(in srgb, var(--vscode-editorWidget-border, #888) 22%, transparent); ' +
    `border-radius: ${RADIUS_CSS} ${RADIUS_CSS} 0 0; ` +
    'backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px); ' +
    'pointer-events: none; z-index: 50;';

  const bodyCss =
    `none; position: absolute; left: ${left}; top: ${bodyTop}; ` +
    `width: ${cardWidth}; height: auto; ` +
    `box-sizing: border-box; padding: ${BODY_PAD_TOP_CSS} ${PADDING_X_CSS} ${BODY_PAD_BOTTOM_CSS} ${PADDING_X_CSS}; display: block; ` +
    'font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; ' +
    `font-size: ${BODY_FONT_CSS}; font-weight: 400; line-height: 1.5; letter-spacing: 0.01em; ` +
    'white-space: normal; word-wrap: break-word; overflow-wrap: break-word; ' +
    'background: color-mix(in srgb, var(--vscode-editorWidget-background, #252526) 38%, transparent); ' +
    'border: 1px solid color-mix(in srgb, var(--vscode-editorWidget-border, #888) 45%, transparent); ' +
    `border-top: none; border-radius: 0 0 ${RADIUS_CSS} ${RADIUS_CSS}; ` +
    'box-shadow: 0 10px 28px rgba(0, 0, 0, 0.24); ' +
    'backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px); ' +
    'pointer-events: none; z-index: 50;';

  return {
    width: cardWidth,
    headerHeight: HEADER_HEIGHT_CSS,
    left,
    headerCss,
    bodyCss,
  };
}
