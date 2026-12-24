// n8n Code node: "Sign request" (Run Once for All Items).
// For GET requests the signed string is `${timestamp}.${path}`.
const crypto = require('crypto');
const secret = $env.LENDLOOP_WEBHOOK_SECRET;
const base = ($env.CONVEX_SITE_URL || '').replace(/\/$/, '');
if (!secret || !base) throw new Error('Set LENDLOOP_WEBHOOK_SECRET and CONVEX_SITE_URL for n8n');

const path = '/n8n/overdue-loans';
const timestamp = String(Math.floor(Date.now() / 1000));
const signature = 'sha256=' + crypto.createHmac('sha256', secret).update(`${timestamp}.${path}`).digest('hex');
return [{ json: { url: base + path, timestamp, signature } }];
