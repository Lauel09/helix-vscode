import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

interface ThemeContribution {
  id?: string;
  label?: string;
  path?: string;
}

/**
 * Strip JSONC comments and trailing commas so VS Code theme JSON files parse reliably.
 */
function parseJsonc(raw: string): Record<string, unknown> | null {
  try {
    // Strip // and /* */ comments while preserving string literals
    const stripped = raw
      .replace(/\\"|"(?:\\"|[^"])*"|(\/\/.*|\/\*[\s\S]*?\*\/)/g, (m, comment) => (comment ? '' : m))
      .replace(/,\s*([}\]])/g, '$1');
    return JSON.parse(stripped) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function loadThemeColorsRecursive(themeFilePath: string, depth = 0): Record<string, string> {
  if (depth > 5 || !fs.existsSync(themeFilePath)) return {};
  const parsed = parseJsonc(fs.readFileSync(themeFilePath, 'utf8'));
  if (!parsed) return {};

  let merged: Record<string, string> = {};
  if (typeof parsed.include === 'string') {
    const parentPath = path.resolve(path.dirname(themeFilePath), parsed.include);
    merged = loadThemeColorsRecursive(parentPath, depth + 1);
  }
  if (parsed.colors && typeof parsed.colors === 'object') {
    for (const [k, v] of Object.entries(parsed.colors as Record<string, unknown>)) {
      if (typeof v === 'string') {
        merged[k] = v;
      }
    }
  }
  return merged;
}

function isChromaticHex(hex: string): boolean {
  const clean = hex.trim().replace(/^#/, '');
  if (clean.length < 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return false;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  // Require meaningful saturation so plain grey/white doesn't masquerade as an accent
  return max - min >= 28;
}

let cachedThemeName: string | undefined;
let cachedAccentColor: string | null | undefined;

/**
 * Inspect the user's currently active VS Code color theme and derive a matching,
 * high-readability accent color for the active line number.
 * Cached per theme name so disk I/O only runs once when the theme changes.
 */
export function resolveThemeAccentLineNumberColor(): string | null {
  const activeThemeName = vscode.workspace.getConfiguration('workbench').get<string>('colorTheme', '').trim();
  if (!activeThemeName) return null;
  if (cachedThemeName === activeThemeName && cachedAccentColor !== undefined) {
    return cachedAccentColor;
  }

  let themePath: string | null = null;
  for (const ext of vscode.extensions.all) {
    const contributes = (ext.packageJSON as { contributes?: { themes?: ThemeContribution[] } })?.contributes;
    const themes = contributes?.themes;
    if (!Array.isArray(themes)) continue;
    for (const t of themes) {
      if (t.id === activeThemeName || t.label === activeThemeName) {
        if (t.path) {
          themePath = path.join(ext.extensionPath, t.path);
          break;
        }
      }
    }
    if (themePath) break;
  }

  if (!themePath) {
    cachedThemeName = activeThemeName;
    cachedAccentColor = null;
    return null;
  }
  const colors = loadThemeColorsRecursive(themePath);

  // If the theme already defines a chromatic active line number color, respect it!
  const existingActive = colors['editorLineNumber.activeForeground'];
  if (existingActive && isChromaticHex(existingActive)) {
    cachedThemeName = activeThemeName;
    cachedAccentColor = existingActive.slice(0, 7);
    return cachedAccentColor;
  }

  // Otherwise pick the active theme's own natural accent color (in priority order)
  const candidates = [
    'editorCursor.foreground',
    'textLink.foreground',
    'activityBarBadge.background',
    'terminal.ansiYellow',
    'terminal.ansiCyan',
    'focusBorder',
    'button.background',
    'textLink.activeForeground',
  ];

  for (const key of candidates) {
    const val = colors[key];
    if (val && isChromaticHex(val)) {
      cachedThemeName = activeThemeName;
      cachedAccentColor = val.slice(0, 7);
      return cachedAccentColor;
    }
  }

  cachedThemeName = activeThemeName;
  cachedAccentColor = null;
  return null;
}
