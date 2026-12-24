// n8n Code node: "Send notification (mock)" (Run Once for Each Item).
// Logs the message instead of sending it. To send real email, replace this
// node with a "Send Email" node (SMTP credential) using to/subject/text.
if ($json.duplicate) {
  return { json: { eventId: $json.eventId, delivered: false, skipped: 'duplicate event' } };
}
console.log(`[LendLoop mock notification] to=${$json.to} subject="${$json.subject}"\n${$json.text}`);
return { json: { eventId: $json.eventId, delivered: true, channel: 'mock-log' } };
