// Runs the TypeScript server through tsx, so a host needs no build step. Used by app.cjs (Plesk / Passenger).
import { register } from 'tsx/esm/api';

register();
await import('./src/index.ts');
