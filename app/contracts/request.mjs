// Core Contract v1.1, Section 21.2 / Appendix A - canonical hiring request (KB-REQ-v1).
// Field names are frozen. The runtime validator is driven by the KB-REQ-v1 artifact; a test asserts the
// artifact and this constant never drift.
import { deepFreeze } from './util.mjs';
import { WORK_MODE } from './enums.mjs';

export const REQUEST_FIELDS = deepFreeze([
  { name: 'title', type: 'string', required: true },
  { name: 'level', type: 'string', required: true },
  { name: 'department', type: 'string', required: true },
  { name: 'location', type: 'object', required: true, shape: { city: 'string', state: 'string' } },
  { name: 'work_mode', type: 'enum', required: true, values: [...WORK_MODE] },
  { name: 'required_skills', type: 'string[]', required: true, min_items: 1 },
  { name: 'preferred_skills', type: 'string[]', required: true, min_items: 0 },
  { name: 'budget_min', type: 'number', required: true },
  { name: 'budget_max', type: 'number', required: true, gte: 'budget_min' },
  { name: 'requested_start_date', type: 'date', required: true },
  { name: 'headcount', type: 'integer', required: true, min: 1 },
  { name: 'reason_for_hire', type: 'string', required: true },
]);

export const REQUEST_FIELD_NAMES = deepFreeze(REQUEST_FIELDS.map((f) => f.name));
