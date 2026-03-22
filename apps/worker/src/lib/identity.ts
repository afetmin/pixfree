function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
}

export async function buildIdentityHash(ip: string, clientId: string, visitorId: string): Promise<string> {
  const payload = new TextEncoder().encode(`${ip}|${clientId}|${visitorId}`);
  const digest = await crypto.subtle.digest("SHA-256", payload);
  return bytesToHex(new Uint8Array(digest));
}

export function readIdentityHeaders(request: Request): {
  ip: string;
  clientId: string;
  visitorId: string;
} {
  return {
    ip: request.headers.get("cf-connecting-ip") ?? "0.0.0.0",
    clientId: request.headers.get("x-client-id")?.trim() ?? "",
    visitorId: request.headers.get("x-visitor-id")?.trim() ?? ""
  };
}
