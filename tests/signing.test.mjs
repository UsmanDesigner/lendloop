// Checks that Convex (Web Crypto) and the n8n Code nodes (Node crypto)
// agree on signatures, and that replays, tampering and duplicates are
// rejected. Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { sign, verify } from "../convex/lib/signing.ts";
import { rangesOverlap, isIsoDate, daysBetween } from "../convex/lib/dates.ts";

const SECRET = "test-secret-not-real";
const require = createRequire(import.meta.url);

/** Runs an n8n Code node source with the globals n8n provides. */
function runCodeNode(file, { items = [], json, env = {}, staticData = {} }) {
  const src = readFileSync(new URL(`../n8n/code/${file}.js`, import.meta.url), "utf8");
  const fn = new Function("require", "$env", "$input", "$json", "$getWorkflowStaticData", "console", src);
  const quietConsole = { log() {}, error() {} };
  return fn(
    require,
    env,
    { first: () => items[0], all: () => items },
    json,
    () => staticData,
    quietConsole,
  );
}

test("Convex signature matches Node crypto HMAC", async () => {
  const ts = "1700000000";
  const body = '{"a":1}';
  const expected = "sha256=" + createHmac("sha256", SECRET).update(`${ts}.${body}`).digest("hex");
  assert.equal(await sign(SECRET, ts, body), expected);
});

test("verify accepts a fresh valid signature", async () => {
  const now = 1_700_000_000;
  const sig = await sign(SECRET, String(now), "body");
  assert.deepEqual(await verify(SECRET, String(now), sig, "body", now + 10), { ok: true });
});

test("verify rejects tampering, replays and missing headers", async () => {
  const now = 1_700_000_000;
  const sig = await sign(SECRET, String(now), "body");
  assert.equal((await verify(SECRET, String(now), sig, "body!", now)).ok, false);
  assert.equal((await verify(SECRET, String(now), sig, "body", now + 301)).ok, false);
  assert.equal((await verify("other-secret", String(now), sig, "body", now)).ok, false);
  assert.equal((await verify(SECRET, null, sig, "body", now)).ok, false);
});

async function signedLoanEvent(overrides = {}) {
  const payload = {
    eventId: "notify:loan123:requested",
    event: "requested",
    loanId: "loan123",
    status: "requested",
    toolName: "Cordless drill",
    startDate: "2026-12-26",
    endDate: "2026-12-28",
    recipient: { firstName: "Sam", email: "sam@example.com" },
    ...overrides,
  };
  const payloadString = JSON.stringify(payload);
  const ts = String(Math.floor(Date.now() / 1000));
  return {
    headers: { "x-lendloop-timestamp": ts, "x-lendloop-signature": await sign(SECRET, ts, payloadString) },
    body: { payload: payloadString },
  };
}

test("n8n verify node accepts what Convex signed and drops the dupe", async () => {
  const item = { json: await signedLoanEvent() };
  const staticData = {};
  const env = { LENDLOOP_WEBHOOK_SECRET: SECRET };

  const first = runCodeNode("verify-loan-event", { items: [item], env, staticData })[0].json;
  assert.equal(first.valid, true);
  assert.equal(first.duplicate, false);
  assert.equal(first.to, "sam@example.com");
  assert.equal("loanId" in first, false, "only fields the message needs");

  const again = runCodeNode("verify-loan-event", { items: [item], env, staticData })[0].json;
  assert.equal(again.valid, true);
  assert.equal(again.duplicate, true);
});

test("n8n verify node rejects a tampered payload and a wrong secret", async () => {
  const signed = await signedLoanEvent();
  const tampered = { json: { ...signed, body: { payload: signed.body.payload.replace("Sam", "Eve") } } };
  const env = { LENDLOOP_WEBHOOK_SECRET: SECRET };
  assert.equal(runCodeNode("verify-loan-event", { items: [tampered], env })[0].json.valid, false);
  const wrongSecret = { LENDLOOP_WEBHOOK_SECRET: "nope" };
  assert.equal(runCodeNode("verify-loan-event", { items: [{ json: signed }], env: wrongSecret })[0].json.valid, false);
});

test("n8n write-back signature verifies in Convex", async () => {
  const env = { LENDLOOP_WEBHOOK_SECRET: SECRET, CONVEX_SITE_URL: "https://x.convex.site/" };
  const out = runCodeNode("sign-writeback", {
    json: { loanId: "loan123", reminderDate: "2026-12-24", status: "sent", detail: "mock-log" },
    env,
  }).json;
  assert.equal(out.url, "https://x.convex.site/n8n/reminder-status");
  assert.deepEqual(await verify(SECRET, out.timestamp, out.signature, out.rawBody), { ok: true });
});

test("n8n overdue request signs the path", async () => {
  const env = { LENDLOOP_WEBHOOK_SECRET: SECRET, CONVEX_SITE_URL: "https://x.convex.site" };
  const out = runCodeNode("sign-overdue-request", { env })[0].json;
  assert.deepEqual(await verify(SECRET, out.timestamp, out.signature, "/n8n/overdue-loans"), { ok: true });
});

test("date helpers", () => {
  assert.equal(rangesOverlap("2026-01-01", "2026-01-05", "2026-01-05", "2026-01-09"), true);
  assert.equal(rangesOverlap("2026-01-01", "2026-01-04", "2026-01-05", "2026-01-09"), false);
  assert.equal(isIsoDate("2026-02-30"), false);
  assert.equal(isIsoDate("2026-02-28"), true);
  assert.equal(daysBetween("2026-12-20", "2026-12-24"), 4);
});
