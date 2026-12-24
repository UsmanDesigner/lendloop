// n8n Code node: "Sign write-back" (Run Once for Each Item).
// Signs the exact body string that the HTTP node sends to Convex.
const crypto = require('crypto');
const secret = $env.LENDLOOP_WEBHOOK_SECRET;
const base = ($env.CONVEX_SITE_URL || '').replace(/\/$/, '');
if (!secret || !base) throw new Error('Set LENDLOOP_WEBHOOK_SECRET and CONVEX_SITE_URL for n8n');

const rawBody = JSON.stringify({
  loanId: $json.loanId,
  reminderDate: $json.reminderDate,
  status: $json.status,
  detail: $json.detail,
});
const timestamp = String(Math.floor(Date.now() / 1000));
const signature = 'sha256=' + crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
return { json: { url: base + '/n8n/reminder-status', rawBody, timestamp, signature } };
