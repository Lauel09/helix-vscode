import { TYPABLE_COMMANDS } from './commands';
import {
  GOTO_MAP,
  MATCH_MAP,
  NORMAL_DEFAULTS,
  SPACE_MAP,
  UNIMPAIRED_NEXT_MAP,
  UNIMPAIRED_PREV_MAP,
  VIEW_MAP,
  WINDOW_MAP,
  WINDOW_MOVE_MAP,
} from './keymap';

export interface HelixCommandCatalogEntry {
  name: string;
  bindings: string[];
  doc: string;
  kind: 'static' | 'typable';
}

const STATIC_DOCS: Record<string, string> = {
  no_op: 'Do nothing',
  move_char_left: 'Move left',
  move_char_right: 'Move right',
  move_visual_line_down: 'Move down',
  move_visual_line_up: 'Move up',
  move_line_down: 'Move line down',
  move_line_up: 'Move line up',
  move_next_word_start: 'Move to start of next word',
  move_prev_word_start: 'Move to start of previous word',
  move_next_word_end: 'Move to end of next word',
  move_next_long_word_start: 'Move to start of next WORD',
  move_prev_long_word_start: 'Move to start of previous WORD',
  move_next_long_word_end: 'Move to end of next WORD',
  move_next_sub_word_start: 'Move to start of next sub word',
  move_prev_sub_word_start: 'Move to start of previous sub word',
  move_next_sub_word_end: 'Move to end of next sub word',
  find_next_char: 'Find next char',
  find_prev_char: 'Find previous char',
  find_till_char: 'Find till next char',
  till_prev_char: 'Find till previous char',
  repeat_last_motion: 'Repeat last motion',
  goto_line: 'Go to line number <n> else last line',
  page_up: 'Move page up',
  page_down: 'Move page down',
  page_cursor_half_up: 'Move cursor and page half page up',
  page_cursor_half_down: 'Move cursor and page half page down',
  jump_forward: 'Jump forward on the jumplist',
  jump_backward: 'Jump backward on the jumplist',
  save_selection: 'Save the current selection to the jumplist',
  expand_selection: 'Expand selection to parent syntax node (Tree-sitter)',
  shrink_selection: 'Shrink selection to child syntax node (Tree-sitter)',
  select_prev_sibling: 'Select previous sibling syntax node (Tree-sitter)',
  select_next_sibling: 'Select next sibling syntax node (Tree-sitter)',
  select_all_siblings: 'Select all sibling syntax nodes (Tree-sitter)',
  select_all_children: 'Select all child syntax nodes (Tree-sitter)',
  replace: 'Replace selection with a character',
  replace_with_yanked: 'Replace selection with yanked text',
  switch_case: 'Switch case of the selected text',
  switch_to_lowercase: 'Set the selected text to lower case',
  switch_to_uppercase: 'Set the selected text to upper case',
  insert_mode: 'Insert before selection',
  append_mode: 'Insert after selection',
  insert_at_line_start: 'Insert at start of line',
  insert_at_line_end: 'Insert at end of line',
  open_below: 'Open new line below selection',
  open_above: 'Open new line above selection',
  repeat_last_insert: 'Repeat last insert or change',
  undo: 'Undo change',
  redo: 'Redo change',
  earlier: 'Move backward in history',
  later: 'Move forward in history',
  yank: 'Yank selection to register',
  paste_after: 'Paste after selection',
  paste_before: 'Paste before selection',
  select_register: 'Select register to yank to or paste from',
  indent: 'Indent selection',
  unindent: 'Unindent selection',
  format_selections: 'Format selection via LSP',
  delete_selection: 'Delete selection (and yank)',
  delete_selection_noyank: 'Delete selection without yanking',
  change_selection: 'Change selection (delete and enter insert mode)',
  change_selection_noyank: 'Change selection without yanking',
  increment: 'Increment number or boolean under cursor',
  decrement: 'Decrement number or boolean under cursor',
  toggle_comments: 'Comment/uncomment the selections',
  toggle_block_comments: 'Block comment/uncomment the selections',
  join_selections: 'Join lines inside selection',
  join_selections_space: 'Join lines inside selection and select spaces',
  move_lines_up: 'Move selected lines up',
  move_lines_down: 'Move selected lines down',
  record_macro: 'Start/stop recording macro',
  replay_macro: 'Replay macro from register',
  shell_pipe: 'Pipe each selection through shell command, replacing with output',
  shell_pipe_to: 'Pipe each selection into shell command, ignoring output',
  shell_insert_output: 'Run shell command, inserting output before each selection',
  shell_append_output: 'Run shell command, appending output after each selection',
  shell_keep_pipe: 'Pipe each selection into shell, keep where exit status is 0',
  select_regex: 'Select all regex matches inside selections',
  split_selection: 'Split selection into sub-selections on regex matches',
  split_selection_on_newline: 'Split selection on newlines',
  merge_selections: 'Merge selections',
  merge_consecutive_selections: 'Merge consecutive selections',
  align_selections: 'Align selections in columns',
  trim_selections: 'Trim whitespace from the selection',
  collapse_selection: 'Collapse selection onto a single cursor',
  flip_selections: 'Flip selection cursor and anchor',
  ensure_selections_forward: 'Ensure all selections face forward',
  keep_primary_selection: 'Keep only the primary selection',
  remove_primary_selection: 'Remove the primary selection',
  copy_selection_on_next_line: 'Copy selection onto the next line',
  copy_selection_on_prev_line: 'Copy selection onto the previous line',
  rotate_selections_backward: 'Rotate main selection backward',
  rotate_selections_forward: 'Rotate main selection forward',
  rotate_selection_contents_backward: 'Rotate selection contents backward',
  rotate_selection_contents_forward: 'Rotate selection contents forward',
  select_all: 'Select entire file',
  extend_line_below: 'Select current line; if already selected, extend to next line',
  extend_to_line_bounds: 'Extend selections to line bounds',
  shrink_to_line_bounds: 'Shrink selections to line bounds',
  keep_selections: 'Keep selections matching regex',
  remove_selections: 'Remove selections matching regex',
  search: 'Search for regex pattern forward',
  rsearch: 'Search for regex pattern backward',
  search_next: 'Select next search match',
  search_prev: 'Select previous search match',
  search_selection_detect_word_boundaries: 'Use current selection as search pattern (word boundaries)',
  search_selection: 'Use current selection as search pattern',
  select_mode: 'Enter/exit select (extend) mode',
  goto_mode: 'Enter goto mode',
  match_mode: 'Enter match/surround mode',
  command_mode: 'Enter typable command mode (:)',
  view_mode: 'Enter view mode',
  sticky_view_mode: 'Enter sticky view mode',
  window_mode: 'Enter window mode',
  space_mode: 'Enter space leader mode',
  unimpaired_prev_mode: 'Enter previous unimpaired mode ([)',
  unimpaired_next_mode: 'Enter next unimpaired mode (])',
  vscode_command_palette: 'Open VS Code built-in Command Palette',
};

