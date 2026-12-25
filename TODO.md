# Helix Editor for VS Code — Feature Roadmap & TODO

A tracked list of remaining Helix parity features, Tree-sitter improvements, VS Code integrations, and engineering tasks.

## Helix Core Parity
- [x] **`gw` (`goto_word`) jump labels** — two-character viewport jump labels across visible words (Helix 25.01).
- [x] **True soft-wrapped visual line motions** — make `j`/`k` (`move_visual_line_down`/`up`) move by wrapped visual lines while `gj`/`gk` move by logical lines.
- [x] **Wire `Alt-:` (`ensure_selections_forward`) keybinding** — add `alt+shift+;` binding in `package.json` (command is already mapped in `NORMAL_DEFAULTS`).
- [x] **Branching & time-based undo history** — real `Alt-u`/`Alt-U` and `:earlier <time>`/`:later <time>` instead of linear VS Code `undo`/`redo`.
- [x] **Full `config.toml` & `languages.toml` support** — wire `[editor.cursor-shape]`, `[editor.soft-wrap]`, `[editor.whitespace]`, `[editor.indent-guides]`, `[editor.inline-diagnostics]`, `[editor.statusline]`, and per-language overrides.
- [x] **`Space G` interactive DAP Debug minor mode** — `b` toggle breakpoint, `c` continue, `s` step in, `n` step over, `o` step out, `q` stop, `v` variables.
- [x] **Git hunk actions** — stage hunk, revert/reset hunk, and inline diff preview alongside `[g`/`]g` navigation.
- [x] **Additional typable commands** — `:yank-diagnostic`, `:clipboard-yank-join`, `:open` globbing, and cancellable async streaming for `:pipe`/`:sh`.
- [x] **Insert-mode & dot-repeat polish** — `[editor.auto-pairs]` close-char skip & backspace pair deletion, `Ctrl-r <reg>` live register preview, and multi-cursor `.` repeat for complex insert sessions.

## Tree-sitter & Language Support
- [x] **Incremental Tree-sitter parsing (`tree.edit()`)** — update existing parse trees incrementally on document edits instead of full re-parse for instant AST motions on large files.
- [x] **Expand bundled WASM grammars** — add Zig, Swift, Kotlin, Lua, Nix, SQL, Markdown, and Dockerfile.
- [x] **HTML/JSX tag matching** — support matching & surrounding tags in `mm`, `mim`, `mam`, `ms`/`mr`/`md`.
- [x] **Extra AST motions** — parameter swapping (`]a`/`[a` swap) and `]e`/`[e` entry/property motions.

## VS Code UI & Editor Surfaces
- [x] **Learning hints UX polish** — fix tip text that mentions clicking to dismiss (card uses `pointer-events: none`), add a quick-dismiss keybinding, mastered-tip tracking ("don't show again"), and optional custom size/position settings.
- [x] **Native Helix-style corner minor-mode overlay** — optional compact bottom-right key-grid popup for `Space`/`g`/`m`/`z`/`Ctrl-w` as an alternative to QuickPick.
- [x] **Additional editor surfaces** — full Helix support in VS Code Diff Editors, Jupyter Notebooks, and Search Editors, plus `gg`/`G`/`/` in Explorer & Tree lists.

## Release, Testing & Tooling
- [x] **GitHub Actions CI/CD** — run `typecheck`, `vitest`, VSIX packaging on PRs, and automated GitHub Releases + Open VSX + VS Code Marketplace (`vsce publish`) on version tags.
- [x] **VS Code Extension Host integration tests** — `@vscode/test-electron` suite covering real editor selections, multi-cursor undo, Markdown Preview runtime, and responsive tip card rendering.
- [x] **Large-file performance benchmarks** — benchmark multi-cursor `s`/`S`/`K` and Tree-sitter AST navigation on 100k+ line files.
