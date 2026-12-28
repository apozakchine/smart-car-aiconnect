import assert from 'node:assert/strict';
import { test } from 'node:test';
import { messageFor } from './carBridge.ts';

const now = Date.parse('2026-12-27T10:00:00Z');

test('a running engine becomes an engineStarted message', () => {
  const result = JSON.stringify({ engine: 'running', durationMinutes: 10, endsAt: '2026-12-27T10:10:00.000Z', targetTempC: 21, cabinTempC: 12 });
  assert.deepEqual(messageFor('start_engine', result, now), {
    type: 'engineStarted', endsAt: '2026-12-27T10:10:00.000Z', durationMinutes: 10, targetTempC: 21, cabinTempC: 12,
  });
});

test('an engine run that already ended sends nothing, so a restored chat does not restart the activity', () => {
  const result = JSON.stringify({ endsAt: '2026-12-27T09:00:00.000Z', durationMinutes: 5, targetTempC: 21, cabinTempC: 20 });
  assert.equal(messageFor('start_engine', result, now), null);
});

test('a refused call sends nothing', () => {
  const refused = JSON.stringify({ status: 403, error: 'Forbidden', code: 'replayed' });
  assert.equal(messageFor('start_engine', refused, now), null);
  assert.equal(messageFor('start_engine', null, now), null);
  assert.equal(messageFor('start_engine', 'not json', now), null);
});

test('a climate change becomes a climateChanged message', () => {
  const result = JSON.stringify({ climate: { enabled: true, targetTempC: 23 }, cabinTempC: 14 });
  assert.deepEqual(messageFor('set_climate_control', result, now), { type: 'climateChanged', enabled: true, targetTempC: 23, cabinTempC: 14 });
});

test('other tools send nothing', () => {
  assert.equal(messageFor('get_vehicle_telemetry', '{}', now), null);
});
