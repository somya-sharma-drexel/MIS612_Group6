// Core Contract v1.1, Sections 8.1 and 21.1 - canonical identifier forms.
export const RUN_ID_RE = /^R-\d{4,}$/;
export const REQ_REF_RE = /^REQ\.[a-z_]+(\.[a-z_]+)?$/;
export const KB_ID_RE = /^KB-[A-Z]+(-\d{2})?-v\d+$/; // KB-COMP-v1, KB-AGT-01-v1
export const SOURCE_ID_RE = /^S\d+$/;
export const CALC_ID_RE = /^C[1-8]$/;
export const ESCALATION_ID_RE = /^E[1-8]$/;
export const KILL_ID_RE = /^K[1-4]$/;

export const isRunId = (v) => typeof v === 'string' && RUN_ID_RE.test(v);
export const isReqRef = (v) => typeof v === 'string' && REQ_REF_RE.test(v);
export const isKbId = (v) => typeof v === 'string' && KB_ID_RE.test(v);
export const isSourceId = (v) => typeof v === 'string' && SOURCE_ID_RE.test(v);
export const isCalcId = (v) => typeof v === 'string' && CALC_ID_RE.test(v);
export const isEscalationId = (v) => typeof v === 'string' && ESCALATION_ID_RE.test(v);
export const isKillId = (v) => typeof v === 'string' && KILL_ID_RE.test(v);

/** Display convention R-#### (persisted run_id is unique). */
export const formatRunId = (n) => `R-${String(n).padStart(4, '0')}`;
export const parseRunSeq = (id) => (isRunId(id) ? Number(id.slice(2)) : NaN);

/** Timestamps: UTC ISO-8601 (Section 8.4 recommendation adopted). */
export const utcNow = (d = new Date()) => d.toISOString();
