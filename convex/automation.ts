import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
} from "./_generated/server";
import { daysBetween, isIsoDate, todayUtc } from "./lib/dates";
import { sign, SIGNATURE_HEADER, TIMESTAMP_HEADER } from "./lib/signing";

const MAX_ATTEMPTS = 5;
// Backoff between delivery attempts: 10s, 30s, 2m, 10m.
const BACKOFF_MS = [10_000, 30_000, 120_000, 600_000];

type LoanEvent = "requested" | "approved" | "declined" | "returned" | "cancelled";

/**
 * Called inside loan mutations. Writes a pending event (once per loan and
 * status, so a retried mutation can't queue a duplicate) and schedules the
 * webhook call. Scheduling inside the mutation means the call only happens
 * if the mutation commits.
 */
export async function enqueueLoanNotification(ctx: MutationCtx, loanId: Id<"loans">, event: LoanEvent) {
  const idempotencyKey = `notify:${loanId}:${event}`;
  const existing = await ctx.db
    .query("automationEvents")
    .withIndex("by_key", (q) => q.eq("idempotencyKey", idempotencyKey))
    .unique();
  if (existing) return;
  const eventId = await ctx.db.insert("automationEvents", {
    loanId,
    kind: "notification",
    idempotencyKey,
    status: "pending",
    attempts: 0,
    updatedAt: Date.now(),
  });
  await ctx.scheduler.runAfter(0, internal.automation.deliverNotification, { eventId, event });
}

/**
 * Data minimization: the webhook gets only what the message needs, i.e.
 * the recipient's first name and email, the tool name, dates and status.
 * No user IDs, roles, descriptions or the other party's email.
 */
export const notificationPayload = internalQuery({
  args: { eventId: v.id("automationEvents"), event: v.string() },
  handler: async (ctx, { eventId, event }) => {
    const ev = await ctx.db.get(eventId);
    if (!ev) return null;
    const loan = await ctx.db.get(ev.loanId);
    if (!loan) return null;
    const tool = await ctx.db.get(loan.toolId);
    // The lender hears about new or cancelled requests; the borrower hears
    // about every answer and the return.
    const toLender = event === "requested" || event === "cancelled";
    const recipient = await ctx.db.get(toLender ? loan.lenderId : loan.borrowerId);
    if (!recipient || !recipient.email) return null;
    return {
      eventId: ev.idempotencyKey,
      event,
      loanId: loan._id,
      status: loan.status,
      toolName: tool?.name ?? "a tool",
      startDate: loan.startDate,
      endDate: loan.endDate,
      recipient: { firstName: recipient.name.split(" ")[0], email: recipient.email },
    };
  },
});

export const deliverNotification = internalAction({
  args: { eventId: v.id("automationEvents"), event: v.string() },
  handler: async (ctx, { eventId, event }) => {
    const url = process.env.N8N_LOAN_WEBHOOK_URL;
    const secret = process.env.LENDLOOP_WEBHOOK_SECRET;
    if (!url || !secret) {
      await ctx.runMutation(internal.automation.recordAttempt, {
        eventId,
        ok: false,
        detail: "N8N_LOAN_WEBHOOK_URL or LENDLOOP_WEBHOOK_SECRET is not set",
        final: true,
      });
      return;
    }

    const payload = await ctx.runQuery(internal.automation.notificationPayload, { eventId, event });
    if (!payload) {
      await ctx.runMutation(internal.automation.recordAttempt, {
        eventId,
        ok: false,
        detail: "loan or recipient missing",
        final: true,
      });
      return;
    }

    // The payload travels as a string inside the JSON body, so n8n can
    // verify the signature over the exact bytes Convex signed.
    const payloadString = JSON.stringify(payload);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = await sign(secret, timestamp, payloadString);

    let ok = false;
    let detail = "";
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [SIGNATURE_HEADER]: signature,
          [TIMESTAMP_HEADER]: timestamp,
          "idempotency-key": payload.eventId,
        },
        body: JSON.stringify({ payload: payloadString }),
      });
      ok = res.ok;
      detail = ok ? `delivered (${res.status})` : `n8n responded ${res.status}`;
    } catch (err) {
      detail = `network error: ${err instanceof Error ? err.message : String(err)}`;
    }

    const attempts = await ctx.runMutation(internal.automation.recordAttempt, {
      eventId,
      ok,
      detail,
      final: false,
    });
    if (!ok && attempts < MAX_ATTEMPTS) {
      const delay = BACKOFF_MS[Math.min(attempts - 1, BACKOFF_MS.length - 1)];
      await ctx.scheduler.runAfter(delay, internal.automation.deliverNotification, { eventId, event });
    }
  },
});

