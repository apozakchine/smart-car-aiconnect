// Small JSON helpers for the server's /api. The cookie identifies the visitor, so every call sends it.

export interface Session {
  visitorId: string;
  hasPasskey: boolean;
}

export interface CarStatus {
  batteryPercent: number;
  cabinTempC: number;
  doors: 'locked' | 'unlocked';
  trunk: 'locked' | 'unlocked';
  engine: 'off' | 'running';
  engineEndsAtIso: string | null;
  climate: { enabled: boolean; targetTempC: number };
  location: { lat: number; lon: number; label: string };
}

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export async function api<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
    signal,
  });
  const data = (await response.json().catch(() => ({}))) as { error?: string } & T;
  if (!response.ok) throw new ApiError(response.status, data.error ?? `Request failed (${response.status})`);
  return data;
}

/** The visitor id the iOS app passes (?visitor=<id> in the URL), if any. */
export const nativeVisitorId = (): string | null => {
  const id = new URLSearchParams(window.location.search).get('visitor');
  return id && /^[0-9a-f]{32}$/.test(id) ? id : null;
};

export const getSession = () => {
  const visitor = nativeVisitorId();
  return api<Session>(visitor ? `/api/session?visitor=${visitor}` : '/api/session');
};
export const getCar = () => api<CarStatus>('/api/car');
