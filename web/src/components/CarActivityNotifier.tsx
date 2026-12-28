// Renders nothing. When a car command finished, it refreshes the status card and tells the iOS app once, so the
// app can start or update a Live Activity.
import { useEffect } from 'react';
import { messageFor, postToApp } from '../lib/carBridge.ts';

const sent = new Set<string>();

interface Props {
  callId: string;
  toolName: string;
  result: string | null;
  onResult?: () => void;
}

export function CarActivityNotifier({ callId, toolName, result, onResult }: Props) {
  useEffect(() => {
    if (result) onResult?.();
    if (sent.has(callId)) return;
    const message = messageFor(toolName, result);
    if (!message) return;
    sent.add(callId);
    postToApp(message);
  }, [callId, toolName, result, onResult]);
  return null;
}
