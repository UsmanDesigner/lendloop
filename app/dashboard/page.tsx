"use client";

import { UserButton } from "@clerk/nextjs";
import { useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import { Admin, Browse, Incoming, MyListings, MyRequests } from "@/components/Sections";
import { useStoreUser } from "@/components/useStoreUser";

type Tab = "browse" | "listings" | "requests" | "incoming" | "admin";

export default function Dashboard() {
  const { isLoading, isAuthenticated } = useStoreUser();
  const me = useQuery(api.users.me, isAuthenticated && !isLoading ? {} : "skip");
  const incoming = useQuery(api.loans.incoming, isAuthenticated && !isLoading ? {} : "skip");
  const [tab, setTab] = useState<Tab>("browse");

  if (isLoading || me === undefined) {
    return <main className="wrap"><p className="meta" style={{ padding: 40 }}>Loading your dashboard…</p></main>;
  }
  if (!isAuthenticated || me === null) {
    return (
      <main className="wrap">
        <p style={{ padding: 40 }}>
          You need to sign in. <Link href="/">Back to LendLoop</Link>
        </p>
      </main>
    );
  }

  const pending = incoming?.filter((l) => l.status === "requested").length ?? 0;
  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: "browse", label: "Browse tools" },
    { id: "listings", label: "My listings" },
    { id: "requests", label: "My requests" },
    { id: "incoming", label: "Incoming requests", count: pending },
  ];
  if (me.role === "admin") tabs.push({ id: "admin", label: "Admin" });

  return (
    <main className="wrap">
      <header className="topbar">
        <Link href="/" className="brand">
          Lend<span>Loop</span>
        </Link>
        <div className="row" style={{ flex: "0 0 auto", alignItems: "center" }}>
          <span className="meta">
            {me.name}
            {me.trustedLender && <> · <span className="pill trusted">Trusted Lender</span></>}
            {me.role === "admin" && " · admin"}
          </span>
          <UserButton />
        </div>
      </header>

      <nav className="tabs" role="tablist" aria-label="Dashboard sections">
        {tabs.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}>
            {t.label}
            {t.count ? <span className="count">{t.count}</span> : null}
          </button>
        ))}
      </nav>

      {tab === "browse" && <Browse />}
      {tab === "listings" && <MyListings />}
      {tab === "requests" && <MyRequests />}
      {tab === "incoming" && <Incoming />}
      {tab === "admin" && me.role === "admin" && <Admin />}
    </main>
  );
}
