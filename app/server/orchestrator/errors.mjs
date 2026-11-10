// Orchestrator error types. Every API error returns a machine code plus a user-safe message (Section 8.4).
export class OrchestratorError extends Error {
  constructor(code, message, status = 400, details = undefined) {
    super(message);
    this.name = 'OrchestratorError';
    this.code = code;
    this.httpStatus = status;
    this.details = details;
  }
}

/** Thrown by a step handler (via ctx.kill) or by platform guards to stop the run under K1-K4. */
export class KillError extends Error {
  constructor(kill_id, reason, evidence = null) {
    super(reason);
    this.name = 'KillError';
    this.kill_id = kill_id;
    this.evidence = evidence;
  }
}

/** Agent output failed schema validation. Retried (up to 2) with validation context. */
export class SchemaError extends Error {
  constructor(errors) {
    super(`Output failed schema validation: ${errors.join('; ')}`);
    this.name = 'SchemaError';
    this.errors = errors;
  }
}
