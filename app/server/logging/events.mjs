// Plain-language event log: ONE short sentence per thing that happened ("Signed in: viewer (viewer).", "Step 2 ... started ...").
// Written to the console AND appended to a file so a person (or a teammate watching) can follow a run live.
//
// HARD RULES for every caller: a message may contain usernames, roles, run ids, step numbers and names, attempt numbers, status
// words, error CODES, counts, token numbers, model ids and provider names. It must NEVER contain passwords, session tokens, provider
// keys (whole or partial), request free text (titles, reasons, skills, prefill text), model output, or raw vendor error bodies.
// Every line also passes through the redactor as a last line of defense. Writing to the file can never break the app.
import fs from 'node:fs';
import path from 'node:path';
import { createRedactor } from './redact.mjs';

export function createEventLog({ file = null, sink = console, silent = false, getSecrets = () => [], clock = () => new Date() } = {}) {
  const { redactString } = createRedactor(getSecrets);
  let warned = false;
  const stamp = () => clock().toISOString().replace(/\.\d{3}Z$/, 'Z');
  return {
    file,
    say(message) {
      if (silent) return;
      const line = `[${stamp()}] ${redactString(String(message).replace(/[\r\n]+/g, ' ')).slice(0, 400)}`;
      try { sink?.log?.(line); } catch { /* a broken sink must never break the app */ }
      if (!file) return;
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.appendFileSync(file, `${line}\n`);
      } catch {
        if (!warned) { warned = true; try { sink?.warn?.(`[events] could not write ${path.basename(file)}; continuing without the event file.`); } catch { /* ignore */ } }
      }
    },
  };
}

export const noEvents = Object.freeze({ file: null, say() {} });
