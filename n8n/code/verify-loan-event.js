// n8n Code node: "Verify signature" (Run Once for All Items).
// Checks the HMAC that Convex put on the request, rejects replays and
// duplicates, and passes on only the fields the message needs.
const crypto = require('crypto');

const secret = $env.LENDLOOP_WEBHOOK_SECRET;
const item = $input.first().json;
const headers = item.headers || {};
const timestamp = headers['x-lendloop-timestamp'];
const signature = headers['x-lendloop-signature'];
const payloadString = item.body && item.body.payload;

const fail = (reason) => [{ json: { valid: false, reason } }];

if (!secret) return fail('LENDLOOP_WEBHOOK_SECRET is not set in n8n');
if (!timestamp || !signature || typeof payloadString !== 'string') return fail('missing signature or payload');
if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return fail('timestamp outside the 5 minute window');

const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(`${timestamp}.${payloadString}`).digest('hex');
const a = Buffer.from(expected);
const b = Buffer.from(String(signature));
if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return fail('signature mismatch');

let p;
try {
  p = JSON.parse(payloadString);
} catch (e) {
  return fail('payload is not valid JSON');
}
if (!p.eventId || !p.event || !p.recipient || !p.recipient.email) return fail('payload is missing fields');

// Convex retries when it doesn't get a 2xx back. If the first call did go
// through, the same eventId arrives again: answer OK but don't notify twice.
const store = $getWorkflowStaticData('global');
store.seen = store.seen || {};
const duplicate = Boolean(store.seen[p.eventId]);
if (!duplicate) {
  store.seen[p.eventId] = Date.now();
  // Keep the list small: forget ids older than 7 days.
  const cutoff = Date.now() - 7 * 24 * 3600 * 1000;
  for (const [id, at] of Object.entries(store.seen)) if (at < cutoff) delete store.seen[id];
}

return [{
  json: {
    valid: true,
    duplicate,
    eventId: p.eventId,
    event: p.event,
    toolName: p.toolName,
    startDate: p.startDate,
    endDate: p.endDate,
    to: p.recipient.email,
    firstName: p.recipient.firstName,
  },
}];
