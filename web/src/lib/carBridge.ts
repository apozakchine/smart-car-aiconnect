// The contract between this page and the iOS app. In the app's WKWebView the page posts to
// window.webkit.messageHandlers.carActivity; in a normal browser the calls do nothing.

export type CarActivityMessage =
  | { type: 'engineStarted'; endsAt: string; durationMinutes: number; targetTempC: number; cabinTempC: number }
  | { type: 'climateChanged'; enabled: boolean; targetTempC: number; cabinTempC: number };

interface WebKitWindow {
  webkit?: { messageHandlers?: { carActivity?: { postMessage: (message: unknown) => void } } };
}

export const insideApp = (): boolean => Boolean((window as unknown as WebKitWindow).webkit?.messageHandlers?.carActivity);

export function postToApp(message: CarActivityMessage): void {
  (window as unknown as WebKitWindow).webkit?.messageHandlers?.carActivity?.postMessage(message);
}

/** Turns a tool result into the message the app expects, or null when the result is not a successful car command. */
export function messageFor(toolName: string, result: string | null, now = Date.now()): CarActivityMessage | null {
  if (!result) return null;
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(result) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (data.error || data.status === 403) return null;
  if (toolName === 'start_engine' && typeof data.endsAt === 'string' && Date.parse(data.endsAt) > now) {
    return {
      type: 'engineStarted',
      endsAt: data.endsAt,
      durationMinutes: Number(data.durationMinutes),
      targetTempC: Number(data.targetTempC),
      cabinTempC: Number(data.cabinTempC),
    };
  }
  const climate = data.climate as { enabled?: boolean; targetTempC?: number } | undefined;
  if (toolName === 'set_climate_control' && climate && typeof climate.enabled === 'boolean') {
    return { type: 'climateChanged', enabled: climate.enabled, targetTempC: Number(climate.targetTempC), cabinTempC: Number(data.cabinTempC) };
  }
  return null;
}
