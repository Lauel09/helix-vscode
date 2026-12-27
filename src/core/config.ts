import { parse as parseToml } from 'smol-toml';
import { HelixConfig, LanguageOverrideConfig } from './types';

export const DEFAULT_AUTO_PAIRS: Record<string, string> = {
  '(': ')',
  '{': '}',
  '[': ']',
  '"': '"',
  "'": "'",
  '`': '`',
};

export const DEFAULT_CONFIG: HelixConfig = {
  smartCaseSearch: true,
  wrapAroundSearch: true,
  useSystemClipboard: true,
  textWidth: 80,
  lineNumber: 'unchanged',
  showWhichKey: true,
  whichKeyDelayMs: 0,
  insertChordTimeoutMs: 250,
  shell: ['sh', '-c'],
  autoPairs: { ...DEFAULT_AUTO_PAIRS },
  keys: {
    normal: {},
    select: {},
    insert: {},
  },
};

export interface ParsedHelixToml {
  editor?: {
    'line-number'?: 'absolute' | 'relative';
    'text-width'?: number;
    'default-yank-register'?: string;
    'shell'?: string[];
    'auto-pairs'?: boolean | Record<string, string>;
    search?: {
      'smart-case'?: boolean;
      'wrap-around'?: boolean;
    };
    'cursor-shape'?: {
      normal?: string;
      insert?: string;
      select?: string;
    };
    'soft-wrap'?: {
      enable?: boolean;
      'max-wrap'?: number;
      'wrap-at-text-width'?: boolean;
    };
    whitespace?: {
      render?: string | Record<string, string>;
    };
    'indent-guides'?: {
      render?: boolean;
      character?: string;
      'skip-levels'?: number;
    };
    'inline-diagnostics'?: {
      'cursor-line'?: string;
      'other-lines'?: string;
    };
    statusline?: {
      left?: string[];
      center?: string[];
      right?: string[];
      separator?: string;
    };
  };
  keys?: {
    normal?: Record<string, unknown>;
    select?: Record<string, unknown>;
    insert?: Record<string, unknown>;
  };
}

interface ParsedLanguagesToml {
  language?: Array<{
    name?: string;
    scope?: string;
    'file-types'?: Array<string | { glob?: string }>;
    indent?: {
      'tab-width'?: number;
      unit?: string;
    };
    'text-width'?: number;
    'auto-format'?: boolean;
    'comment-token'?: string;
    'soft-wrap'?: {
      enable?: boolean;
      'max-wrap'?: number;
      'wrap-at-text-width'?: boolean;
    };
    rulers?: number[];
  }>;
}

const VSCODE_TO_HELIX_LANG: Record<string, string> = {
  javascriptreact: 'jsx',
  typescriptreact: 'tsx',
  shellscript: 'bash',
  dockercompose: 'yaml',
  jsonc: 'json',
};

function mapHelixCursorShape(shape?: string): string | undefined {
  if (!shape) return undefined;
  switch (shape) {
    case 'block':
      return 'block';
    case 'bar':
    case 'line':
      return 'line';
    case 'underline':
      return 'underline';
    case 'block-outline':
      return 'block-outline';
    case 'line-thin':
      return 'line-thin';
    case 'underline-thin':
      return 'underline-thin';
    default:
      return undefined;
  }
}

/**
 * Parse a Helix `config.toml` string and merge it onto a base HelixConfig.
 */
