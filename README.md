# Helix Editor for VS Code (`helix-vscode`)

A complete, faithful **Helix modal editor engine** for Visual Studio Code — built with a decoupled pure-TypeScript Helix selection core, **real `web-tree-sitter` WASM AST parsing**, full registers/macros/jumplist/shell-piping/typable `:` command line, and native `config.toml` support.

Inspired by [`jasonwilliams/vscode-helix`](https://github.com/jasonwilliams/vscode-helix) and engineered for full parity with [`docs.helix-editor.com`](https://docs.helix-editor.com/).

## Key Upgrades over `vscode-helix`

| Capability | `vscode-helix` | `helix-vscode` |
| --- | --- | --- |
| **Selection Model** | VS Code/Vim shim (leftover `dd`/`cc`/`yy`, no selection-first core) | Faithful `helix-core` directional `[anchor, head)` multi-selection algebra |
| **Tree-sitter AST** | None (`mif` == `maf`, no Python inner functions, no sibling nav) | Bundled `web-tree-sitter` WASM grammars (18 languages) + LSP fallback |
| **Multi-Selection Ops** | Partial | Full `s`, `S`, `Alt-s`, `K`, `Alt-K`, `C`, `Alt-C`, `&`, `_`, `(`, `)`, `Alt-(`, `Alt-)`, `,`, `Alt-,`, `Alt--`, `Alt-_` |
| **Registers & Macros** | Single unnamed register, no macros | Full registers (`"`, `+`, `*`, `/`, `:`, `@`, `_`, `%`, `#`, `.`, `a-z`) + `Q`/`q` macros |
| **Jumplist** | VS Code back/forward only | Dedicated multi-selection cross-file jumplist (`Ctrl-s`/`Ctrl-o`/`Ctrl-i` + `Space j`) |
| **Shell Piping** | None | Full `|`, `Alt-|`, `!`, `Alt-!`, `$`, `:sh` / `:!` |
| **Command Line (`:`)** | Basic | Interactive QuickPick with fuzzy completion, aliases, history, `:sort`, `:rsort`, `:reflow`, `:w`, `:wq`, `:bc`, `:set`, etc. |
| **Configuration** | Hardcoded keymap | Auto-loads `~/.config/helix/config.toml` + VS Code settings overrides |
| **UX Polish** | Basic mode text | Live which-key minor-mode hints, primary vs secondary selection highlights, live `/` search preview, yank flash |

## Building & Packaging

```bash
npm install
npm run typecheck
npm test
npm run build:prod
npm run pack
```

Install the resulting `helix-1.0.0.vsix` via **Extensions: Install from VSIX...** in VS Code / VSCodium (or `codium --install-extension helix-1.0.0.vsix`), or directly from Open VSX (`lauel09.helix`).

## Configuration

### Using your existing Helix `config.toml`
By default, `helix.autoLoadConfigToml` is enabled and reads `~/.config/helix/config.toml` (or set `helix.configTomlPath`). Supported sections include:
- `[editor]` (`line-number`, `text-width`, `shell`, `auto-pairs`, `[editor.search]`)
- `[keys.normal]`, `[keys.select]`, `[keys.insert]` — single commands, multi-command arrays, nested chords (e.g. `j = { k = "normal_mode" }`), `:typable-commands`, and `"no_op"`.

### Recommended VS Code Performance Setting
```json
"extensions.experimental.affinity": {
  "lauel09.helix": 1
}
```
