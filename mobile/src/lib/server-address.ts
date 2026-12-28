import type { TextKey } from "./text";

/** Addresses that only exist on this device or inside the user's own network. */
export function isPrivateHost(host: string): boolean {
  const name = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (name === "localhost" || name === "::1") return true;
  if (name.includes(":")) return /^(f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):/.test(name);
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(name)) return false;
  const [a = 0, b = 0, ...rest] = name.split(".").map(Number);
  if ([a, b, ...rest].some((part) => part > 255)) return false;
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/**
 * The only way an address gets into the app. Android cannot limit unencrypted connections to a home
 * network, so this is where it happens: https everywhere, plain http only for private addresses.
 */
export function readAddress(input: string): { address: string; encrypted: boolean } | { problem: TextKey } {
  const text = input.trim();
  if (!text) return { problem: "addressEmpty" };
  let url: URL;
  try {
    url = new URL(text.includes("://") ? text : `https://${text}`);
    if (!text.includes("://") && isPrivateHost(url.hostname)) url = new URL(`http://${text}`);
  } catch {
    return { problem: "addressInvalid" };
  }
  const local = isPrivateHost(url.hostname);
  if (url.username || url.password || (!local && !url.hostname.includes("."))) return { problem: "addressInvalid" };
  if (url.protocol === "http:" && !local) return { problem: "addressInsecure" };
  if (url.protocol !== "http:" && url.protocol !== "https:") return { problem: "addressInvalid" };
  return { address: `${url.protocol}//${url.host}`, encrypted: url.protocol === "https:" };
}
