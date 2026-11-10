// Secret redaction for every log sink (console and log_entries). "No secret is logged" - Section 14.
const PATTERNS = [
  /sk-ant-[A-Za-z0-9_-]{8,}/g,
  /sk-[A-Za-z0-9_-]{16,}/g,
  /Bearer\s+[A-Za-z0-9._~+/=-]{12,}/gi,
];
const SECRET_KEY_RE = /(api[_-]?key|password|secret|token|authorization|cookie)/i;

export function createRedactor(getSecrets = () => []) {
  const redactString = (s) => {
    let out = String(s);
    for (const secret of getSecrets()) if (secret && out.includes(secret)) out = out.split(secret).join('[REDACTED]');
    for (const p of PATTERNS) out = out.replace(p, '[REDACTED]');
    return out;
  };
  const redactDeep = (v, key = '') => {
    if (typeof v === 'string') return SECRET_KEY_RE.test(key) ? '[REDACTED]' : redactString(v);
    if (Array.isArray(v)) return v.map((x) => redactDeep(x, key));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redactDeep(x, k)]));
    return v;
  };
  return { redactString, redactDeep };
}
