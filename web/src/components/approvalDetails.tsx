// What the confirmation card says about a call that waits for the visitor.
import type { ToolCall } from '@tensorpass/aiconnect';

const FACE_ID = 'Requires Face ID / Passkey';

export function approvalDetails(call: ToolCall) {
  const args = call.arguments;
  switch (call.name) {
    case 'unlock_doors':
      return (
        <p className="approval-details">
          <strong>{args.zone === 'trunk' ? 'Unlock the trunk' : 'Unlock all doors'}</strong>
          <span> • {FACE_ID}</span>
        </p>
      );
    case 'start_engine':
      return (
        <p className="approval-details">
          <strong>Start the engine for {String(args.durationMinutes)} min</strong>
          <span> • {FACE_ID}</span>
        </p>
      );
    case 'set_climate_control':
      return (
        <p className="approval-details">
          <strong>{args.enabled ? `Climate on, ${String(args.targetTemp)}°C` : 'Climate off'}</strong>
        </p>
      );
    default:
      return undefined;
  }
}
