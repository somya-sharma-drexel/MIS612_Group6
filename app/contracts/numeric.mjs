// Core Contract v1.1, Sections 8.2, 12.1, 21.5 - numeric value contract and trace algorithm.
// { "value": <number>, "ref": "S3 | KB-COST-v1 | C7 | REQ.budget_max" }
import { isPlainObject } from './util.mjs';
import { isReqRef, isKbId, isSourceId, isCalcId } from './ids.mjs';

export const isNumericObject = (v) =>
  isPlainObject(v) && typeof v.value === 'number' && Number.isFinite(v.value) && typeof v.ref === 'string';

export function refKind(ref) {
  if (isReqRef(ref)) return 'REQ';
  if (isKbId(ref)) return 'KB';
  if (isSourceId(ref)) return 'S';
  if (isCalcId(ref)) return 'C';
  return null;
}

/**
 * K1 trace check. registry = { req:Set<fieldName>, kb:Set<id>, sources:Set<S#>, calcs:Set<C#>,
 *                              calcInputs?: Map<C#, string[]> }
 * Returns the list of failures [{path, value, ref, reason}]; empty list = trace passes.
 */
export function traceCheck(tree, registry, path = '$', seen = new Set()) {
  const fails = [];
  const walk = (node, p) => {
    if (Array.isArray(node)) return node.forEach((n, i) => walk(n, `${p}[${i}]`));
    if (!isPlainObject(node)) return;
    if ('value' in node && 'ref' in node && typeof node.value === 'number') {
      const kind = refKind(node.ref);
      const ok =
        (kind === 'REQ' && registry.req?.has(node.ref.slice(4))) ||
        (kind === 'KB' && registry.kb?.has(node.ref)) ||
        (kind === 'S' && registry.sources?.has(node.ref)) ||
        (kind === 'C' && registry.calcs?.has(node.ref));
      if (!ok) fails.push({ path: p, value: node.value, ref: node.ref, reason: kind ? 'REF_NOT_IN_REGISTER' : 'REF_MALFORMED' });
      else if (kind === 'C' && registry.calcInputs?.has(node.ref)) {
        const stack = new Set(seen);
        const chase = (cid) => {
          if (stack.has(cid)) return;
          stack.add(cid);
          for (const r of registry.calcInputs.get(cid) ?? []) {
            const k = refKind(r);
            const good =
              (k === 'REQ' && registry.req?.has(r.slice(4))) || (k === 'KB' && registry.kb?.has(r)) ||
              (k === 'S' && registry.sources?.has(r)) || (k === 'C' && registry.calcs?.has(r));
            if (!good) fails.push({ path: p, value: node.value, ref: r, reason: 'CALC_INPUT_UNRESOLVED' });
            else if (k === 'C') chase(r);
          }
        };
        chase(node.ref);
      }
      return;
    }
    for (const [k, v] of Object.entries(node)) walk(v, `${p}.${k}`);
  };
  walk(tree, path);
  return fails;
}
