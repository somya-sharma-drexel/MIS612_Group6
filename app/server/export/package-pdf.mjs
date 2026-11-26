// Renders a stored Step 10 package to a PDF using the same block model the browser page renders, so the PDF and the
// screen always show the same stored values.
import { createPdf } from './pdf.mjs';
import { cellText } from '../steps/step10/assemble.mjs';
import { formatDateTime } from '../steps/step10/format.mjs';

const human = (s) => String(s ?? '').replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase());

export function packageToPdf(output, { integrity } = {}) {
  const { final_plan: plan, one_page_summary: summary, run_summary: rs } = output;
  const figs = plan.figures;
  const t = (cell) => cellText(cell, figs);
  const pdf = createPdf({ title: plan.title, footer: `${rs.run_id} - Advisory only: does not publish jobs or contact candidates` });

  pdf.heading(plan.title, 1);
  pdf.paragraph(`${plan.approval.status}: final sign-off by ${human(plan.approval.role)} (${plan.approval.by}), ${formatDateTime(plan.approval.at)}.`, { bold: true });
  pdf.paragraph(`Run ${rs.run_id}${rs.test_case_id ? ` (test case ${rs.test_case_id})` : ''}, submitted by ${rs.submitted_by}.${integrity ? (integrity.verified ? ' Figures verified against stored data.' : ' WARNING: figures no longer match stored data.') : ''}`, { size: 9 });
  pdf.spacer(4);
  for (const c of plan.cards) pdf.kv(c.label, c.cells.map(t).join(c.sep ?? ' '));
  pdf.spacer(6);
  pdf.heading('One-page summary', 2);
  pdf.paragraph(summary.text);
  if (plan.draft_notices.length) pdf.notice(`Draft policy files in use (team approval pending): ${plan.draft_notices.map((n) => n.id).join(', ')}.`);
  pdf.paragraph(plan.advisory, { size: 8.5 });

  for (const section of plan.sections) {
    pdf.heading(`${section.number}. ${section.title}`, 2);
    for (const b of section.blocks) {
      if (b.type === 'paragraph') pdf.paragraph(b.text);
      else if (b.type === 'subheading') pdf.heading(b.text, 3);
      else if (b.type === 'list') for (const it of b.items) pdf.bullet(t(it));
      else if (b.type === 'facts') for (const r of b.rows) pdf.kv(r.label, t(r.value));
      else if (b.type === 'notice') pdf.notice(b.text);
      else if (b.type === 'table') {
        const weights = b.columns.length === 6 && b.columns[1] === '1' ? [1.2, 1, 1, 1, 1, 1] : b.columns.length === 4 && b.columns[3] === 'Question' ? [1, 1, 0.8, 3] : b.columns.map((c) => (/Question|Why|Reason|Interviewers/.test(c) ? 2.4 : 1));
        pdf.table(b.columns, b.rows.map((row) => row.map(t)), weights);
      }
    }
  }

  pdf.heading('Run summary', 2);
  pdf.kv('Tokens through Step 9', `${rs.usage_through_step_9.token_total.toLocaleString('en-US')} (cap ${rs.usage_through_step_9.token_cap.toLocaleString('en-US')})`);
  pdf.kv('Cost (USD)', `$${rs.usage_through_step_9.cost_usd.toFixed(4)}`);
  pdf.kv('Audit log entries', String(rs.log_entries));
  pdf.kv('Sources / calculations', `${rs.sources_registered} sources; calculations ${rs.calculations.join(', ')}`);
  pdf.kv('Human governance', `${rs.human_governance.decisions} decision(s); ${rs.human_governance.governed_changes} governed change(s); ${rs.human_governance.text_edits} text edit(s)`);
  pdf.table(['Step', 'Name', 'Attempts', 'Tokens in', 'Tokens out'], rs.per_step.map((s) => [String(s.step), s.name, String(s.attempts), String(s.input_tokens), String(s.output_tokens)]), [0.6, 2.6, 1, 1.2, 1.2]);

  pdf.heading('Appendix: sources, calculations and versions', 2);
  if (plan.appendix.sources.length) pdf.table(['ID', 'Source', 'Date', 'Evidence'], plan.appendix.sources.map((s) => [s.source_id, s.url, s.page_date ?? '', s.figure_or_quote]), [0.5, 2.6, 1, 2]);
  else pdf.paragraph('No web sources were registered on this run.');
  pdf.table(['Calc', 'Formula', 'Inputs', 'Result'], plan.appendix.calculations.map((c) => [c.calc_id, c.formula, c.inputs_refs.join(', '), typeof c.result === 'object' ? `projected start ${c.result.projected_start}` : String(c.result)]), [0.5, 3, 1.8, 1.2]);
  pdf.paragraph(`Knowledge-base versions: ${plan.appendix.kb_versions.join(', ')}. App ${rs.versions.app}, Core Contract ${rs.versions.contract}.`, { size: 8.5 });
  return pdf.build();
}
