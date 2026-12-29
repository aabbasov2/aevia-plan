// Export v2 payload shaping, pure and unit-tested. Credentials must never
// leave the server: Google rows are reduced to connection metadata and
// billing rows to plan/status only.
export function googleExportMetadata(row: Record<string, unknown> | null | undefined) {
  if (!row) return { connected: false };
  return {
    connected: true,
    googleEmail: typeof row.google_email === "string" ? row.google_email : null,
    scopes: typeof row.token_scope === "string" ? row.token_scope : null,
    connectedAt: typeof row.created_at === "string" ? row.created_at : null,
  };
}

export function billingExportMetadata(row: Record<string, unknown> | null | undefined) {
  if (!row) return null;
  return {
    plan: typeof row.plan === "string" ? row.plan : null,
    status: typeof row.status === "string" ? row.status : null,
    currentPeriodEnd: typeof row.current_period_end === "string" ? row.current_period_end : null,
  };
}
