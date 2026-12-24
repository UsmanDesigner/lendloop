// n8n Code node: "One item per loan" (Run Once for All Items).
const loans = ($input.first().json.loans) || [];
return loans.map((loan) => ({ json: loan }));
