# Changelog

All notable changes to **Helix Editor for VS Code** (`lauel09.helix`) are documented in this file.

## [1.1.0] - 2026-12-26

### Added
- **Helix Core Parity:**
  - `gw` (`goto_word`) two-character viewport jump labels in Normal and Select modes.
  - True soft-wrapped visual line motions (`j`/`k` move by wrapped visual lines when word wrap is enabled; `gj`/`gk` move by logical lines).
  - Wired `Alt-:` (`alt+shift+;`) for `ensure_selections_forward`.
  - Per-document branching & time-based undo history (`Alt-u`/`Alt-U`, `:earlier <time>`, `:later <time>`).
  - Full `config.toml` (`[editor.cursor-shape]`, `[editor.soft-wrap]`, `[editor.whitespace]`, `[editor.indent-guides]`, `[editor.inline-diagnostics]`, `[editor.statusline]`) and `languages.toml` per-language overrides.
  - `Space G` interactive DAP Debug minor mode (`b`, `c`, `s`, `n`, `o`, `q`, `v`, `r`, `g`).
  - Git hunk actions (`Space H`, `]h`/`[h`/`]s`/`[s`/`]r`/`[r`, `:git-stage-hunk`, `:git-revert-hunk`, `:git-diff-hunk`).
  - Additional typable commands: `:yank-diagnostic`, `:clipboard-yank-join`, `:open` workspace globbing, and cancellable async streaming for `:pipe`/`:sh`.
  - Insert-mode & dot-repeat polish: `[editor.auto-pairs]` close-char skip & backspace pair deletion, `Ctrl-r <reg>` live register preview, and multi-cursor `.` repeat for complex insert sessions.
- **Tree-sitter & Language Support:**
  - Expanded WASM grammar registry with Nix, SQL, Markdown, and Dockerfile (40 languages total) alongside verified incremental `tree.edit()` parsing.
  - HTML/JSX tag matching in `mm`, `mim`, `mam`, `ms`, `mr`, and `md`.
  - Extra AST motions: `]A`/`[A` parameter swapping and `]e`/`[e` entry/property navigation.
- **VS Code UI & Editor Surfaces:**
  - Learning hints UX polish: fixed non-clickable dismiss copy, `Alt+Shift+H` quick-dismiss keybinding, persistent mastered-tip tracking (`Helix: Don't Show Current Tip Again` / `Reset Mastered Tips`), and `helix.learningHints.position` / `size` settings.
  - Optional native Helix-style compact bottom-right corner minor-mode overlay (`helix.whichKeyStyle: "overlay"`).
  - Additional editor surface bindings for Jupyter Notebooks and Explorer/Tree lists (`j`/`k`/`gg`/`G`/`/`/`h`/`l`).
- **Release, Testing & Tooling:**
  - GitHub Actions CI/CD workflows ([ci.yml](.github/workflows/ci.yml) & [release.yml](.github/workflows/release.yml)).
  - `@vscode/test-electron` Extension Host integration test suite (`npm run test:integration`).
  - 100k-line multi-cursor & Tree-sitter performance benchmark (`npm run bench`).

## [1.0.12] - 2026-12-20

### Fixed
- **Single-press `Esc` from Insert mode:** Removed `!suggestWidgetVisible`, `!parameterHintsVisible`, and `!inSnippetMode` from the `escape` keybinding `when` clause and dismissed active suggest/parameter-hint/snippet/inline-suggest popups alongside exiting Insert mode so `Esc` always enters Normal mode on the first press.
- **Fast `Esc` → `o` race condition:** Kept `type` interception attached during Insert mode (with a direct `default:type` fast path when no custom `keys.insert` bindings exist) so rapid `Esc` followed by a Normal-mode motion like `o` is strictly serialized and never leaks literal characters into the document.

## [1.0.11] - 2026-12-16

### Changed
- **Zero-overhead Insert mode typing:** Single-cursor typing in Insert mode defers full-document `getText()` / line-start recomputation and engine selection sync until Insert mode exits or a Helix command runs, keeping typing instant even in very large files.
- **Zero-alloc Tree-sitter edit fast path:** Added `hasCachedTree()` guard in `onDidChangeTextDocument` so edits in documents without a parsed AST (including Markdown) skip allocating edit descriptors entirely.
- **Explicit Rich Markdown Editor keybinding guards:** Added `!markdownEditorFocus && activeCustomEditorId != 'vscode.markdown.editor'` to all `helix.nonTextNavigation` keybindings (`H`, `L`, `g`, `Space`, `Ctrl-w`, `Escape`) so VSCodium/VS Code's built-in WYSIWYG Markdown Editor stays 100% isolated.

