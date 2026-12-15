<div align="center">

<img src="assets/icon.png" alt="Helix Editor for VS Code" width="128" height="128" />

# Helix Editor for VS Code

**Complete, faithful Helix modal editor engine for VS Code & VSCodium**

Selection-first multi-cursor editing • Real `web-tree-sitter` WASM AST motions & textobjects • Full registers, macros & jumplist • Shell piping • Typable `:` commands • Native `config.toml` support

[![Open VSX Version](https://img.shields.io/open-vsx/v/lauel09/helix?color=7c3aed&label=Open%20VSX)](https://open-vsx.org/extension/lauel09/helix)
[![License: MIT](https://img.shields.io/badge/license-MIT-38bdf8.svg)](LICENSE)

<br />
<br />

<img src="assets/showcase.png" alt="Helix Editor for VS Code — Denim code with active line highlight and inline Helix diagnostics" width="100%" />

</div>

---

Inspired by [`jasonwilliams/vscode-helix`](https://github.com/jasonwilliams/vscode-helix) and engineered from the ground up for full parity with [`docs.helix-editor.com`](https://docs.helix-editor.com/).

## Highlights

| Capability | `vscode-helix` | `lauel09.helix` |
| :--- | :--- | :--- |
| **Selection Model** | VS Code/Vim shim (leftover `dd`/`cc`/`yy`, no selection-first core) | Faithful `helix-core` directional `[anchor, head)` multi-selection algebra |
| **Tree-sitter AST** | None (`mif` == `maf`, no Python inner functions, no sibling nav) | 18 bundled `web-tree-sitter` WASM grammars + VS Code LSP fallback |
| **Multi-Selection Ops** | Partial | Full `s`, `S`, `Alt-s`, `K`, `Alt-K`, `C`, `Alt-C`, `&`, `_`, `(`, `)`, `Alt-(`, `Alt-)`, `,`, `Alt-,`, `Alt--`, `Alt-_` |
| **Registers & Macros** | Single unnamed register, no macros | Full registers (`"`, `+`, `*`, `/`, `:`, `@`, `_`, `%`, `#`, `.`, `a-z`) + `Q`/`q` macros |
| **Jumplist** | VS Code back/forward only | Dedicated multi-selection cross-file jumplist (`Ctrl-s` / `Ctrl-o` / `Ctrl-i` + `Space j`) |
| **Shell Piping** | None | Full `\|`, `Alt-\|`, `!`, `Alt-!`, `$`, `:sh` / `:!` |
| **Command Line (`:`)** | Basic | Fuzzy QuickPick with command completion, aliases, history, `:sort`, `:rsort`, `:reflow`, `:w`, `:wq`, `:bc`, `:set` |
| **Configuration** | Hardcoded keymap | Auto-loads `~/.config/helix/config.toml` + VS Code settings overrides |
| **Aesthetics & UX** | Basic status text | Theme-adaptive `NOR`/`INS`/`SEL` pills, active line & gutter accent, live Helix inline diagnostics, interactive `Space` & `Space ?` menus, secondary selection highlights, live `/` preview |

## Quick Reference

- **Modes:** `i` / `a` / `I` / `A` / `o` / `O` (Insert), `v` (Select/extend), `Esc` (Normal)
- **Minor Modes:** `g` (Goto), `m` (Match / Surround / Textobjects), `Space` (Leader / LSP / Pickers), `z` / `Z` (View / Sticky View), `Ctrl-w` (Window & VS Code tab groups), `[` / `]` (Unimpaired diagnostics, git hunks, AST objects)
- **Tree-sitter AST:** `Alt-o` expand, `Alt-i` shrink, `Alt-p` / `Alt-n` prev/next sibling, `Alt-a` all siblings, `Alt-I` all children, `mif`/`maf` function, `mit`/`mat` type/class, `mia`/`maa` argument, `mic`/`mac` comment, `]f`/`[f` jump functions
- **Surround:** `mm` matching bracket, `ms<c>` add, `mr<old><new>` replace (`mrm(` for closest pair), `md<c>` delete (with count, e.g. `2md(`)
- **Multi-Cursor & Regex:** `s` select matches, `S` split on regex, `Alt-s` split on newline, `K` / `Alt-K` keep/remove matching, `&` align, `_` trim, `C` / `Alt-C` clone cursor down/up
- **Shell & Commands:** `\|` pipe replace, `Alt-\|` pipe-to, `!` insert output, `Alt-!` append output, `$` filter by exit code, `:` typable command line

## Configuration

### Native `config.toml` Support
`helix.autoLoadConfigToml` is enabled by default and reads `~/.config/helix/config.toml` (or set `helix.configTomlPath`). Supports:
- `[editor]` (`line-number`, `text-width`, `shell`, `auto-pairs`, `[editor.search]`)
- `[keys.normal]`, `[keys.select]`, `[keys.insert]` — single commands, command arrays, nested chords (e.g. `j = { k = "normal_mode" }`), `:typable-commands`, and `"no_op"`.

### Theme Customization
All visual accents expose standard VS Code `workbench.colorCustomizations` tokens:
- `helix.normalModeBackground` / `helix.normalModeForeground`
- `helix.insertModeBackground` / `helix.insertModeForeground`
- `helix.selectModeBackground` / `helix.selectModeForeground`
- `helix.yankHighlightBackground`
- `helix.secondarySelectionBackground` / `helix.secondarySelectionBorder`
- `helix.searchPreviewBackground` / `helix.searchPreviewBorder`

### macOS Key Repeat (Holding `h/j/k/l/w/b/W`)
To let held motion keys repeat smoothly on macOS instead of triggering Press-and-Hold accent popups:
```sh
defaults write com.vscodium ApplePressAndHoldEnabled -bool false   # VSCodium
defaults write com.microsoft.VSCode ApplePressAndHoldEnabled -bool false  # VS Code
```
Then restart VS Code / VSCodium.

### Learning Hints
Helix periodically shows a clean, theme-native floating card in the top-right empty area of the editor (180+ curated tips) that auto-hides after a comfortable reading time and pauses during Insert mode. Run **Helix: Show Next Tip** anytime, or disable immediately in `settings.json`:
```json
{
  "helix.learningHints.enabled": false
}
```

### Markdown Support & Policy
- **Standard `.md` Text Editor:** Full Helix modal editing (`Normal`, `Select`, `Insert`, multi-cursor, search, Tree-sitter).
- **Markdown Preview (`markdown.preview` / `vscode.markdown.preview.editor`):** Full read-only Helix navigation (`h`/`j`/`k`/`l`, `w`/`b`/`e`/`W`/`B`/`E`, `I`/`A`/`gh`/`gs`/`gl`, `gg`/`ge`/`G`, `Ctrl-d`/`u`/`f`/`b`, `zt`/`zz`/`zb`, counts), live search (`/`/`?`/`n`/`N`/`*`/`Esc`), selection & yank (`v`/`x`/`%`/`y`), and `H`/`L`/`Space`/`Ctrl-w`.
- **Rich Markdown Editor (`vscode.markdown.editor`):** **Helix editor mode is intentionally disallowed here.** VS Code's built-in `vscode.markdown.editor` runs a closed `EditContext` webview iframe that does not support synchronous modal key interception without typing conflicts or lag; Helix stays completely out of the way so native non-Helix VS Code editing works normally.

> **Note:** Do not set `extensions.experimental.affinity` for `lauel09.helix` if you use Markdown Preview, as placing Helix in a separate extension host prevents VS Code's built-in Markdown extension from loading Helix's preview scripts.

## Development

```bash
npm install
npm run typecheck
npm test
npm run build:prod
npm run pack
```
