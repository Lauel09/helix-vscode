import { KeyHint, MinorMode } from './types';

/**
 * Complete Helix Default Keymap & Minor-Mode Which-Key Hints (`docs.helix-editor.com/keymap.html`).
 * Supports Helix config.toml remappings: single command string, array of commands (macros),
 * nested keymap objects (prefix chords), or "no_op".
 */

export type KeyBindingTarget = string | string[] | KeymapNode;

export interface KeymapNode {
  [key: string]: KeyBindingTarget;
}

export const NORMAL_DEFAULTS: KeymapNode = {
  // Movement
  h: 'move_char_left',
  Left: 'move_char_left',
  H: 'goto_previous_buffer',
  j: 'move_visual_line_down',
  Down: 'move_visual_line_down',
  k: 'move_visual_line_up',
  Up: 'move_visual_line_up',
  l: 'move_char_right',
  Right: 'move_char_right',
  L: 'goto_next_buffer',
  w: 'move_next_word_start',
  b: 'move_prev_word_start',
  e: 'move_next_word_end',
  W: 'move_next_long_word_start',
  B: 'move_prev_long_word_start',
  E: 'move_next_long_word_end',
  'A-w': 'move_next_sub_word_start',
  'A-b': 'move_prev_sub_word_start',
  'A-e': 'move_next_sub_word_end',
  f: 'find_next_char',
  F: 'find_prev_char',
  t: 'find_till_char',
  T: 'till_prev_char',
  G: 'goto_line',
  'A-.': 'repeat_last_motion',
  Home: 'goto_line_start',
  End: 'goto_line_end',
  'C-b': 'page_up',
  PageUp: 'page_up',
  'C-f': 'page_down',
  PageDown: 'page_down',
  'C-u': 'page_cursor_half_up',
  'C-d': 'page_cursor_half_down',
  'C-i': 'jump_forward',
  'C-o': 'jump_backward',
  'C-s': 'save_selection',

  // Tree-sitter / Syntax tree navigation
  'A-o': 'expand_selection',
  'A-i': 'shrink_selection',
  'A-p': 'select_prev_sibling',
  'A-n': 'select_next_sibling',
  'A-a': 'select_all_siblings',
  'A-I': 'select_all_children',

  // Changes
  r: 'replace',
  R: 'replace_with_yanked',
  '~': 'switch_case',
  '`': 'switch_to_lowercase',
  'A-`': 'switch_to_uppercase',
  i: 'insert_mode',
  a: 'append_mode',
  I: 'insert_at_line_start',
  A: 'insert_at_line_end',
  o: 'open_below',
  O: 'open_above',
  '.': 'repeat_last_insert',
  u: 'undo',
  U: 'redo',
  'A-u': 'earlier',
  'A-U': 'later',
  y: 'yank',
  p: 'paste_after',
  P: 'paste_before',
  '"': 'select_register',
  '>': 'indent',
  '<': 'unindent',
  '=': 'format_selections',
  d: 'delete_selection',
  'A-d': 'delete_selection_noyank',
  c: 'change_selection',
  'A-c': 'change_selection_noyank',
  'C-a': 'increment',
  'C-x': 'decrement',
  'C-c': 'toggle_comments',
  J: 'join_selections',
  'A-J': 'join_selections_space',
  'A-j': 'move_lines_down',
  'A-k': 'move_lines_up',

  // Macros
  Q: 'record_macro',
  q: 'replay_macro',

  // Shell
  '|': 'shell_pipe',
  'A-|': 'shell_pipe_to',
  '!': 'shell_insert_output',
  'A-!': 'shell_append_output',
  $: 'shell_keep_pipe',

  // Selection manipulation
  s: 'select_regex',
  S: 'split_selection',
  'A-s': 'split_selection_on_newline',
  'A--': 'merge_selections',
  'A-_': 'merge_consecutive_selections',
  '&': 'align_selections',
  _: 'trim_selections',
  ';': 'collapse_selection',
  'A-;': 'flip_selections',
  'A-:': 'ensure_selections_forward',
  ',': 'keep_primary_selection',
  'A-,': 'remove_primary_selection',
  C: 'copy_selection_on_next_line',
  'A-C': 'copy_selection_on_prev_line',
  '(': 'rotate_selections_backward',
  ')': 'rotate_selections_forward',
  'A-(': 'rotate_selection_contents_backward',
  'A-)': 'rotate_selection_contents_forward',
  '%': 'select_all',
  x: 'extend_line_below',
  X: 'extend_to_line_bounds',
  'A-x': 'shrink_to_line_bounds',
  K: 'keep_selections',
  'A-K': 'remove_selections',

  // Search
  '/': 'search',
  '?': 'rsearch',
  n: 'search_next',
  N: 'search_prev',
  '*': 'search_selection_detect_word_boundaries',
  'A-*': 'search_selection',

  // Minor modes
  v: 'select_mode',
  g: 'goto_mode',
  m: 'match_mode',
  ':': 'command_mode',
  z: 'view_mode',
  Z: 'sticky_view_mode',
  'C-w': 'window_mode',
  ' ': 'space_mode',
  '[': 'unimpaired_prev_mode',
  ']': 'unimpaired_next_mode',
};

