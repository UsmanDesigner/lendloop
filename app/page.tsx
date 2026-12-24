"use client";

import { SignInButton, UserButton } from "@clerk/nextjs";
import { Authenticated, Unauthenticated, useQuery } from "convex/react";
import Link from "next/link";
import { api } from "@/convex/_generated/api";
import { CATEGORY_LABELS } from "@/lib/labels";

export default function HomePage() {
  // Public query: returns only name + category of tools that are free now.
  const tools = useQuery(api.tools.listPublic);

  return (
    <main className="wrap">
      <header className="topbar">
        <Link href="/" className="brand">
          Lend<span>Loop</span>
        </Link>
        <Authenticated>
          <div className="row" style={{ flex: "0 0 auto", alignItems: "center" }}>
            <Link href="/dashboard" className="btn small">Open dashboard</Link>
            <UserButton />
          </div>
        </Authenticated>
      </header>

      <section className="hero">
        <h1>Borrow what you need. Lend what you don&apos;t.</h1>
        <p>
          The drill you use twice a year can help a neighbor this weekend. List your tools,
          ask to borrow theirs, and get a reminder when something is due back.
        </p>
        <Unauthenticated>
          <SignInButton mode="modal" forceRedirectUrl="/dashboard">
            <button className="btn">Sign in to lend or borrow</button>
          </SignInButton>
        </Unauthenticated>
        <Authenticated>
          <Link href="/dashboard" className="btn">Go to your dashboard</Link>
        </Authenticated>
      </section>

      <section aria-labelledby="available">
        <h2 id="available">Available right now</h2>
        {tools === undefined ? (
          <p className="meta">Loading tools…</p>
        ) : tools.length === 0 ? (
          <p className="empty">No tools listed yet. Sign in and be the first to lend one.</p>
        ) : (
          <div className="pegboard">
            {tools.map((tool, i) => (
              <div className="tag" key={`${tool.name}-${i}`}>
                <strong>{tool.name}</strong>
                <small>{CATEGORY_LABELS[tool.category]}</small>
              </div>
            ))}
          </div>
        )}
      </section>
      <footer className="meta" style={{ padding: "40px 0" }}>
        LendLoop is a demo project. Owner details are only shown to signed-in neighbors.
      </footer>
    </main>
  );
}
