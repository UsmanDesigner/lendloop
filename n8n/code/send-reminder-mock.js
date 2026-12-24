// n8n Code node: "Send reminder (mock)" (Run Once for Each Item).
// Swap for a Send Email / Slack node to deliver for real.
const l = $json;
const text = `Hi ${l.borrower.firstName}, the ${l.toolName} was due back on ${l.endDate} ` +
  `(${l.daysOverdue} day${l.daysOverdue === 1 ? '' : 's'} ago). Please return it or message the lender.`;
let status = 'sent';
let detail = 'mock-log';
try {
  console.log(`[LendLoop mock reminder] to=${l.borrower.email}\n${text}`);
} catch (e) {
  status = 'failed';
  detail = String(e && e.message).slice(0, 200);
}
return { json: { loanId: l.loanId, reminderDate: l.reminderDate, status, detail } };