export const GOTO_MAP: Record<string, { command: string; label: string }> = {
  g: { command: 'goto_file_start', label: 'Goto line <n> / file start' },
  e: { command: 'goto_last_line', label: 'Goto last line' },
  E: { command: 'goto_file_end', label: 'Goto EOF' },
  f: { command: 'goto_file', label: 'Goto file under cursor' },
  h: { command: 'goto_line_start', label: 'Goto line start' },
  l: { command: 'goto_line_end', label: 'Goto line end' },
  s: { command: 'goto_first_nonwhitespace', label: 'Goto first non-blank' },
  t: { command: 'goto_window_top', label: 'Goto window top' },
  c: { command: 'goto_window_center', label: 'Goto window center' },
  b: { command: 'goto_window_bottom', label: 'Goto window bottom' },
  d: { command: 'goto_definition', label: 'Goto definition (LSP)' },
  D: { command: 'goto_declaration', label: 'Goto declaration (LSP)' },
  y: { command: 'goto_type_definition', label: 'Goto type definition (LSP)' },
  r: { command: 'goto_reference', label: 'Goto references (LSP)' },
  i: { command: 'goto_implementation', label: 'Goto implementation (LSP)' },
  a: { command: 'goto_last_accessed_file', label: 'Last accessed file' },
  m: { command: 'goto_last_modified_file', label: 'Last modified file' },
  n: { command: 'goto_next_buffer', label: 'Next buffer/tab' },
  p: { command: 'goto_previous_buffer', label: 'Previous buffer/tab' },
  k: { command: 'move_line_up', label: 'Move up' },
  j: { command: 'move_line_down', label: 'Move down' },
  '.': { command: 'goto_last_modification', label: 'Last edit location' },
  '|': { command: 'goto_column', label: 'Goto column <n>' },
  w: { command: 'goto_word', label: 'Jump to 2-char word label' },
};

export const MATCH_MAP: Record<string, { command: string; label: string }> = {
  m: { command: 'match_brackets', label: 'Goto matching bracket' },
  s: { command: 'surround_add_mode', label: 'Surround add <char>' },
  r: { command: 'surround_replace_mode', label: 'Surround replace <from><to>' },
  d: { command: 'surround_delete_mode', label: 'Surround delete <char>' },
  a: { command: 'select_textobject_around_mode', label: 'Select around textobject' },
  i: { command: 'select_textobject_inner_mode', label: 'Select inside textobject' },
};

