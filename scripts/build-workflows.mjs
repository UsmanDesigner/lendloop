// Builds the n8n workflow JSON files from the Code node sources in
// n8n/code, so the JavaScript stays readable and testable.
//   node scripts/build-workflows.mjs
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const code = (name) => readFileSync(join(root, "n8n/code", `${name}.js`), "utf8");
const out = join(root, "n8n/workflows");
mkdirSync(out, { recursive: true });

// Fixed IDs so the error workflow link survives `n8n import:workflow`.
const ERROR_WORKFLOW_ID = "LendLoopErrorWf1";

let n = 0;
const uid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;

const codeNode = (name, file, position, mode = "runOnceForAllItems") => ({
  id: uid(),
  name,
  type: "n8n-nodes-base.code",
  typeVersion: 2,
  position,
  parameters: { mode, jsCode: code(file) },
});

const retry = { retryOnFail: true, maxTries: 3, waitBetweenTries: 5000 };

const signedHeaders = {
  parameters: [
    { name: "x-lendloop-timestamp", value: "={{ $json.timestamp }}" },
    { name: "x-lendloop-signature", value: "={{ $json.signature }}" },
  ],
};

const settings = { executionOrder: "v1", errorWorkflow: ERROR_WORKFLOW_ID, saveManualExecutions: true };

const link = (to) => [{ node: to, type: "main", index: 0 }];

// 1. Loan notification: Convex -> webhook -> verify -> notify -> respond.
const loanWorkflow = {
  id: "LendLoopLoanWf01",
  name: "LendLoop - Loan request notification",
  active: false,
  settings,
  nodes: [
    {
      id: uid(),
      name: "Loan event webhook",
      type: "n8n-nodes-base.webhook",
      typeVersion: 2,
      position: [0, 0],
      webhookId: "6f2c3d4e-lendloop-loan-events",
      parameters: { httpMethod: "POST", path: "lendloop-loan-events", responseMode: "responseNode", options: {} },
    },
    codeNode("Verify signature", "verify-loan-event", [220, 0]),
    {
      id: uid(),
      name: "Signature valid?",
      type: "n8n-nodes-base.if",
      typeVersion: 2,
      position: [440, 0],
      parameters: {
        conditions: {
          options: { caseSensitive: true, leftValue: "", typeValidation: "strict" },
          conditions: [
            {
              id: uid(),
              leftValue: "={{ $json.valid }}",
              rightValue: true,
              operator: { type: "boolean", operation: "true", singleValue: true },
            },
          ],
          combinator: "and",
        },
        options: {},
      },
    },
    codeNode("Build message", "build-loan-message", [660, -100], "runOnceForEachItem"),
    codeNode("Send notification (mock)", "send-notification-mock", [880, -100], "runOnceForEachItem"),
    {
      id: uid(),
      name: "Respond 200",
      type: "n8n-nodes-base.respondToWebhook",
      typeVersion: 1.1,
      position: [1100, -100],
      parameters: {
        respondWith: "json",
        responseBody: "={{ JSON.stringify({ ok: true, eventId: $json.eventId, delivered: $json.delivered }) }}",
        options: { responseCode: 200 },
      },
    },
    {
      id: uid(),
      name: "Respond 401",
      type: "n8n-nodes-base.respondToWebhook",
      typeVersion: 1.1,
      position: [660, 120],
      parameters: {
        respondWith: "json",
        responseBody: '={{ JSON.stringify({ ok: false, error: "unauthorized" }) }}',
        options: { responseCode: 401 },
      },
    },
  ],
  connections: {
    "Loan event webhook": { main: [link("Verify signature")] },
    "Verify signature": { main: [link("Signature valid?")] },
    "Signature valid?": { main: [link("Build message"), link("Respond 401")] },
    "Build message": { main: [link("Send notification (mock)")] },
    "Send notification (mock)": { main: [link("Respond 200")] },
  },
};

// 2. Overdue reminders: daily -> fetch overdue -> remind -> write back.
const reminderWorkflow = {
  id: "LendLoopRemindWf",
  name: "LendLoop - Daily overdue reminders",
  active: false,
  settings,
  nodes: [
    {
      id: uid(),
      name: "Every day at 09:00",
      type: "n8n-nodes-base.scheduleTrigger",
      typeVersion: 1.2,
      position: [0, 0],
      parameters: { rule: { interval: [{ field: "days", triggerAtHour: 9 }] } },
    },
    codeNode("Sign request", "sign-overdue-request", [220, 0]),
    {
      id: uid(),
      name: "Fetch overdue loans",
      type: "n8n-nodes-base.httpRequest",
      typeVersion: 4.2,
      position: [440, 0],
      ...retry,
      parameters: {
        method: "GET",
        url: "={{ $json.url }}",
        sendHeaders: true,
        headerParameters: signedHeaders,
        options: { timeout: 15000 },
      },
    },
    codeNode("One item per loan", "split-loans", [660, 0]),
    codeNode("Send reminder (mock)", "send-reminder-mock", [880, 0], "runOnceForEachItem"),
    codeNode("Sign write-back", "sign-writeback", [1100, 0], "runOnceForEachItem"),
    {
      id: uid(),
      name: "Write reminder status to Convex",
      type: "n8n-nodes-base.httpRequest",
      typeVersion: 4.2,
      position: [1320, 0],
      ...retry,
      parameters: {
        method: "POST",
        url: "={{ $json.url }}",
        sendHeaders: true,
        headerParameters: signedHeaders,
        sendBody: true,
        contentType: "raw",
        rawContentType: "application/json",
        body: "={{ $json.rawBody }}",
        options: { timeout: 15000 },
      },
    },
  ],
  connections: {
    "Every day at 09:00": { main: [link("Sign request")] },
    "Sign request": { main: [link("Fetch overdue loans")] },
    "Fetch overdue loans": { main: [link("One item per loan")] },
    "One item per loan": { main: [link("Send reminder (mock)")] },
    "Send reminder (mock)": { main: [link("Sign write-back")] },
    "Sign write-back": { main: [link("Write reminder status to Convex")] },
  },
};

// 3. Error workflow: any failed LendLoop run lands here.
const errorWorkflow = {
  id: ERROR_WORKFLOW_ID,
  name: "LendLoop - Error handler",
  active: false,
  settings: { executionOrder: "v1" },
  nodes: [
    {
      id: uid(),
      name: "On workflow error",
      type: "n8n-nodes-base.errorTrigger",
      typeVersion: 1,
      position: [0, 0],
      parameters: {},
    },
    codeNode("Format alert", "format-error-alert", [220, 0]),
  ],
  connections: { "On workflow error": { main: [link("Format alert")] } },
};

for (const [file, wf] of [
  ["loan-request-notification.json", loanWorkflow],
  ["overdue-reminders.json", reminderWorkflow],
  ["error-handler.json", errorWorkflow],
]) {
  writeFileSync(join(out, file), JSON.stringify(wf, null, 2) + "\n");
  console.log(`wrote n8n/workflows/${file}`);
}
