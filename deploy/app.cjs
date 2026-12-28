// Entry point for Plesk's Node.js (Phusion Passenger): the "Application Startup File".
// Passenger loads a CommonJS file, so this hands over to the ES module that starts the server.
import('./start.mjs').catch((error) => {
  console.error('Smart Car server failed to start:', error);
  process.exit(1);
});
