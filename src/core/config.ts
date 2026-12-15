import { parse as parseToml } from 'smol-toml';
import { HelixConfig } from './types';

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
  };
  keys?: {
    normal?: Record<string, unknown>;
    select?: Record<string, unknown>;
    insert?: Record<string, unknown>;
  };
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
    autoPairs: overrides.autoPairs ? { ...overrides.autoPairs } : { ...base.autoPairs },
    keys: {
      normal: deepMergeRecord(base.keys.normal, overrides.keys?.normal ?? {}),
      select: deepMergeRecord(base.keys.select, overrides.keys?.select ?? {}),
      insert: deepMergeRecord(base.keys.insert, overrides.keys?.insert ?? {}),
    },
  };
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