export const SPACE_MAP: Record<string, { command: string; label: string }> = {
  f: { command: 'file_picker', label: 'Open file picker' },
  F: { command: 'file_picker_in_current_directory', label: 'Open file picker at current working directory' },
  e: { command: 'file_explorer', label: 'Open file explorer in workspace root' },
  E: { command: 'file_explorer_in_current_buffer_directory', label: "Open file explorer at current buffer's directory" },
  b: { command: 'buffer_picker', label: 'Open buffer picker' },
  j: { command: 'jumplist_picker', label: 'Open jumplist picker' },
  s: { command: 'symbol_picker', label: 'Open symbol picker' },
  S: { command: 'workspace_symbol_picker', label: 'Open workspace symbol picker' },
  d: { command: 'diagnostics_picker', label: 'Open diagnostic picker' },
  D: { command: 'workspace_diagnostics_picker', label: 'Open workspace diagnostic picker' },
  g: { command: 'changed_file_picker', label: 'Open changed file picker' },
  a: { command: 'code_action', label: 'Perform code action' },
  '\'': { command: 'last_picker', label: 'Open last picker' },
  G: { command: 'debug_mode', label: 'Debug (DAP)' },
  H: { command: 'git_hunk_mode', label: 'Git hunk actions' },
  w: { command: 'window_mode', label: 'Window' },
  y: { command: 'yank_to_clipboard', label: 'Yank selections to clipboard' },
  Y: { command: 'yank_main_selection_to_clipboard', label: 'Yank main selection to clipboard' },
  p: { command: 'paste_clipboard_after', label: 'Paste clipboard after selections' },
  P: { command: 'paste_clipboard_before', label: 'Paste clipboard before selections' },
  R: { command: 'replace_selections_with_clipboard', label: 'Replace selections by clipboard content' },
  '/': { command: 'global_search', label: 'Global search in workspace folder' },
  k: { command: 'hover', label: 'Show docs for item under cursor' },
  r: { command: 'rename_symbol', label: 'Rename symbol' },
  h: { command: 'select_references_to_symbol_under_cursor', label: 'Select symbol references' },
  c: { command: 'toggle_comments', label: 'Comment/uncomment selections' },
  C: { command: 'toggle_block_comments', label: 'Block comment/uncomment selections' },
  'A-c': { command: 'toggle_comments', label: 'Line comment/uncomment selections' },
  '?': { command: 'command_palette', label: 'Open command palette' },
};

export const VIEW_MAP: Record<string, { command: string; label: string }> = {
  z: { command: 'align_view_center', label: 'Center view' },
  c: { command: 'align_view_center', label: 'Center view' },
  t: { command: 'align_view_top', label: 'Align view top' },
  b: { command: 'align_view_bottom', label: 'Align view bottom' },
  m: { command: 'align_view_middle', label: 'Align view middle' },
  j: { command: 'scroll_down', label: 'Scroll down' },
  Down: { command: 'scroll_down', label: 'Scroll down' },
  k: { command: 'scroll_up', label: 'Scroll up' },
  Up: { command: 'scroll_up', label: 'Scroll up' },
  'C-f': { command: 'page_down', label: 'Page down' },
  PageDown: { command: 'page_down', label: 'Page down' },
  'C-b': { command: 'page_up', label: 'Page up' },
  PageUp: { command: 'page_up', label: 'Page up' },
  'C-d': { command: 'page_cursor_half_down', label: 'Half page down' },
  'C-u': { command: 'page_cursor_half_up', label: 'Half page up' },
};