## [1.0.10] - 2026-12-16

### Added
- **Clean selection-first visuals (`helix.disableSelectionHighlight`, default `true`):** Automatically disables VS Code's `editor.selectionHighlight` while Helix is active so word/motion selections (`w`, `b`, `e`, `f`, `t`) don't flash-highlight every matching substring (like `"the"`) across the file, while keeping LSP symbol highlighting (`editor.occurrencesHighlight`) intact. Cleanly saves and restores your previous setting when disabled.

## [1.0.9] - 2026-12-16

### Fixed
- **Critical `NativeEditContext` text-corruption fix (`w`/`b`/`e` typing `ww` over selected words):**
  - Intercepted `replacePreviousChar`, `compositionType`, `compositionStart`, and `compositionEnd` alongside `type` in Normal/Select mode so VS Code's `NativeEditContext` (VS Code 1.97+ / VSCodium 1.143) can **never** bypass modal key interception and overwrite selected text with repeated keys like `ww`.
  - Added `helix.disableEditContext` (default `true`, cleanly reversible) to guard against Chromium `NativeEditContext` buffer desynchronization across Normal → Insert transitions.

## [1.0.8] - 2026-12-16

### Added
- **On-demand Tree-sitter WASM grammar downloading & disk caching:** Only the `186 KB` `tree-sitter.wasm` runtime ships in the VSIX (~7× smaller package, ~28× smaller unpacked install). Language grammars download silently on first open from jsDelivr (with unpkg fallback), verify the `\0asm` header, and cache permanently in `globalStorageUri/wasm` (`helix.treeSitter.autoDownload`, `helix.treeSitter.wasmBaseUrl`, and `Helix: Clear Tree-sitter Grammar Cache`).
- **36 supported Tree-sitter languages** (up from 18): adds Zig, Swift, Kotlin, Lua, Dart, Elixir, Elm, OCaml, Objective-C, Scala, Solidity, Vue, ReScript, Emacs Lisp, CodeQL, TLA+, SystemRDL, and ERB.
- **Butter-smooth cursor movement (`helix.smoothCursor`):** Enabled by default with `Helix: Toggle Smooth Cursor` to easily disable; syncs VS Code's GPU-composited `editor.cursorSmoothCaretAnimation` across all motions (`w`, `b`, `e`, `h`, `j`, `k`, `l`, etc.) and restores your previous setting when turned off.

### Changed
- **Major runtime & keypress latency optimizations (zero behavioral change):**
  - Eliminated the per-keypress VS Code IPC storm via version-tracked zero-copy document sync, cached settings, pre-indexed per-URI diagnostics, deduplicated selection-echo handling, static `ThemeColor` singletons, and diffed status bar / cursor / decoration updates.
  - Switched Tree-sitter to true incremental `tree.edit()` re-parsing (~133× faster on edits), zero-allocation `TreeCursor` traversal with subtree pruning for `]f`/`[f` (~61× faster), LRU tree cap, and eviction on document close.
  - Accelerated core document & motion primitives (`indexOf('\n')` line indexing ~25× faster, `O(N)` multi-cursor `applyEdits` ~83× faster, cached regex matches + binary search ~111× faster, ASCII `charCodeAt` word motions, 1-cursor `SelectionSet.normalize` fast path, memoized menus, and cached DOM visibility/style checks in Markdown Preview).

## [1.0.7] - 2026-12-16

### Changed
- **Sidebar- & split-aware learning-hint positioning:** Tracks VS Code's live `sideBarVisible` state (`Cmd+B`, `Cmd+Shift+E`, `Ctrl-w b`, `Space e`/`E`/`/`/`G`, `Escape`, `Ctrl-w`) and active split editor columns so the floating tip card maintains a constant gap beside the minimap whether the Explorer sidebar is open or closed.
- **Improved learning-hint sizing & typography:** Switched to smooth viewport-width (`vw`) `clamp()` scaling (`280–480px` width, `14–18px` header, `13.5–17px` body) for crisp readability across both 13" laptops and desktop displays.
- **Cleaner status bar diagnostics:** Hid the redundant bottom-right status bar diagnostic item whenever the cursor line's diagnostic is already displayed inline next to the code.

### Added
- **Project roadmap (`TODO.md`):** Documented upcoming Helix parity, Tree-sitter, VS Code UI, and tooling milestones.

## [1.0.6] - 2026-12-16