export function parseHelixConfigToml(tomlContent: string, base: HelixConfig = DEFAULT_CONFIG): HelixConfig {
  const parsed = parseToml(tomlContent) as unknown as ParsedHelixToml;
  const result: HelixConfig = {
    ...base,
    shell: [...base.shell],
    autoPairs: { ...base.autoPairs },
    keys: {
      normal: deepMergeRecord(base.keys.normal, {}),
      select: deepMergeRecord(base.keys.select, {}),
      insert: deepMergeRecord(base.keys.insert, {}),
    },
  };

  if (parsed.editor) {
    const ed = parsed.editor;
    if (ed['line-number'] === 'absolute' || ed['line-number'] === 'relative') {
      result.lineNumber = ed['line-number'];
    }
    if (typeof ed['text-width'] === 'number' && ed['text-width'] > 0) {
      result.textWidth = ed['text-width'];
    }
    if (ed['default-yank-register'] === '+' || ed['default-yank-register'] === '*') {
      result.useSystemClipboard = true;
    } else if (ed['default-yank-register'] === '"') {
      result.useSystemClipboard = false;
    }
    if (Array.isArray(ed.shell) && ed.shell.every((s) => typeof s === 'string') && ed.shell.length > 0) {
      result.shell = [...ed.shell];
    }
    if (ed['auto-pairs'] === false) {
      result.autoPairs = {};
    } else if (ed['auto-pairs'] && typeof ed['auto-pairs'] === 'object') {
      result.autoPairs = { ...ed['auto-pairs'] };
    }
    if (ed.search) {
      if (typeof ed.search['smart-case'] === 'boolean') {
        result.smartCaseSearch = ed.search['smart-case'];
      }
      if (typeof ed.search['wrap-around'] === 'boolean') {
        result.wrapAroundSearch = ed.search['wrap-around'];
      }
    }
    if (ed['cursor-shape']) {
      const cs = ed['cursor-shape'];
      result.cursorShape = {
        ...result.cursorShape,
        ...(mapHelixCursorShape(cs.normal) ? { normal: mapHelixCursorShape(cs.normal) } : {}),
        ...(mapHelixCursorShape(cs.insert) ? { insert: mapHelixCursorShape(cs.insert) } : {}),
        ...(mapHelixCursorShape(cs.select) ? { select: mapHelixCursorShape(cs.select) } : {}),
      };
    }
    if (ed['soft-wrap']) {
      const sw = ed['soft-wrap'];
      result.softWrap = {
        ...result.softWrap,
        ...(typeof sw.enable === 'boolean' ? { enable: sw.enable } : {}),
        ...(typeof sw['max-wrap'] === 'number' ? { maxWrap: sw['max-wrap'] } : {}),
        ...(typeof sw['wrap-at-text-width'] === 'boolean' ? { wrapAtTextWidth: sw['wrap-at-text-width'] } : {}),
      };
    }
    if (ed.whitespace?.render !== undefined) {
      const r = ed.whitespace.render;
      if (r === 'all' || r === 'none') {
        result.whitespace = { render: r };
      } else if (typeof r === 'object') {
        const vals = Object.values(r);
        result.whitespace = {
          render: vals.includes('all') ? 'all' : vals.includes('none') ? 'none' : 'boundary',
        };
      }
    }
    if (ed['indent-guides']) {
      const ig = ed['indent-guides'];
      result.indentGuides = {
        ...result.indentGuides,
        ...(typeof ig.render === 'boolean' ? { render: ig.render } : {}),
        ...(typeof ig.character === 'string' ? { character: ig.character } : {}),
        ...(typeof ig['skip-levels'] === 'number' ? { skipLevels: ig['skip-levels'] } : {}),
      };
    }
    if (ed['inline-diagnostics']) {
      const id = ed['inline-diagnostics'];
      const valid = new Set(['disable', 'hint', 'info', 'warning', 'error']);
      result.inlineDiagnostics = {
        ...result.inlineDiagnostics,
        ...(id['cursor-line'] && valid.has(id['cursor-line'])
          ? { cursorLine: id['cursor-line'] as 'disable' | 'hint' | 'info' | 'warning' | 'error' }
          : {}),
        ...(id['other-lines'] && valid.has(id['other-lines'])
          ? { otherLines: id['other-lines'] as 'disable' | 'hint' | 'info' | 'warning' | 'error' }
          : {}),
      };
    }
    if (ed.statusline) {
      const sl = ed.statusline;
      result.statusline = {
        ...result.statusline,
        ...(Array.isArray(sl.left) ? { left: sl.left.filter((s) => typeof s === 'string') } : {}),
        ...(Array.isArray(sl.center) ? { center: sl.center.filter((s) => typeof s === 'string') } : {}),
        ...(Array.isArray(sl.right) ? { right: sl.right.filter((s) => typeof s === 'string') } : {}),
        ...(typeof sl.separator === 'string' ? { separator: sl.separator } : {}),
      };
    }
  }

  if (parsed.keys) {
    if (parsed.keys.normal && typeof parsed.keys.normal === 'object') {
      result.keys.normal = deepMergeRecord(result.keys.normal, parsed.keys.normal);
    }
    if (parsed.keys.select && typeof parsed.keys.select === 'object') {
      result.keys.select = deepMergeRecord(result.keys.select, parsed.keys.select);
    }
    if (parsed.keys.insert && typeof parsed.keys.insert === 'object') {
      result.keys.insert = deepMergeRecord(result.keys.insert, parsed.keys.insert);
    }
  }

  return result;
}

