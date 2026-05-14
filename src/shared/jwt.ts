/**
 * Minimal JWT implementation using Web Crypto API (zero dependencies)
 * HS256 only. Suitable for tiny binaries.
 */

const encoder = new TextEncoder();

async function importKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret.padEnd(32, "0").slice(0, 32)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

function b64url(source: string): string {
  return btoa(source).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

function unb64url(source: string): string {
  const pad = 4 - (source.length % 4);
  const base = source.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat(pad === 4 ? 0 : pad);
  return atob(base);
}

export async function signJwt(payload: object, secret: string, expiresInSeconds = 86400): Promise<string> {
  const header = JSON.stringify({ alg: "HS256", typ: "JWT" });
  const body = JSON.stringify({ ...payload, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + expiresInSeconds });
  const data = `${b64url(header)}.${b64url(body)}`;
  const key = await importKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(data));
  const sigStr = b64url(String.fromCharCode(...new Uint8Array(sig)));
  return `${data}.${sigStr}`;
}

export async function verifyJwt<T = unknown>(token: string, secret: string): Promise<T> {
  const [h, b, s] = token.split(".");
  if (!h || !b || !s) throw new Error("Malformed JWT");

  const data = `${h}.${b}`;
  const key = await importKey(secret);
  const sigBytes = Uint8Array.from(unb64url(s).split("").map(c => c.charCodeAt(0)));
  const valid = await crypto.subtle.verify("HMAC", key, sigBytes, encoder.encode(data));
  if (!valid) throw new Error("Invalid signature");

  const payload = JSON.parse(unb64url(b)) as { exp?: number } & T;
  if (payload.exp && payload.exp * 1000 < Date.now()) throw new Error("Token expired");
  return payload;
}
