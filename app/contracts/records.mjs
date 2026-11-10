// Core Contract v1.1, Section 21.9 / 8.3 - logical persistence entities (frozen key fields).
// Physical tables may add implementation columns, but must contain at least these columns, unrenamed.
import { deepFreeze } from './util.mjs';

export const ENTITY_COLUMNS = deepFreeze({
  runs: ['run_id', 'created_at', 'created_by', 'request_json', 'test_case_id', 'status', 'current_step', 'prompt_versions_json', 'token_total', 'cost_usd', 'kill_reason'],
  step_results: ['run_id', 'step', 'attempt', 'revision', 'status', 'output_json', 'input_tokens', 'output_tokens', 'model_id', 'started_at', 'finished_at'],
  log_entries: ['run_id', 'step', 'agent', 'instruction_version', 'timestamp', 'asked_by', 'retrieved_json', 'answer_summary', 'flags_raised', 'flags_cleared', 'next_action'],
  sources: ['run_id', 'source_id', 'url', 'domain', 'page_date', 'retrieved_at', 'figure_or_quote', 'passed_tests_json', 'used_by_step'],
  calculations: ['run_id', 'calc_id', 'formula', 'inputs_refs', 'result'],
  flags: ['run_id', 'flag_id', 'code', 'raised_by_step', 'status', 'cleared_by', 'reason'],
  decisions: ['run_id', 'escalation_id', 'decision', 'new_value', 'decided_by', 'role', 'reason', 'timestamp'],
  human_edits: ['run_id', 'section', 'words_before', 'words_after', 'edited_by', 'timestamp'],
});

/** Canonical source record (21.5): passed_tests keys. */
export const SOURCE_PASSED_TESTS_KEYS = deepFreeze(['domain', 'date', 'location_level', 'logged']);
