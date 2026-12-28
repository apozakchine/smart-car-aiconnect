// The page: a status card, the passkey button and the assistant chat.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AiConnect } from '@tensorpass/aiconnect';
import type { ApprovalPolicy } from '@tensorpass/aiconnect';
import { AiChatInline, AiConnectProvider } from '@tensorpass/aiconnect-react';
import type { ChatTurn } from '@tensorpass/aiconnect-react';
import { approveWithPasskey, registerPasskey } from './auth/passkey.ts';
import { CarActivityNotifier } from './components/CarActivityNotifier.tsx';
import { approvalDetails } from './components/approvalDetails.tsx';
import { readCar, TelemetryCard } from './components/TelemetryCard.tsx';
import { getCar, getSession, type CarStatus } from './lib/api.ts';

const SYSTEM = `You are the assistant of a connected car. Be brief and calm.
- To answer anything about the car's state, call get_vehicle_telemetry first. Never guess battery, temperature, locks or location.
- Use set_climate_control for climate requests (temperature 16 to 28 °C).
- unlock_doors and start_engine act on the real car: call them only when the owner clearly asks, with the exact zone or duration they asked for. The owner confirms them with Face ID / a passkey, so do not ask for a password or a code.
- If the owner asks for something outside these tools, say what you can do instead.
Answer in the language the owner writes in.`;

const COMMANDS: ReadonlySet<string> = new Set(['unlock_doors', 'start_engine', 'set_climate_control']);

const policy: ApprovalPolicy = {
  mode: 'auto',
  factor: 'passkey',
  verifyAction: ({ call, signal }) => approveWithPasskey({ name: call.name, arguments: call.arguments }, signal),
  rules: [
    { tool: 'unlock_doors', effect: 'verify' },
    { tool: 'start_engine', effect: 'verify' },
    { tool: 'set_climate_control', effect: 'ask' },
  ],
};

export function App() {
  const client = useMemo(
    () =>
      new AiConnect({
        // /config.js (editable on the server) wins over the build-time variables.
        siteKey: window.CAR_CONFIG?.siteKey || import.meta.env.VITE_TENSORPASS_SITE_KEY || undefined,
        freeAnswers: window.CAR_CONFIG?.freeAnswers ?? import.meta.env.VITE_FREE_ANSWERS !== 'false',
      }),
    [],
  );
  const [car, setCar] = useState<CarStatus | null>(null);
  const [hasPasskey, setHasPasskey] = useState<boolean | null>(null);
  const [passkeyState, setPasskeyState] = useState<{ busy: boolean; message?: string; error?: boolean }>({ busy: false });

  const refreshCar = useCallback(() => getCar().then(setCar).catch(() => undefined), []);

  /** The card under an answer: the latest telemetry, plus a silent notifier for commands the iOS app mirrors. */
  const renderToolResults = useCallback(
    (turn: ChatTurn) => {
      const telemetry = [...turn.tools].reverse().find(({ call }) => call.name === 'get_vehicle_telemetry');
      const status = readCar(telemetry?.result ?? null);
      const commands = turn.tools.filter(({ call }) => COMMANDS.has(call.name));
      if (!status && !commands.length) return null;
      return (
        <>
          {status ? <TelemetryCard car={status} /> : null}
          {commands.map(({ call, result }) => (
            <CarActivityNotifier key={call.id} callId={call.id} toolName={call.name} result={result} onResult={() => void refreshCar()} />
          ))}
        </>
      );
    },
    [refreshCar],
  );

  useEffect(() => {
    // The session call comes first: it can adopt the visitor id the iOS app passed, before anything reads the car.
    void getSession()
      .then((session) => setHasPasskey(session.hasPasskey))
      .catch(() => setHasPasskey(false))
      .finally(() => void refreshCar());
    const timer = window.setInterval(() => void refreshCar(), 5000);
    return () => window.clearInterval(timer);
  }, [refreshCar]);

  const bindPasskey = async () => {
    setPasskeyState({ busy: true });
    try {
      await registerPasskey();
      setHasPasskey(true);
      setPasskeyState({ busy: false, message: 'Passkey bound. Try: "Open the trunk".' });
    } catch (error) {
      const cancelled = error instanceof DOMException && error.name === 'NotAllowedError';
      setPasskeyState({ busy: false, error: true, message: cancelled ? 'Cancelled.' : (error as Error).message });
    }
  };

  return (
    <AiConnectProvider client={client} locale="en">
      <main className="app">
        <header className="app__header">
          <div>
            <h1 className="app__title">Smart Car</h1>
            <p className="app__sub">Ask about your car. Doors and engine need Face ID.</p>
          </div>
          <button className="passkey-button" data-primary={hasPasskey === false} disabled={passkeyState.busy} onClick={bindPasskey}>
            {passkeyState.busy ? 'Waiting…' : hasPasskey ? 'Add another Face ID / Passkey' : 'Bind Face ID / Passkey'}
          </button>
          {passkeyState.message ? (
            <p className="passkey-note" role={passkeyState.error ? 'alert' : 'status'}>{passkeyState.message}</p>
          ) : null}
        </header>

        {car ? <TelemetryCard car={car} /> : null}

        <div className="chat-frame">
          <AiChatInline
            system={SYSTEM}
            mcp="/api/mcp"
            title="Car assistant"
            intro="Ask for the status, set the climate, open the trunk or warm up the cabin."
            placeholder="Ask about your car"
            suggestions={['What is the battery and cabin temperature?', 'Warm the cabin to 22°C', 'Open the trunk', 'Start the engine for 10 minutes']}
            toolLabels={{
              get_vehicle_telemetry: 'Reading car status',
              set_climate_control: 'Setting climate',
              unlock_doors: 'Unlocking',
              start_engine: 'Starting engine',
            }}
            approval={policy}
            approvalDetails={approvalDetails}
            renderToolResults={renderToolResults}
            credit
          />
        </div>
      </main>
    </AiConnectProvider>
  );
}
