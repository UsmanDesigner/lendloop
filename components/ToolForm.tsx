"use client";

import { useState, type FormEvent } from "react";
import type { Doc } from "@/convex/_generated/dataModel";
import { CATEGORY_LABELS, CONDITION_LABELS, errorMessage } from "@/lib/labels";

export type ToolInput = {
  name: string;
  category: Doc<"tools">["category"];
  condition: Doc<"tools">["condition"];
  description: string;
};

const EMPTY: ToolInput = { name: "", category: "power_tools", condition: "good", description: "" };

export function ToolForm({
  initial = EMPTY,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial?: ToolInput;
  submitLabel: string;
  onSubmit: (input: ToolInput) => Promise<void>;
  onCancel?: () => void;
}) {
  const [values, setValues] = useState<ToolInput>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handle(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSubmit(values);
      if (!onCancel) setValues(EMPTY);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={handle}>
      <div className="row">
        <label>
          Name
          <input
            required
            maxLength={80}
            value={values.name}
            onChange={(e) => setValues({ ...values, name: e.target.value })}
            placeholder="Cordless drill"
          />
        </label>
        <label>
          Category
          <select
            value={values.category}
            onChange={(e) => setValues({ ...values, category: e.target.value as ToolInput["category"] })}
          >
            {Object.entries(CATEGORY_LABELS).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </label>
        <label>
          Condition
          <select
            value={values.condition}
            onChange={(e) => setValues({ ...values, condition: e.target.value as ToolInput["condition"] })}
          >
            {Object.entries(CONDITION_LABELS).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </label>
      </div>
      <label>
        Short description
        <textarea
          maxLength={500}
          value={values.description}
          onChange={(e) => setValues({ ...values, description: e.target.value })}
          placeholder="18V, two batteries, bits included."
        />
      </label>
      <div className="row" style={{ flex: "0 0 auto" }}>
        <button className="btn" disabled={busy} style={{ flex: "0 0 auto" }}>
          {busy ? "Saving…" : submitLabel}
        </button>
        {onCancel && (
          <button type="button" className="btn secondary" onClick={onCancel} style={{ flex: "0 0 auto" }}>
            Cancel
          </button>
        )}
      </div>
      {error && <p className="error">{error}</p>}
    </form>
  );
}
