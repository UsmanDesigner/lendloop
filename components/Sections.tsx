"use client";

import { useMutation, useQuery } from "convex/react";
import { useState, type FormEvent } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { CATEGORY_LABELS, CONDITION_LABELS, errorMessage } from "@/lib/labels";
import { LoanItem } from "./LoanItem";
import { ToolForm, type ToolInput } from "./ToolForm";

type Category = ToolInput["category"];

function useAction<A extends unknown[]>(fn: (...args: A) => Promise<unknown>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(...args: A) {
    setBusy(true);
    setError(null);
    try {
      await fn(...args);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return { run, busy, error };
}

const today = () => new Date().toISOString().slice(0, 10);

/* ---------- Browse ---------- */

function BorrowForm({ toolId, onDone }: { toolId: Id<"tools">; onDone: () => void }) {
  const requestLoan = useMutation(api.loans.request);
  const [startDate, setStart] = useState(today());
  const [endDate, setEnd] = useState(today());
  const action = useAction(async () => {
    await requestLoan({ toolId, startDate, endDate });
    onDone();
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    void action.run();
  }

  return (
    <form onSubmit={submit} style={{ gridColumn: "1 / -1" }}>
      <div className="row" style={{ alignItems: "end" }}>
        <label>
          From
          <input type="date" min={today()} value={startDate} onChange={(e) => setStart(e.target.value)} required />
        </label>
        <label>
          To
          <input type="date" min={startDate} value={endDate} onChange={(e) => setEnd(e.target.value)} required />
        </label>
        <div style={{ flex: "0 0 auto", marginBottom: 12 }}>
          <button className="btn" disabled={action.busy}>Send request</button>{" "}
          <button type="button" className="btn secondary" onClick={onDone}>Cancel</button>
        </div>
      </div>
      {action.error && <p className="error">{action.error}</p>}
    </form>
  );
}

export function Browse() {
  const [category, setCategory] = useState<Category | "">("");
  const tools = useQuery(api.tools.list, category ? { category } : {});
  const [borrowing, setBorrowing] = useState<Id<"tools"> | null>(null);

  return (
    <section className="panel">
      <h2>All tools</h2>
      <label className="filter">
        Category
        <select value={category} onChange={(e) => setCategory(e.target.value as Category | "")}>
          <option value="">All categories</option>
          {Object.entries(CATEGORY_LABELS).map(([v, l]) => (
            <option key={v} value={v}>{l}</option>
          ))}
        </select>
      </label>
      {tools === undefined ? (
        <p className="meta">Loading…</p>
      ) : tools.length === 0 ? (
        <p className="empty">No tools in this category yet.</p>
      ) : (
        <div className="list">
          {tools.map((t) => (
            <div className="item" key={t._id}>
              <div>
                <h3>
                  {t.name} <span className={`pill ${t.status}`}>{t.status === "available" ? "Available" : "On loan"}</span>
                </h3>
                <div className="meta">
                  {CATEGORY_LABELS[t.category]} · {CONDITION_LABELS[t.condition]} · lent by{" "}
                  {t.isMine ? "you" : t.ownerFirstName}{" "}
                  {t.ownerTrusted && <span className="pill trusted">Trusted Lender</span>}
                </div>
                {t.description && <p className="meta" style={{ margin: "6px 0 0" }}>{t.description}</p>}
              </div>
              <div className="actions">
                {!t.isMine && borrowing !== t._id && (
                  <button className="btn small" onClick={() => setBorrowing(t._id)}>Request to borrow</button>
                )}
              </div>
              {borrowing === t._id && <BorrowForm toolId={t._id} onDone={() => setBorrowing(null)} />}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/* ---------- My listings ---------- */

export function MyListings() {
  const tools = useQuery(api.tools.myListings);
  const create = useMutation(api.tools.create);
  const update = useMutation(api.tools.update);
  const remove = useMutation(api.tools.remove);
  const [editing, setEditing] = useState<Id<"tools"> | null>(null);
  const removeAction = useAction(async (toolId: Id<"tools">) => {
    if (window.confirm("Delete this listing? Pending requests for it will be cancelled.")) {
      await remove({ toolId });
    }
  });

  return (
    <>
      <section className="panel">
        <h2>List a tool</h2>
        <ToolForm submitLabel="Add listing" onSubmit={async (input) => void (await create(input))} />
      </section>
      <section className="panel">
        <h2>My listings</h2>
        {removeAction.error && <p className="error">{removeAction.error}</p>}
        {tools === undefined ? (
          <p className="meta">Loading…</p>
        ) : tools.length === 0 ? (
          <p className="empty">You haven&apos;t listed anything yet.</p>
        ) : (
          <div className="list">
            {tools.map((t) =>
              editing === t._id ? (
                <div className="item" key={t._id} style={{ display: "block" }}>
                  <ToolForm
                    initial={{ name: t.name, category: t.category, condition: t.condition, description: t.description }}
                    submitLabel="Save changes"
                    onCancel={() => setEditing(null)}
                    onSubmit={async (input) => {
                      await update({ toolId: t._id, ...input });
                      setEditing(null);
                    }}
                  />
                </div>
              ) : (
                <div className="item" key={t._id}>
                  <div>
                    <h3>
                      {t.name} <span className={`pill ${t.status}`}>{t.status === "available" ? "Available" : "On loan"}</span>
                    </h3>
                    <div className="meta">
                      {CATEGORY_LABELS[t.category]} · {CONDITION_LABELS[t.condition]}
                    </div>
                  </div>
                  <div className="actions">
                    <button className="btn small secondary" onClick={() => setEditing(t._id)}>Edit</button>
                    <button className="btn small danger" disabled={removeAction.busy} onClick={() => removeAction.run(t._id)}>
                      Delete
                    </button>
                  </div>
                </div>
              ),
            )}
          </div>
        )}
      </section>
    </>
  );
}

/* ---------- My requests (as borrower) ---------- */

export function MyRequests() {
  const loans = useQuery(api.loans.myRequests);
  const cancel = useMutation(api.loans.cancel);
  const action = useAction(async (loanId: Id<"loans">) => cancel({ loanId }));

  return (
    <section className="panel">
      <h2>My requests</h2>
      {action.error && <p className="error">{action.error}</p>}
      {loans === undefined ? (
        <p className="meta">Loading…</p>
      ) : loans.length === 0 ? (
        <p className="empty">You haven&apos;t asked to borrow anything yet.</p>
      ) : (
        <div className="list">
          {loans.map((loan) => (
            <LoanItem
              key={loan._id}
              loan={loan}
              who={
                <>
                  from {loan.lenderName} {loan.lenderTrusted && <span className="pill trusted">Trusted Lender</span>}
                </>
              }
            >
              {loan.status === "requested" && (
                <button className="btn small secondary" disabled={action.busy} onClick={() => action.run(loan._id as Id<"loans">)}>
                  Cancel request
                </button>
              )}
            </LoanItem>
          ))}
        </div>
      )}
    </section>
  );
}

/* ---------- Incoming requests (as lender) ---------- */

export function Incoming() {
  const loans = useQuery(api.loans.incoming);
  const respond = useMutation(api.loans.respond);
  const markReturned = useMutation(api.loans.markReturned);
  const action = useAction(async (kind: "approved" | "declined" | "returned", loanId: Id<"loans">) => {
    if (kind === "returned") await markReturned({ loanId });
    else await respond({ loanId, decision: kind });
  });

  return (
    <section className="panel">
      <h2>Incoming requests</h2>
      {action.error && <p className="error">{action.error}</p>}
      {loans === undefined ? (
        <p className="meta">Loading…</p>
      ) : loans.length === 0 ? (
        <p className="empty">No one has asked to borrow your tools yet.</p>
      ) : (
        <div className="list">
          {loans.map((loan) => {
            const id = loan._id as Id<"loans">;
            return (
              <LoanItem key={loan._id} loan={loan} who={<>requested by {loan.borrowerName}</>}>
                {loan.status === "requested" && (
                  <>
                    <button className="btn small" disabled={action.busy} onClick={() => action.run("approved", id)}>Approve</button>
                    <button className="btn small secondary" disabled={action.busy} onClick={() => action.run("declined", id)}>Decline</button>
                  </>
                )}
                {loan.status === "approved" && (
                  <button className="btn small" disabled={action.busy} onClick={() => action.run("returned", id)}>Mark as returned</button>
                )}
              </LoanItem>
            );
          })}
        </div>
      )}
    </section>
  );
}

/* ---------- Admin ---------- */

export function Admin() {
  const users = useQuery(api.admin.listUsers);
  const loans = useQuery(api.loans.all);
  const tools = useQuery(api.tools.list, {});
  const setTrusted = useMutation(api.admin.setTrustedLender);
  const remove = useMutation(api.tools.remove);
  const action = useAction(async (fn: () => Promise<unknown>) => fn());

  return (
    <>
      {action.error && <p className="error">{action.error}</p>}
      <section className="panel">
        <h2>Neighbors</h2>
        <div className="list">
          {users?.map((u) => (
            <div className="item" key={u._id}>
              <div>
                <h3>
                  {u.name} {u.trustedLender && <span className="pill trusted">Trusted Lender</span>}
                </h3>
                <div className="meta">{u.email} · {u.role}</div>
              </div>
              <div className="actions">
                <button
                  className="btn small secondary"
                  disabled={action.busy}
                  onClick={() => action.run(() => setTrusted({ userId: u._id, trusted: !u.trustedLender }))}
                >
                  {u.trustedLender ? "Remove Trusted badge" : "Mark as Trusted Lender"}
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>
      <section className="panel">
        <h2>All listings</h2>
        <div className="list">
          {tools?.map((t) => (
            <div className="item" key={t._id}>
              <div>
                <h3>{t.name}</h3>
                <div className="meta">{CATEGORY_LABELS[t.category]} · {t.ownerFirstName}</div>
              </div>
              <div className="actions">
                <button
                  className="btn small danger"
                  disabled={action.busy}
                  onClick={() => {
                    if (window.confirm(`Remove "${t.name}" from LendLoop?`)) void action.run(() => remove({ toolId: t._id }));
                  }}
                >
                  Remove listing
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>
      <section className="panel">
        <h2>All loans</h2>
        {loans?.length === 0 && <p className="empty">No loans yet.</p>}
        <div className="list">
          {loans?.map((loan) => (
            <LoanItem key={loan._id} loan={loan} who={<>{loan.borrowerName} borrows from {loan.lenderName}</>} />
          ))}
        </div>
      </section>
    </>
  );
}
