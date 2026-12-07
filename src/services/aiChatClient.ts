import { apiRequest } from './apiRequest';

export async function postAiJson<T = unknown>(endpoint: string, payload: unknown): Promise<T> {
  return apiRequest<T>(endpoint, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function sendAiChat(payload: unknown) {
  return apiRequest('/api/ai/chat', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
