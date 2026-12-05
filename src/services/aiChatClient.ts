export async function postAiJson<T = unknown>(endpoint: string, payload: unknown): Promise<T> {
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  const contentType = res.headers.get("content-type") ?? "";
  const rawText = await res.text();

  if (!res.ok) {
    throw new Error(
      `HTTP ${res.status} from ${endpoint} (${contentType || "no content-type"}): ${rawText.slice(0, 300)}`
    );
  }

  if (!contentType.includes("application/json")) {
    throw new Error(
      `HTTP ${res.status} from ${endpoint}: expected JSON response from AI Brain endpoint (got ${contentType || "unknown"}): ${rawText.slice(0, 200)}`
    );
  }

  try {
    return JSON.parse(rawText) as T;
  } catch {
    throw new Error(
      `HTTP ${res.status} from ${endpoint}: invalid JSON body: ${rawText.slice(0, 200)}`
    );
  }
}

export async function sendAiChat(payload: unknown) {
  const res = await fetch("/api/ai/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  const contentType = res.headers.get("content-type") ?? "";
  const rawText = await res.text();

  if (!res.ok) {
    throw new Error(
      `HTTP ${res.status} from /api/ai/chat (${contentType || "no content-type"}): ${rawText.slice(0, 300)}`
    );
  }

  if (!contentType.includes("application/json")) {
    throw new Error(
      `HTTP ${res.status} from /api/ai/chat: expected JSON response from AI Brain endpoint (got ${contentType || "unknown"}): ${rawText.slice(0, 200)}`
    );
  }

  try {
    return JSON.parse(rawText);
  } catch {
    throw new Error(
      `HTTP ${res.status} from /api/ai/chat: invalid JSON body: ${rawText.slice(0, 200)}`
    );
  }
}
