let csrfToken = "";

async function ensureCsrf() {
  if (csrfToken) return csrfToken;
  const response = await fetch("/api/csrf", { credentials: "include" });
  const payload = (await response.json()) as { data?: { token?: string } };
  csrfToken = payload.data?.token ?? "";
  return csrfToken;
}

export async function apiGet<T>(path: string): Promise<T> {
  const response = await fetch(path, { credentials: "include" });
  const payload = (await response.json()) as { ok: boolean; data: T; error?: string };
  if (!response.ok || !payload.ok) {
    throw new Error(payload.error || "Request failed");
  }
  return payload.data;
}

export async function apiSend<T>(path: string, method: string, body?: unknown): Promise<T> {
  const token = await ensureCsrf();
  const headers: Record<string, string> = { "x-csrf-token": token };
  let payloadBody: BodyInit | undefined;
  if (body instanceof FormData) {
    payloadBody = body;
  } else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payloadBody = JSON.stringify(body);
  }
  const response = await fetch(path, {
    method,
    credentials: "include",
    headers,
    body: payloadBody,
  });
  const payload = (await response.json()) as { ok: boolean; data: T; error?: string };
  if (!response.ok || !payload.ok) {
    throw new Error(payload.error || "Request failed");
  }
  return payload.data;
}
