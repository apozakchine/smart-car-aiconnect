# Technical Specification: Smart Car AI Assistant (AI Connect + Passkey/Face ID + iOS Companion)

## 1. Project Goal
Create a demo of a smart assistant for managing a connected car, built on the `@tensorpass/aiconnect` SDK. The project focuses on mobile Safari / iOS (`WKWebView`), on confirming critical commands with biometrics (WebAuthn Passkey / Face ID), and on a native iOS client written in SwiftUI with Live Activities.

## 2. Technology Stack
- **Frontend (web app):** React 19, TypeScript, Vite, `@tensorpass/aiconnect`, `@tensorpass/aiconnect-react`.
- **Backend / MCP server:** Node.js (v26+), TypeScript, `@modelcontextprotocol/sdk`, `@tensorpass/aiconnect/approval-token` (Streamable HTTP MCP endpoint `/api/mcp`).
- **iOS companion app (`ios/` folder):** Swift 6, SwiftUI, `WKWebView`, `ActivityKit` (Live Activities), `AuthenticationServices` / WebAuthn bridge.

## 3. Architecture and Repository Structure
```text
smart-car-aiconnect/
├── web/                        # React + Vite app with AI Connect
│   ├── src/
│   │   ├── App.tsx             # Main screen: car status + AiChatInline / AiChatPanel
│   │   ├── auth/passkey.ts     # Client-side WebAuthn logic (navigator.credentials.get)
│   │   └── styles/theme.css    # Customization of --aic-* tokens (Dark/Light for iOS)
├── server/                     # MCP server for car telemetry and commands
│   ├── src/
│   │   ├── index.ts            # Express/Hono server with CORS and /api/mcp (Streamable HTTP)
│   │   ├── carState.ts         # In-memory car state (charge, temperature, doors, engine)
│   │   ├── tools.ts            # MCP tools with readOnlyHint and approvalToken verification
│   │   └── webauthn.ts         # Passkey verification and issueApprovalToken
├── ios/                        # Native iOS app (SwiftUI + ActivityKit)
│   └── SmartCarAssistant/
│       ├── WebViewContainer.swift   # WKWebView with a JS bridge and handling of TensorPass deep links
│       ├── CarActivityAttributes.swift # Live Activity for cabin warm-up/cool-down
│       └── ContentView.swift
└── README.md                   # Documentation, architecture diagram, setup instructions
```

## 4. Detailed Implementation Requirements

### 4.1. MCP Server (`server/`)
Implement 4 MCP tools:
1. `get_vehicle_telemetry` (`annotations: { readOnlyHint: true }`):
   - Returns the current state: charge/fuel level (%), cabin temperature (°C), door status (`locked`/`unlocked`), engine status (`off`/`running`), and location (mock coordinates).
2. `set_climate_control` (`annotations: { readOnlyHint: false }`):
   - Parameters: `targetTemp` (number, 16–28), `enabled` (boolean).
   - Does not require a Passkey, but requires ordinary confirmation (`effect: 'ask'`) or is skipped in `auto` mode.
3. `unlock_doors` (`annotations: { readOnlyHint: false }`):
   - Parameters: `zone` (`'all' | 'trunk'`).
   - **Critical action:** the handler body must check `IDEMPOTENCY_KEY_META` (`extra._meta?.['app.tensorpass/idempotencyKey']`) to protect against double execution, and call `verifyApprovalToken` with the `APPROVAL_TOKEN_META` key (`extra._meta?.['app.tensorpass/approvalToken']`). Without a valid one-time token, return a `403 Forbidden` error.
4. `start_engine` (`annotations: { readOnlyHint: false }`):
   - Parameters: `durationMinutes` (number, 5–20).
   - **Critical action:** like `unlock_doors`, requires a valid `approvalToken` and idempotency-key protection.

Configure CORS for the MCP server according to the AI Connect specification: allow `POST`, the headers `content-type`, `mcp-session-id`, `mcp-method`, `mcp-name`, and set `Access-Control-Expose-Headers: mcp-session-id`.

### 4.2. Web Interface and AI Connect (`web/`)
- Mount `AiConnectProvider` with `siteKey` taken from `VITE_TENSORPASS_SITE_KEY`.
- Use `<AiChatInline>` (responsive for an iPhone screen ≤ 640px) with a `system` prompt for the car assistant.
- Configure the `approval` policy:
  ```ts
  approval={{
    mode: 'auto',
    factor: 'passkey',
    verifyAction: async ({ call, tool, signal }) => {
      // 1. Request a challenge from /api/webauthn/challenge
      // 2. Call navigator.credentials.get({ publicKey, signal })
      // 3. Send the assertion to /api/webauthn/verify and return the approvalToken
    },
    rules: [
      { tool: 'unlock_doors', effect: 'verify' },
      { tool: 'start_engine', effect: 'verify' },
      { tool: 'set_climate_control', effect: 'ask' }
    ]
  }}
  ```
- Implement `approvalDetails` to render a clear confirmation card (for example: "Unlock the trunk • Requires Face ID / Passkey").
- Implement `renderToolResults` to draw a visual car telemetry widget inside the chat when `get_vehicle_telemetry` is called.
- Add a demo Passkey registration mode (a "Bind Face ID / Passkey" button in the header) so that any reviewer can test the flow in 10 seconds.

### 4.3. Native iOS Client (`ios/`)
- Implement `WebViewContainer` on top of `WKWebView` (SwiftUI `UIViewRepresentable`):
  - Navigation interception (`WKNavigationDelegate`): correctly open external wallet links (`https://tensorpass.app/...`, `x-safari-https://...`) via `UIApplication.shared.open`.
  - JS bridge (`WKScriptMessageHandler`): when the engine is started or the climate control is changed, the web page sends the message `window.webkit.messageHandlers.carActivity.postMessage(...)`, and the iOS app starts or updates a **Live Activity (`ActivityKit`)** with a cabin warm-up timer and the target temperature.
  - Pass the user's `visitor` ID in the URL/JS to isolate chat history.

## 5. Acceptance Criteria
1. The web app and the MCP server start with a single command, `npm run dev`.
2. The request "What are the battery charge and temperature?" calls `get_vehicle_telemetry` without confirmation and draws a status card.
3. The request "Open the trunk" shows a confirmation window with Passkey / Face ID, the server checks `verifyApprovalToken` and changes the trunk status to `unlocked`.
4. Resending the same `approvalToken` is rejected by the server (`replayed`).
5. The `ios/` folder contains a working Xcode/SwiftPM project with a SwiftUI wrapper and a Live Activity.
