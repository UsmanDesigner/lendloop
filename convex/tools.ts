import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { requireToolOwnerOrAdmin, requireUser } from "./lib/auth";
import { todayUtc } from "./lib/dates";
import { categoryValidator, conditionValidator } from "./schema";

const MAX_NAME = 80;
const MAX_DESCRIPTION = 500;

function cleanText(value: string, max: number, field: string): string {
  const trimmed = value.trim();
  if (!trimmed) throw new ConvexError({ code: "INVALID", message: `${field} is required.` });
  if (trimmed.length > max) {
    throw new ConvexError({ code: "INVALID", message: `${field} must be ${max} characters or fewer.` });
  }
  return trimmed;
}

/** "on_loan" when an approved loan covers today, otherwise "available". */
async function availability(ctx: QueryCtx, tool: Doc<"tools">): Promise<"available" | "on_loan"> {
  const today = todayUtc();
  const loans = await ctx.db
    .query("loans")
    .withIndex("by_tool", (q) => q.eq("toolId", tool._id))
    .collect();
  const busy = loans.some(
    (l) => l.status === "approved" && l.startDate <= today && today <= l.endDate,
  );
  return busy ? "on_loan" : "available";
}

/**
 * Public, unauthenticated list. Data minimization: only name and category
 * of tools that are free right now. No owner, description or IDs of users.
 */
export const listPublic = query({
  args: {},
  handler: async (ctx) => {
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_removed", (q) => q.eq("removed", false))
      .order("desc")
      .take(100);
    const result: { name: string; category: Doc<"tools">["category"] }[] = [];
    for (const tool of tools) {
      if ((await availability(ctx, tool)) === "available") {
        result.push({ name: tool.name, category: tool.category });
      }
    }
    return result;
  },
});

/** Signed-in browse view with availability and optional category filter. */
export const list = query({
  args: { category: v.optional(categoryValidator) },
  handler: async (ctx, { category }) => {
    const me = await requireUser(ctx);
    const tools = category
      ? await ctx.db
          .query("tools")
          .withIndex("by_removed_category", (q) => q.eq("removed", false).eq("category", category))
          .order("desc")
          .collect()
      : await ctx.db
          .query("tools")
          .withIndex("by_removed", (q) => q.eq("removed", false))
          .order("desc")
          .collect();

    return await Promise.all(
      tools.map(async (tool) => {
        const owner = await ctx.db.get(tool.ownerId);
        return {
          _id: tool._id,
          name: tool.name,
          category: tool.category,
          condition: tool.condition,
          description: tool.description,
          status: await availability(ctx, tool),
          isMine: tool.ownerId === me._id,
          // Signed-in neighbors see a first name and the trust badge only.
          ownerFirstName: owner?.name.split(" ")[0] ?? "Neighbor",
          ownerTrusted: owner?.trustedLender ?? false,
        };
      }),
    );
  },
});

export const myListings = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_owner", (q) => q.eq("ownerId", me._id))
      .order("desc")
      .collect();
    const visible = tools.filter((t) => !t.removed);
    return await Promise.all(
      visible.map(async (t) => ({
        _id: t._id,
        name: t.name,
        category: t.category,
        condition: t.condition,
        description: t.description,
        status: await availability(ctx, t),
      })),
    );
  },
});

export const create = mutation({
  args: {
    name: v.string(),
    category: categoryValidator,
    condition: conditionValidator,
    description: v.string(),
  },
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    return await ctx.db.insert("tools", {
      ownerId: me._id,
      name: cleanText(args.name, MAX_NAME, "Name"),
      category: args.category,
      condition: args.condition,
      description: args.description.trim().slice(0, MAX_DESCRIPTION),
      removed: false,
    });
  },
});

export const update = mutation({
  args: {
    toolId: v.id("tools"),
    name: v.string(),
    category: categoryValidator,
    condition: conditionValidator,
    description: v.string(),
  },
  handler: async (ctx, { toolId, ...args }) => {
    const { user, tool } = await requireToolOwnerOrAdmin(ctx, toolId);
    // Admins may remove any listing, but only owners edit their content.
    if (tool.ownerId !== user._id) {
      throw new ConvexError({ code: "FORBIDDEN", message: "You can only edit your own listings." });
    }
    await ctx.db.patch(toolId, {
      name: cleanText(args.name, MAX_NAME, "Name"),
      category: args.category,
      condition: args.condition,
      description: args.description.trim().slice(0, MAX_DESCRIPTION),
    });
  },
});

/** Owner deletes their own listing; admin can remove any listing. */
export const remove = mutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    await requireToolOwnerOrAdmin(ctx, toolId);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_tool", (q) => q.eq("toolId", toolId))
      .collect();
    // Open requests on a removed tool can no longer happen.
    for (const loan of loans) {
      if (loan.status === "requested") await ctx.db.patch(loan._id, { status: "cancelled" });
    }
    await ctx.db.patch(toolId, { removed: true });
  },
});
