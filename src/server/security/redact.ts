/**
 * Removes credentials from any text before it is logged, stored in the activity log,
 * or shown to a model.
 */
const PATTERNS: Array<[RegExp, string]> = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[private key removed]"],
  [/\b(sk|rk|pk)-(?:ant-|or-v1-|proj-|live-|test-)?[A-Za-z0-9_-]{16,}/g, "$1-[removed]"],
  [/\bAIza[0-9A-Za-z_-]{30,}/g, "AIza[removed]"],
  [/\bAQ\.[0-9A-Za-z_-]{20,}/g, "AQ.[removed]"],
  [/\b(gsk|csk|nvapi|hf|tvly|xai|glpat|r8|pplx|exa|fc)[-_][A-Za-z0-9_-]{16,}/g, "$1_[removed]"],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/g, "gh_[removed]"],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, "github_pat_[removed]"],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, "xox-[removed]"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "AKIA[removed]"],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, "[token removed]"],
  [/\b(postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^\s:@/]+:[^\s@/]+@/gi, "$1://[removed]@"],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{16,}/gi, "$1 [removed]"],
  [/([?&](?:key|api_key|apikey|token|access_token|client_secret|password)=)[^&\s"']+/gi, "$1[removed]"],
];

export function redactSecrets(text: string): string {
  let out = text;
  for (const [pattern, replacement] of PATTERNS) out = out.replace(pattern, replacement);
  return out;
}

export function containsSecret(text: string): boolean {
  return redactSecrets(text) !== text;
}

const SENSITIVE_FIELD = /pass(word|code)?|secret|token|api[-_]?key|authorization|cookie|credential/i;

/** Deep-redacts an object for logs and audit entries. */
export function redactObject(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return redactSecrets(value.length > 2000 ? `${value.slice(0, 2000)}…` : value);
  if (value === null || typeof value !== "object") return value;
  if (depth > 5) return "[…]";
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => redactObject(item, depth + 1));
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      SENSITIVE_FIELD.test(key) && typeof item === "string" ? "[removed]" : redactObject(item, depth + 1),
    ]),
  );
}
