/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_TENSORPASS_SITE_KEY?: string;
  readonly VITE_FREE_ANSWERS?: string;
}

interface Window {
  /** Set by /config.js, which the server owner can edit without rebuilding the app. */
  CAR_CONFIG?: { siteKey?: string; freeAnswers?: boolean };
}
