// n8n Code node: "Build message" (Run Once for Each Item).
const d = $json;
const range = `${d.startDate} to ${d.endDate}`;
const texts = {
  requested: `Someone asked to borrow your ${d.toolName} for ${range}. Open LendLoop to approve or decline.`,
  approved: `Good news: your request for the ${d.toolName} (${range}) was approved.`,
  declined: `Your request for the ${d.toolName} (${range}) was declined.`,
  returned: `The ${d.toolName} was marked as returned. Thanks for borrowing responsibly!`,
  cancelled: `A request for your ${d.toolName} (${range}) was cancelled by the borrower.`,
};
return {
  json: {
    eventId: d.eventId,
    duplicate: d.duplicate,
    to: d.to,
    subject: `LendLoop: ${d.toolName} ${d.event}`,
    text: `Hi ${d.firstName},\n\n${texts[d.event] || `Update on the ${d.toolName}.`}\n\nLendLoop`,
  },
};