export function mergeUserConfig(base: HelixConfig, overrides: Partial<HelixConfig>): HelixConfig {
  return {
    ...base,
    ...overrides,
    shell: overrides.shell ? [...overrides.shell] : [...base.shell],
    insertChordTimeoutMs: overrides.insertChordTimeoutMs ?? base.insertChordTimeoutMs,
    autoPairs: overrides.autoPairs ? { ...overrides.autoPairs } : { ...base.autoPairs },
    languages: overrides.languages
      ? { ...(base.languages ?? {}), ...overrides.languages }
      : base.languages
        ? { ...base.languages }
        : undefined,
    keys: {
      normal: deepMergeRecord(base.keys.normal, overrides.keys?.normal ?? {}),
      select: deepMergeRecord(base.keys.select, overrides.keys?.select ?? {}),
      insert: deepMergeRecord(base.keys.insert, overrides.keys?.insert ?? {}),
    },
  };
}

/**
 * Parse Helix `languages.toml` into per-language overrides keyed by lowercase language name.
 */
export function parseHelixLanguagesToml(tomlContent: string): Record<string, LanguageOverrideConfig> {
  const parsed = parseToml(tomlContent) as unknown as ParsedLanguagesToml;
  const out: Record<string, LanguageOverrideConfig> = {};
  if (!Array.isArray(parsed.language)) return out;

  for (const entry of parsed.language) {
    if (!entry?.name || typeof entry.name !== 'string') continue;
    const key = entry.name.toLowerCase();
    const fileTypes = Array.isArray(entry['file-types'])
      ? entry['file-types']
          .map((ft) => (typeof ft === 'string' ? ft : ft?.glob))
          .filter((s): s is string => typeof s === 'string')
      : undefined;
    out[key] = {
      name: entry.name,
      scope: typeof entry.scope === 'string' ? entry.scope : undefined,
      fileTypes,
      tabWidth: typeof entry.indent?.['tab-width'] === 'number' ? entry.indent['tab-width'] : undefined,
      indentUnit: typeof entry.indent?.unit === 'string' ? entry.indent.unit : undefined,
      textWidth: typeof entry['text-width'] === 'number' ? entry['text-width'] : undefined,
      autoFormat: typeof entry['auto-format'] === 'boolean' ? entry['auto-format'] : undefined,
      commentToken: typeof entry['comment-token'] === 'string' ? entry['comment-token'] : undefined,
      softWrap: entry['soft-wrap']
        ? {
            enable: typeof entry['soft-wrap'].enable === 'boolean' ? entry['soft-wrap'].enable : undefined,
            maxWrap:
              typeof entry['soft-wrap']['max-wrap'] === 'number' ? entry['soft-wrap']['max-wrap'] : undefined,
            wrapAtTextWidth:
              typeof entry['soft-wrap']['wrap-at-text-width'] === 'boolean'
                ? entry['soft-wrap']['wrap-at-text-width']
                : undefined,
          }
        : undefined,
      rulers: Array.isArray(entry.rulers)
        ? entry.rulers.filter((n): n is number => typeof n === 'number')
        : undefined,
    };
  }
  return out;
}

export function resolveLanguageConfig(
  config: HelixConfig,
  languageId: string,
): LanguageOverrideConfig | undefined {
  if (!config.languages) return undefined;
  const low = languageId.toLowerCase();
  if (config.languages[low]) return config.languages[low];
  const mapped = VSCODE_TO_HELIX_LANG[low];
  if (mapped && config.languages[mapped]) return config.languages[mapped];
  return undefined;
}

function deepMergeRecord(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...a };
  for (const [k, v] of Object.entries(b)) {
    if (
      v &&
      typeof v === 'object' &&
      !Array.isArray(v) &&
      out[k] &&
      typeof out[k] === 'object' &&
      !Array.isArray(out[k])
    ) {
      out[k] = deepMergeRecord(out[k] as Record<string, unknown>, v as Record<string, unknown>);
    } else {
      out[k] = v;
    }
  }
  return out;
}
