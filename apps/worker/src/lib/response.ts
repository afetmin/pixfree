const corsHeaders = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,POST,OPTIONS",
  "access-control-allow-headers": "content-type,x-client-id,x-visitor-id"
};

export function json(data: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json; charset=utf-8");
  for (const [key, value] of Object.entries(corsHeaders)) {
    headers.set(key, value);
  }

  return new Response(JSON.stringify(data), {
    ...init,
    headers
  });
}

export function errorResponse(status: number, message: string, details?: unknown): Response {
  return json(
    {
      error: message,
      details
    },
    { status }
  );
}

export function optionsResponse(): Response {
  return new Response(null, {
    status: 204,
    headers: corsHeaders
  });
}