function formatKeyDisplay(key: string): string {
  if (key === ' ') return 'Space';
  if (key.startsWith('C-') || key.startsWith('A-')) return `<${key}>`;
  if (key.length > 1) return `<${key.toLowerCase()}>`;
  return key;
}

/**
 * Build the complete Helix Command Palette catalog (`Space ?`),
 * matching native Helix's `name | bindings | doc` format.
 */
export function buildHelixCommandCatalog(): HelixCommandCatalogEntry[] {
  const byName = new Map<string, HelixCommandCatalogEntry>();

  const ensure = (name: string, doc: string, kind: 'static' | 'typable' = 'static') => {
    let entry = byName.get(name);
    if (!entry) {
      entry = { name, bindings: [], doc, kind };
      byName.set(name, entry);
    }
    return entry;
  };

  const addBinding = (name: string, binding: string, doc?: string) => {
    const entry = ensure(name, doc ?? STATIC_DOCS[name] ?? name.replace(/_/g, ' '), 'static');
    if (!entry.bindings.includes(binding)) {
      entry.bindings.push(binding);
    }
  };

  // Seed no_op first (matches native Helix screenshot!)
  ensure('no_op', STATIC_DOCS.no_op, 'static');

  // Top-level normal defaults
  for (const [key, target] of Object.entries(NORMAL_DEFAULTS)) {
    if (typeof target === 'string') {
      addBinding(target, formatKeyDisplay(key));
    }
  }

  // Minor-mode maps
  const prefixedMaps: [string, Record<string, { command: string; label: string }>][] = [
    ['g', GOTO_MAP],
    ['m', MATCH_MAP],
    ['Space ', SPACE_MAP],
    ['z', VIEW_MAP],
    ['<C-w> ', WINDOW_MAP],
    ['<C-w> m ', WINDOW_MOVE_MAP],
    [']', UNIMPAIRED_NEXT_MAP],
    ['[', UNIMPAIRED_PREV_MAP],
  ];

  for (const [prefix, map] of prefixedMaps) {
    for (const [key, info] of Object.entries(map)) {
      addBinding(info.command, `${prefix}${formatKeyDisplay(key)}`, info.label);
    }
  }

  // VS Code built-in command palette shortcut inside Helix palette
  ensure('vscode_command_palette', STATIC_DOCS.vscode_command_palette, 'static');

  // All typable `:` commands
  for (const spec of TYPABLE_COMMANDS) {
    const aliases = spec.aliases.map((a) => `:${a}`);
    byName.set(`:${spec.name}`, {
      name: `:${spec.name}`,
      bindings: aliases,
      doc: spec.description,
      kind: 'typable',
    });
  }

  return [...byName.values()];
}
