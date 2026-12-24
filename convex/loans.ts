import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { requireAdmin, requireUser } from "./lib/auth";
import { isIsoDate, rangesOverlap, todayUtc } from "./lib/dates";
import { enqueueLoanNotification } from "./automation";

const MAX_LOAN_DAYS = 30;

async function describeLoan(ctx: QueryCtx, loan: Doc<"loans">) {
  const [tool, borrower, lender] = await Promise.all([
    ctx.db.get(loan.toolId),
    ctx.db.get(loan.borrowerId),
    ctx.db.get(loan.lenderId),
  ]);
  const events = await ctx.db
    .query("automationEvents")
    .withIndex("by_loan", (q) => q.eq("loanId", loan._id))
    .order("desc")
    .take(5);
  return {
    _id: loan._id,
    toolName: tool?.name ?? "Removed tool",
    toolRemoved: tool?.removed ?? true,
    borrowerName: borrower?.name ?? "Unknown",
    lenderName: lender?.name ?? "Unknown",
    lenderTrusted: lender?.trustedLender ?? false,
    startDate: loan.startDate,
    endDate: loan.endDate,
    status: loan.status,
    overdue: loan.status === "approved" && loan.endDate < todayUtc(),
    activity: events.map((e) => ({
      kind: e.kind,
      status: e.status,
      at: e.updatedAt,
    })),
  };
}

export const request = mutation({
  args: { toolId: v.id("tools"), startDate: v.string(), endDate: v.string() },
  handler: async (ctx, { toolId, startDate, endDate }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool || tool.removed) throw new ConvexError({ code: "NOT_FOUND", message: "Tool not found." });
    if (tool.ownerId === me._id) {
      throw new ConvexError({ code: "INVALID", message: "You can't borrow your own tool." });
    }
    if (!isIsoDate(startDate) || !isIsoDate(endDate)) {
      throw new ConvexError({ code: "INVALID", message: "Use valid dates." });
    }
    if (startDate < todayUtc()) {
      throw new ConvexError({ code: "INVALID", message: "Start date can't be in the past." });
    }
    if (endDate < startDate) {
      throw new ConvexError({ code: "INVALID", message: "End date must be on or after the start date." });
    }
    const days = (Date.parse(endDate) - Date.parse(startDate)) / 86_400_000 + 1;
    if (days > MAX_LOAN_DAYS) {
      throw new ConvexError({ code: "INVALID", message: `Loans can be at most ${MAX_LOAN_DAYS} days.` });
    }

    const existing = await ctx.db
      .query("loans")
      .withIndex("by_tool", (q) => q.eq("toolId", toolId))
      .collect();
    if (existing.some((l) => l.status === "approved" && rangesOverlap(startDate, endDate, l.startDate, l.endDate))) {
      throw new ConvexError({ code: "CONFLICT", message: "The tool is already lent out for those dates." });
    }
    if (existing.some((l) => l.status === "requested" && l.borrowerId === me._id)) {
      throw new ConvexError({ code: "CONFLICT", message: "You already have an open request for this tool." });
    }

    const loanId = await ctx.db.insert("loans", {
      toolId,
      borrowerId: me._id,
      lenderId: tool.ownerId,
      startDate,
      endDate,
      status: "requested",
    });
    await enqueueLoanNotification(ctx, loanId, "requested");
    return loanId;
  },
});

/** Only the lender (tool owner) can approve or decline a pending request. */
export const respond = mutation({
  args: { loanId: v.id("loans"), decision: v.union(v.literal("approved"), v.literal("declined")) },
  handler: async (ctx, { loanId, decision }) => {
    const me = await requireUser(ctx);
    const loan = await ctx.db.get(loanId);
    if (!loan) throw new ConvexError({ code: "NOT_FOUND", message: "Request not found." });
    if (loan.lenderId !== me._id) {
      throw new ConvexError({ code: "FORBIDDEN", message: "Only the lender can answer this request." });
    }
    if (loan.status !== "requested") {
      throw new ConvexError({ code: "INVALID", message: "This request was already answered." });
    }
    if (decision === "approved") {
      const others = await ctx.db
        .query("loans")
        .withIndex("by_tool", (q) => q.eq("toolId", loan.toolId))
        .collect();
      const clash = others.some(
        (l) => l._id !== loan._id && l.status === "approved" && rangesOverlap(loan.startDate, loan.endDate, l.startDate, l.endDate),
      );
      if (clash) {
        throw new ConvexError({ code: "CONFLICT", message: "Another approved loan overlaps these dates." });
      }
    }
    await ctx.db.patch(loanId, { status: decision });
    await enqueueLoanNotification(ctx, loanId, decision);
  },
});

/** Borrower can withdraw a request that hasn't been answered yet. */
export const cancel = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await ctx.db.get(loanId);
    if (!loan) throw new ConvexError({ code: "NOT_FOUND", message: "Request not found." });
    if (loan.borrowerId !== me._id) {
      throw new ConvexError({ code: "FORBIDDEN", message: "You can only cancel your own requests." });
    }
    if (loan.status !== "requested") {
      throw new ConvexError({ code: "INVALID", message: "Only pending requests can be cancelled." });
    }
    await ctx.db.patch(loanId, { status: "cancelled" });
    await enqueueLoanNotification(ctx, loanId, "cancelled");
  },
});

/** The lender confirms the tool came back. */
export const markReturned = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await ctx.db.get(loanId);
    if (!loan) throw new ConvexError({ code: "NOT_FOUND", message: "Loan not found." });
    if (loan.lenderId !== me._id) {
      throw new ConvexError({ code: "FORBIDDEN", message: "Only the lender can mark a loan as returned." });
    }
    if (loan.status !== "approved") {
      throw new ConvexError({ code: "INVALID", message: "Only active loans can be marked as returned." });
    }
    await ctx.db.patch(loanId, { status: "returned", returnedAt: Date.now() });
    await enqueueLoanNotification(ctx, loanId, "returned");
  },
});

export const myRequests = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", me._id))
      .order("desc")
      .collect();
    return await Promise.all(loans.map((l) => describeLoan(ctx, l)));
  },
});

export const incoming = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_lender", (q) => q.eq("lenderId", me._id))
      .order("desc")
      .collect();
    return await Promise.all(loans.map((l) => describeLoan(ctx, l)));
  },
});

/** Admin overview of every loan. */
export const all = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const loans = await ctx.db.query("loans").order("desc").take(200);
    return await Promise.all(loans.map((l) => describeLoan(ctx, l)));
  },
});