### Added
- **Floating Helix learning hints:** Periodic, theme-native frosted-glass tip card pinned in the top-right corner beside the minimap with 184 curated Helix tips across 11 categories, comfortable WPM-based auto-hide timing, automatic pause during Insert mode, and `Helix: Show Next Tip` / `Helix: Toggle Learning Hints` commands (`helix.learningHints.enabled`, `intervalSeconds`, `readingWpm`).
- **README showcase screenshot** demonstrating active line highlights and inline Helix diagnostics.
- **Changelog** (`CHANGELOG.md`) bundled for the Open VSX and VS Code Marketplace Changelog tab.

### Changed
- **Viewport-proportional learning-hint popup:** Replaced fixed desktop pixel dimensions (`500px` width, `48px` header, `18px`/`17px` fonts, fixed `440px` left floor) with responsive CSS `clamp(..., min(vw, vh), ...)` sizing and positioning so the popup scales naturally from 13" laptops (e.g. MacBook Air) up to large desktop displays.

## [1.0.5] - 2026-12-15

### Added
- **Markdown Preview Helix mode:** Full read-only Helix runtime for VS Code Markdown Preview (`h`/`j`/`k`/`l`, word/WORD motions, `I`/`A`/`gh`/`gs`/`gl`, `gg`/`ge`/`G`, `Ctrl-d`/`u`/`f`/`b`, `zt`/`zz`/`zb`, counts, live `/` and `?` search, `v`/`x`/`%`/`y` selection & yank, and `H`/`L`/`Space`/`Ctrl-w`).
- **System clipboard unification:** Unified default yank/delete/paste register (`"`) with the OS system clipboard (`+`) by default (`helix.useSystemClipboard`).
- **Tab navigation & cursor preservation:** Bound `H`/`L` to previous/next editor tab by default and preserved cursor positions across tab switches; added `helix.excludedWebviews` (excluding `vscode.markdown.editor` and AI chat webviews).
- **Smart block indentation** for `o`/`O`.

### Fixed
- Prevented cursor-line highlight decoration from masking multi-line selections.
- Cached theme accent resolution and deduplicated VS Code context updates to eliminate extension host stalls.

## [1.0.4] - 2026-12-15

### Added
- **Theme-adaptive active line & gutter accents:** Automatic `editorLineNumber.activeForeground` accent derivation from the active color theme (`helix.activeLineNumberColor`) and subtle active cursor-line highlight (`helix.highlightCursorLine`).
- **Live Helix inline diagnostics:** Display LSP diagnostics inline without hovering (`cursor-line`, `all-lines`, `top-right`, or `off`) with configurable minimum severity (`helix.inlineDiagnostics`, `helix.inlineDiagnosticsMinSeverity`) and a clickable status bar summary.

## [1.0.3] - 2026-12-15

### Added
- **Interactive Helix minor-mode popup menu:** Instant single-key dispatch popup for `Space`, `g`, `m`, `z`/`Z`, `Ctrl-w`, `[`, `]`, `mi`/`ma`, and `"` register selection (`helix.showWhichKey`, `helix.whichKeyDelayMs`).
- **Helix Command Palette (`Space ?`):** Fuzzy searchable catalog of Helix commands, keybindings, typable `:` commands, and descriptions.

## [1.0.2] - 2026-12-15

### Fixed
- **Word motions (`w`/`b`/`e`/`W`/`B`/`E`):** Ported exact Helix word/WORD boundary semantics.
- **Single-character block cursor rendering** and smooth **held-key repeat** handling.
- Documented macOS Press-and-Hold repeat setup in `README.md`.

## [1.0.1] - 2026-12-15

### Added
- Extension icon (`assets/icon.png`), dark gallery banner, theme-customizable `helix.*` status bar & decoration color tokens, and README polish.

## [1.0.0] - 2026-12-15

### Added
- Initial release of the selection-first Helix modal editor engine for VS Code & VSCodium:
  - Directional `[anchor, head)` multi-selection algebra and full Normal / Insert / Select modes.
  - All minor modes (`g`, `m`, `Space`, `z`/`Z`, `Ctrl-w`, `[`, `]`), surround (`ms`/`mr`/`md`/`mm`), and textobjects (`mi`/`ma`).
  - 18 bundled `web-tree-sitter` WASM grammars for AST motions and textobjects with LSP fallback.
  - Multi-cursor & regex operations (`s`, `S`, `Alt-s`, `K`, `Alt-K`, `C`, `Alt-C`, `&`, `_`, `(`, `)`, `,`, `Alt-,`).
  - Full registers, `Q`/`q` macros, cross-file multi-selection jumplist, shell piping (`|`, `Alt-|`, `!`, `Alt-!`, `$`), typable `:` command line, and native `~/.config/helix/config.toml` support.
