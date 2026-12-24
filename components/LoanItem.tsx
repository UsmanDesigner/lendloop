"use client";

import type { ReactNode } from "react";
import { STATUS_LABELS, timeAgo } from "@/lib/labels";

export type LoanView = {
  _id: string;
  toolName: string;
  toolRemoved: boolean;
  borrowerName: string;
  lenderName: string;
  lenderTrusted: boolean;
  startDate: string;
  endDate: string;
  status: string;
  overdue: boolean;
  activity: { kind: string; status: string; at: number }[];
};

function describeActivity(a: LoanView["activity"][number]): string {
  const what = a.kind === "reminder" ? "Reminder" : "Notification";
  const state = a.status === "sent" ? "sent" : a.status === "failed" ? "failed" : "queued";
  return `${what} ${state} ${timeAgo(a.at)}`;
}

export function LoanItem({ loan, who, children }: { loan: LoanView; who: ReactNode; children?: ReactNode }) {
  const latest = loan.activity[0];
  return (
    <div className="item">
      <div>
        <h3>
          {loan.toolName}{" "}
          {loan.overdue ? (
            <span className="pill overdue">Overdue</span>
          ) : (
            <span className={`pill ${loan.status}`}>{STATUS_LABELS[loan.status]}</span>
          )}
        </h3>
        <div className="meta">
          {loan.startDate} to {loan.endDate} · {who}
        </div>
      </div>
      <div className="actions">{children}</div>
      {latest && (
        <div className="activity" title={loan.activity.map(describeActivity).join("\n")}>
          {describeActivity(latest)}
        </div>
      )}
    </div>
  );
}
