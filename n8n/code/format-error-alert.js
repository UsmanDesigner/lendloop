// n8n Code node: "Format alert" (Run Once for All Items).
// Runs whenever a LendLoop workflow fails, so failures are never silent.
const e = $input.first().json;
const alert = {
  workflow: e.workflow && e.workflow.name,
  failedNode: e.execution && e.execution.lastNodeExecuted,
  message: e.execution && e.execution.error && e.execution.error.message,
  executionUrl: e.execution && e.execution.url,
  at: new Date().toISOString(),
};
console.error('[LendLoop automation failure]', JSON.stringify(alert));
// Replace with a Slack / Email node to page a human.
return [{ json: alert }];
