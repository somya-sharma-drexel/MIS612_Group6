// Plain-English prefill: the parser must find what is clearly written and must NEVER guess what is not.
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractFromText, parseDateText, parseLocation } from '../server/steps/step1/extract.mjs';
import { REQUEST_FIELD_NAMES } from '../contracts/index.mjs';

const run = (t) => extractFromText(t, REQUEST_FIELD_NAMES);

test('the reported example is fully understood: location without a comma, dash-separated skills, a spelled-out start date, level kept out of the title', () => {
  const r = run('We want to hire a Mid level MArketing Manager in Charlotte NC. Salary range: 75k to 100k$. Experience 7+years. Hybrid 3 days in office. Start Date: February 1 2027. Skills - Adobe, AEM, MS Office, Campaign Management');
  assert.deepEqual(r.prefill, {
    title: 'MArketing Manager', level: 'Mid level', work_mode: 'hybrid', location: { city: 'Charlotte', state: 'NC' },
    budget_min: 75000, budget_max: 100000, requested_start_date: '2027-02-01', required_skills: ['Adobe', 'AEM', 'MS Office', 'Campaign Management'],
  });
  assert.deepEqual(r.unfilled.sort(), ['department', 'headcount', 'preferred_skills', 'reason_for_hire'], 'what was not written stays blank for the user');
});

test('dates: several written forms are understood; a date without a year or an impossible date is never guessed', () => {
  for (const [s, want] of [['2027-02-01', '2027-02-01'], ['February 1 2027', '2027-02-01'], ['Feb 1, 2027', '2027-02-01'], ['Feb. 1st, 2027', '2027-02-01'], ['1 February 2027', '2027-02-01'],
    ['the 15th of March 2027', '2027-03-15'], ['2/1/2027', '2027-02-01'], ['Sept 9 2027', '2027-09-09']]) assert.equal(parseDateText(s), want, s);
  for (const s of ['February 1', 'Feb 30 2027', '13/40/2027', 'soon', 'May', 'Mar 2027']) assert.equal(parseDateText(s), null, s);
  assert.equal(run('We need an analyst. Starting February 15 2027, remote.').prefill.requested_start_date, '2027-02-15');
  assert.ok(!('requested_start_date' in run('We need an analyst starting in February.').prefill));
});

test('location: with or without a comma, abbreviation or full state name; only real states count', () => {
  assert.deepEqual(parseLocation('hire a designer in Charlotte NC.'), { city: 'Charlotte', state: 'NC' });
  assert.deepEqual(parseLocation('hire a designer in Charlotte, NC'), { city: 'Charlotte', state: 'NC' });
  assert.deepEqual(parseLocation('role based in Salt Lake City, Utah, hybrid'), { city: 'Salt Lake City', state: 'UT' });
  assert.deepEqual(parseLocation('office in Raleigh, North Carolina'), { city: 'Raleigh', state: 'NC' });
  assert.deepEqual(parseLocation('in Denver CO for the team'), { city: 'Denver', state: 'CO' });
  for (const s of ['in Marketing for the team', 'in Charlotte', 'in the Data IT group', 'hire in Paris, France']) assert.equal(parseLocation(s), null, s);
});

test('skills: dash, colon, "include", "are", semicolons, ampersands and "and"; duplicates removed; trailing period dropped', () => {
  const sk = (t) => run(t).prefill.required_skills;
  assert.deepEqual(sk('Skills - SQL, Tableau'), ['SQL', 'Tableau']);
  assert.deepEqual(sk('Skills: SQL; Python & Excel and Tableau.'), ['SQL', 'Python', 'Excel', 'Tableau']);
  assert.deepEqual(sk('Required skills include SQL, SQL, Python'), ['SQL', 'Python']);
  assert.deepEqual(sk('Skills are AEM, Adobe'), ['AEM', 'Adobe']);
  assert.deepEqual(sk('Skills including Excel'), ['Excel']);
  assert.deepEqual(sk('Skills in SQL and Python'), ['SQL', 'Python']);
  assert.equal(sk('No skills listed here.'), undefined);
  assert.equal(sk('Skills -'), undefined);
});

test('title keeps the role words but not the seniority prefix; unclear descriptions stay blank', () => {
  assert.equal(run('We need to hire a Senior Data Analyst in Austin TX.').prefill.title, 'Data Analyst');
  assert.equal(run('Looking for an entry-level Marketing Specialist.').prefill.title, 'Marketing Specialist');
  assert.deepEqual(run('Please help me with hiring.').prefill, {});
});

test('candidate-person text is still screened out before any extraction', () => {
  const r = run('Evaluate Jordan Rivera, our internal candidate, for the role in Charlotte NC');
  assert.equal(r.screened_out, true); assert.deepEqual(r.prefill, {});
});