/** Returns the attempt count after this attempt. */
export const recordAttempt = internalMutation({
  args: { eventId: v.id("automationEvents"), ok: v.boolean(), detail: v.string(), final: v.boolean() },
  handler: async (ctx, { eventId, ok, detail, final }) => {
    const ev = await ctx.db.get(eventId);
    if (!ev) return MAX_ATTEMPTS;
    const attempts = ev.attempts + 1;
    const giveUp = final || attempts >= MAX_ATTEMPTS;
    await ctx.db.patch(eventId, {
      attempts,
      status: ok ? "sent" : giveUp ? "failed" : "pending",
      detail,
      updatedAt: Date.now(),
    });
    if (!ok && giveUp) console.error(`Notification ${ev.idempotencyKey} failed for good: ${detail}`);
    return attempts;
  },
});

/**
 * Overdue loans for the daily n8n reminder workflow. Skips loans that
 * already got a reminder today, so a re-run of the workflow is harmless.
 */
export const overdueLoans = internalQuery({
  args: {},
  handler: async (ctx) => {
    const today = todayUtc();
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_status_end", (q) => q.eq("status", "approved").lt("endDate", today))
      .collect();
    const result = [];
    for (const loan of loans) {
      const key = `reminder:${loan._id}:${today}`;
      const sentToday = await ctx.db
        .query("automationEvents")
        .withIndex("by_key", (q) => q.eq("idempotencyKey", key))
        .unique();
      if (sentToday?.status === "sent") continue;
      const [tool, borrower] = await Promise.all([ctx.db.get(loan.toolId), ctx.db.get(loan.borrowerId)]);
      if (!borrower?.email) continue;
      result.push({
        loanId: loan._id,
        reminderDate: today,
        toolName: tool?.name ?? "a tool",
        endDate: loan.endDate,
        daysOverdue: daysBetween(loan.endDate, today),
        borrower: { firstName: borrower.name.split(" ")[0], email: borrower.email },
      });
    }
    return result;
  },
});

/**
 * Write-back from n8n. Keyed by loan and date, so retries update the same
 * record instead of creating duplicates.
 */
export const recordReminder = internalMutation({
  args: {
    loanId: v.string(),
    reminderDate: v.string(),
    status: v.union(v.literal("sent"), v.literal("failed")),
    detail: v.optional(v.string()),
  },
  handler: async (ctx, { loanId, reminderDate, status, detail }) => {
    const id = ctx.db.normalizeId("loans", loanId);
    if (!id) return { ok: false as const, error: "unknown loan" };
    if (!isIsoDate(reminderDate)) return { ok: false as const, error: "bad reminderDate" };
    const loan = await ctx.db.get(id);
    if (!loan) return { ok: false as const, error: "unknown loan" };

    const idempotencyKey = `reminder:${id}:${reminderDate}`;
    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_key", (q) => q.eq("idempotencyKey", idempotencyKey))
      .unique();
    const now = Date.now();
    if (existing) {
      // "sent" is final; a late "failed" retry must not overwrite it.
      if (existing.status !== "sent") {
        await ctx.db.patch(existing._id, {
          status,
          attempts: existing.attempts + 1,
          detail: detail?.slice(0, 200),
          updatedAt: now,
        });
      }
      return { ok: true as const, duplicate: true, idempotencyKey };
    }
    await ctx.db.insert("automationEvents", {
      loanId: id,
      kind: "reminder",
      idempotencyKey,
      status,
      attempts: 1,
      detail: detail?.slice(0, 200),
      updatedAt: now,
    });
    return { ok: true as const, duplicate: false, idempotencyKey };
  },
});
