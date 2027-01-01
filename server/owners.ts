// Alpha Genesis multi-owner list — owned by Travis Bartlett / Northwave.
//
// Source of truth is environment config in Render (alpha-genesis-env group):
//   OWNER_EMAIL   primary owner (Travis). Backward compatible; also the
//                 only account allowed to control the swing bot.
//   OWNER_EMAILS  comma-separated additional owner emails Travis adds.
// If neither is set, the historical default below applies so existing
// deployments keep working unchanged.
//
// Adding an owner: add their email to OWNER_EMAILS in Render, redeploy,
// and they become owner on next sign-in (existing accounts included).
// Removing one: take the email out and redeploy; their stored role is
// demoted back to 'user' on next sign-in/session check.

const DEFAULT_OWNER_EMAIL = 'northwavemobile@gmail.com';

export function normalizeOwnerEmail(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

/** Parse a comma-separated owner list: trimmed, lowercased, deduped. */
export function parseOwnerEmails(raw: string | undefined | null): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  for (const part of raw.split(',')) {
    const email = normalizeOwnerEmail(part);
    if (email) seen.add(email);
  }
  return [...seen];
}

/** Primary owner email: OWNER_EMAIL, else first OWNER_EMAILS entry, else default. */
export function primaryOwnerEmail(env: NodeJS.ProcessEnv = process.env): string {
  return (
    normalizeOwnerEmail(env.OWNER_EMAIL) ||
    parseOwnerEmails(env.OWNER_EMAILS)[0] ||
    DEFAULT_OWNER_EMAIL
  );
}

/** All owner emails: primary first, then OWNER_EMAILS additions. */
export function ownerEmails(env: NodeJS.ProcessEnv = process.env): string[] {
  const primary = primaryOwnerEmail(env);
  const rest = parseOwnerEmails(env.OWNER_EMAILS).filter((e) => e !== primary);
  return [primary, ...rest];
}

export function isOwnerEmail(email: unknown, env: NodeJS.ProcessEnv = process.env): boolean {
  const normalized = normalizeOwnerEmail(email);
  return Boolean(normalized) && ownerEmails(env).includes(normalized);
}

export function isPrimaryOwnerEmail(
  email: unknown,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const normalized = normalizeOwnerEmail(email);
  return Boolean(normalized) && normalized === primaryOwnerEmail(env);
}
