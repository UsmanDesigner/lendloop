import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, verify } from "./lib/signing";

// Endpoints called by n8n. Every request must carry an HMAC signature made
// with LENDLOOP_WEBHOOK_SECRET (see lib/signing.ts). For GET requests the
// signed body is the request path, so a captured signature can't be reused
// on another endpoint.

const http = httpRouter();

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function checkSignature(request: Request, signedBody: string) {
  const secret = process.env.LENDLOOP_WEBHOOK_SECRET;
  if (!secret) return { ok: false as const, reason: "server not configured" };
  return await verify(
    secret,
    request.headers.get(TIMESTAMP_HEADER),
    request.headers.get(SIGNATURE_HEADER),
    signedBody,
  );
}

http.route({
  path: "/n8n/overdue-loans",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const check = await checkSignature(request, new URL(request.url).pathname);
    if (!check.ok) return json(401, { error: "unauthorized" });
    const loans = await ctx.runQuery(internal.automation.overdueLoans, {});
    return json(200, { loans });
  }),
});

http.route({
  path: "/n8n/reminder-status",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const raw = await request.text();
    const check = await checkSignature(request, raw);
    if (!check.ok) return json(401, { error: "unauthorized" });

    let body: { loanId?: unknown; reminderDate?: unknown; status?: unknown; detail?: unknown };
    try {
      body = JSON.parse(raw);
    } catch {
      return json(400, { error: "invalid JSON" });
    }
    if (
      typeof body.loanId !== "string" ||
      typeof body.reminderDate !== "string" ||
      (body.status !== "sent" && body.status !== "failed")
    ) {
      return json(400, { error: "loanId, reminderDate and status (sent|failed) are required" });
    }
    const result = await ctx.runMutation(internal.automation.recordReminder, {
      loanId: body.loanId,
      reminderDate: body.reminderDate,
      status: body.status,
      detail: typeof body.detail === "string" ? body.detail : undefined,
    });
    return json(result.ok ? 200 : 404, result);
  }),
});

export default http;
