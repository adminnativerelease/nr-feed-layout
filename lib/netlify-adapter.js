// Lets the same handlers in /api run as Netlify Functions.
export function toNetlify(handler) {
  return async (request) => {
    const url = new URL(request.url);
    const raw = request.method === 'POST' ? await request.text() : '';
    let body;
    try { body = raw ? JSON.parse(raw) : undefined; } catch { body = undefined; }

    const req = {
      method: request.method,
      query: Object.fromEntries(url.searchParams),
      headers: Object.fromEntries(request.headers),
      body,
    };

    let status = 200;
    const headers = { 'Content-Type': 'application/json' };
    let payload = null;
    const res = {
      status(s) { status = s; return res; },
      setHeader(k, v) { headers[k] = v; },
      json(o) { payload = o; return res; },
    };

    await handler(req, res);
    return new Response(JSON.stringify(payload), { status, headers });
  };
}
