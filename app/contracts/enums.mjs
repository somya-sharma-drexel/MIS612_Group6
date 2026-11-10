// Core Contract v1.1, Section 21.1 - frozen enums. Values are case-stable.
import { deepFreeze } from './util.mjs';

export const CONTRACT_VERSION = '1.1';

export const RUN_STATUS = deepFreeze(['created', 'running', 'returned', 'awaiting_human', 'completed', 'killed', 'failed']);
export const STEP_STATUS = deepFreeze(['waiting', 'running', 'passed', 'returned', 'revise', 'sent_back', 'escalated', 'awaiting_human', 'failed', 'killed', 'completed']);
export const STEP4_VERDICT = deepFreeze(['approve', 'revise']);
export const STEP8_VERDICT = deepFreeze(['approve', 'send_back']);
export const HUMAN_DECISION = deepFreeze(['approve', 'change', 'reject']);
export const WORK_MODE = deepFreeze(['onsite', 'hybrid', 'remote']);

// Step is an integer 1-10; attempt >= 1; revision >= 1.
export const STEP_MIN = 1;
export const STEP_MAX = 10;