export const WINDOW_MAP: Record<string, { command: string; label: string }> = {
  w: { command: 'rotate_view', label: 'Next split/group' },
  'C-w': { command: 'rotate_view', label: 'Next split/group' },
  v: { command: 'vsplit', label: 'Vertical split' },
  'C-v': { command: 'vsplit', label: 'Vertical split' },
  s: { command: 'hsplit', label: 'Horizontal split' },
  'C-s': { command: 'hsplit', label: 'Horizontal split' },
  h: { command: 'jump_view_left', label: 'Focus left group' },
  'C-h': { command: 'jump_view_left', label: 'Focus left group' },
  Left: { command: 'jump_view_left', label: 'Focus left group' },
  j: { command: 'jump_view_down', label: 'Focus below group' },
  'C-j': { command: 'jump_view_down', label: 'Focus below group' },
  Down: { command: 'jump_view_down', label: 'Focus below group' },
  k: { command: 'jump_view_up', label: 'Focus above group' },
  'C-k': { command: 'jump_view_up', label: 'Focus above group' },
  Up: { command: 'jump_view_up', label: 'Focus above group' },
  l: { command: 'jump_view_right', label: 'Focus right group' },
  'C-l': { command: 'jump_view_right', label: 'Focus right group' },
  Right: { command: 'jump_view_right', label: 'Focus right group' },
  q: { command: 'wclose', label: 'Close editor/split' },
  'C-q': { command: 'wclose', label: 'Close editor/split' },
  c: { command: 'wclose', label: 'Close editor/split' },
  o: { command: 'wonly', label: 'Close other splits' },
  'C-o': { command: 'wonly', label: 'Close other splits' },
  H: { command: 'swap_view_left', label: 'Move group left' },
  J: { command: 'swap_view_down', label: 'Move group down' },
  K: { command: 'swap_view_up', label: 'Move group up' },
  L: { command: 'swap_view_right', label: 'Move group right' },
  f: { command: 'goto_file_hsplit', label: 'Open definition aside' },
  F: { command: 'goto_file_vsplit', label: 'Open definition aside' },
  n: { command: 'new_file', label: 'New untitled file' },
  b: { command: 'toggle_sidebar', label: 'Toggle sidebar' },
  m: { command: 'window_move_mode', label: 'Move editor (v/s/p/w/j)' },
};

export const WINDOW_MOVE_MAP: Record<string, { command: string; label: string }> = {
  v: { command: 'move_editor_next_group', label: 'Move to next group' },
  s: { command: 'move_editor_below_group', label: 'Move to below group' },
  p: { command: 'move_editor_prev_group', label: 'Move to prev group' },
  w: { command: 'move_editor_new_window', label: 'Move to new window' },
  j: { command: 'rejoin_editor_main_window', label: 'Rejoin main window' },
};

export const UNIMPAIRED_NEXT_MAP: Record<string, { command: string; label: string }> = {
  d: { command: 'goto_next_diag', label: 'Next diagnostic' },
  D: { command: 'goto_last_diag', label: 'Last diagnostic' },
  g: { command: 'goto_next_change', label: 'Next git change' },
  G: { command: 'goto_last_change', label: 'Last git change' },
  h: { command: 'git_diff_hunk', label: 'Inline git diff preview' },
  s: { command: 'git_stage_hunk', label: 'Stage git hunk' },
  r: { command: 'git_revert_hunk', label: 'Revert/reset git hunk' },
  f: { command: 'goto_next_function', label: 'Next function' },
  t: { command: 'goto_next_class', label: 'Next class/type' },
  a: { command: 'goto_next_parameter', label: 'Next parameter' },
  A: { command: 'swap_next_parameter', label: 'Swap with next parameter' },
  e: { command: 'goto_next_entry', label: 'Next entry/property' },
  c: { command: 'goto_next_comment', label: 'Next comment' },
  T: { command: 'goto_next_test', label: 'Next test' },
  p: { command: 'goto_next_paragraph', label: 'Next paragraph' },
  ' ': { command: 'add_newline_below', label: 'Add blank line below' },
};

export const UNIMPAIRED_PREV_MAP: Record<string, { command: string; label: string }> = {
  d: { command: 'goto_prev_diag', label: 'Previous diagnostic' },
  D: { command: 'goto_first_diag', label: 'First diagnostic' },
  g: { command: 'goto_prev_change', label: 'Previous git change' },
  G: { command: 'goto_first_change', label: 'First git change' },
  h: { command: 'git_diff_hunk', label: 'Inline git diff preview' },
  s: { command: 'git_stage_hunk', label: 'Stage git hunk' },
  r: { command: 'git_revert_hunk', label: 'Revert/reset git hunk' },
  f: { command: 'goto_prev_function', label: 'Previous function' },
  t: { command: 'goto_prev_class', label: 'Previous class/type' },
  a: { command: 'goto_prev_parameter', label: 'Previous parameter' },
  A: { command: 'swap_prev_parameter', label: 'Swap with previous parameter' },
  e: { command: 'goto_prev_entry', label: 'Previous entry/property' },
  c: { command: 'goto_prev_comment', label: 'Previous comment' },
  T: { command: 'goto_prev_test', label: 'Previous test' },
  p: { command: 'goto_prev_paragraph', label: 'Previous paragraph' },
  ' ': { command: 'add_newline_above', label: 'Add blank line above' },
};

