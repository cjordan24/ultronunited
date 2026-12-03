// Thin fetch wrapper. Every failure surfaces the server's own error message.
export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) {
    let message = `Request failed (${res.status}).`;
    try { message = JSON.parse(text).error ?? message; } catch { /* keep the generic message */ }
    throw new Error(message);
  }
  return (res.headers.get('content-type') ?? '').includes('json') ? JSON.parse(text) : (text as T);
}

export const get = <T,>(path: string) => api<T>('GET', path);