export const DEBUG_MAP: Record<string, { command: string; label: string }> = {
  b: { command: 'dap_toggle_breakpoint', label: 'Toggle breakpoint' },
  c: { command: 'dap_continue', label: 'Continue / Start' },
  s: { command: 'dap_step_in', label: 'Step in' },
  n: { command: 'dap_step_over', label: 'Step over' },
  o: { command: 'dap_step_out', label: 'Step out' },
  q: { command: 'dap_stop', label: 'Stop debugging' },
  v: { command: 'dap_variables', label: 'Variables view' },
  r: { command: 'dap_restart', label: 'Restart session' },
  g: { command: 'debug_view', label: 'Open Run & Debug view' },
};

export const GIT_HUNK_MAP: Record<string, { command: string; label: string }> = {
  s: { command: 'git_stage_hunk', label: 'Stage hunk' },
  r: { command: 'git_revert_hunk', label: 'Revert/reset hunk' },
  p: { command: 'git_diff_hunk', label: 'Inline diff preview' },
  n: { command: 'goto_next_change', label: 'Next git change' },
  N: { command: 'goto_prev_change', label: 'Previous git change' },
  g: { command: 'changed_file_picker', label: 'Changed files (SCM)' },
};

export function getHintsForMinorMode(minor: MinorMode): KeyHint[] {
  const fromMap = (m: Record<string, { command: string; label: string }>): KeyHint[] =>
    Object.entries(m)
      .filter(([k]) => !k.startsWith('C-') && k.length <= 2)
      .map(([key, v]) => ({ key: key === ' ' ? 'Space' : key, label: v.label, command: v.command }));

  switch (minor) {
    case 'goto':
      return fromMap(GOTO_MAP);
    case 'match':
      return fromMap(MATCH_MAP);
    case 'space':
      return fromMap(SPACE_MAP);
    case 'view':
    case 'view_sticky':
      return fromMap(VIEW_MAP);
    case 'window':
      return fromMap(WINDOW_MAP);
    case 'window_move':
      return fromMap(WINDOW_MOVE_MAP);
    case 'unimpaired_next':
      return fromMap(UNIMPAIRED_NEXT_MAP);
    case 'unimpaired_prev':
      return fromMap(UNIMPAIRED_PREV_MAP);
    case 'debug':
      return fromMap(DEBUG_MAP);
    case 'git_hunk':
      return fromMap(GIT_HUNK_MAP);
    case 'textobject_inner':
    case 'textobject_around':
      return [
        { key: 'w', label: 'word' },
        { key: 'W', label: 'WORD' },
        { key: 'p', label: 'paragraph' },
        { key: 'm', label: 'closest pair' },
        { key: 'f', label: 'function (AST)' },
        { key: 't', label: 'type/class (AST)' },
        { key: 'a', label: 'argument (AST)' },
        { key: 'c', label: 'comment (AST)' },
        { key: '( [ { < " \' `', label: 'pair/quote' },
      ];
    case 'register':
      return [
        { key: '"', label: 'default' },
        { key: '+', label: 'clipboard' },
        { key: '/', label: 'search' },
        { key: '_', label: 'black hole' },
        { key: '%', label: 'filename' },
        { key: '#', label: 'sel index' },
        { key: '.', label: 'sel text' },
        { key: 'a-z', label: 'named' },
      ];
    default:
      return [];
  }
}
