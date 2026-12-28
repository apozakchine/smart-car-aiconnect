// The demo car. State is in memory and kept per visitor, so reviewers do not change each other's car.

export type Lock = 'locked' | 'unlocked';

export interface CarState {
  batteryPercent: number;
  cabinTempC: number;
  doors: Lock;
  trunk: Lock;
  engine: 'off' | 'running';
  /** Epoch milliseconds when a running engine stops by itself. */
  engineEndsAt: number | null;
  climate: { enabled: boolean; targetTempC: number };
  location: { lat: number; lon: number; label: string };
}

export interface Telemetry extends CarState {
  engineEndsAtIso: string | null;
}

const COOL_RATE_C_PER_MIN = 0.5;

const freshCar = (): CarState => ({
  batteryPercent: 78,
  cabinTempC: 12,
  doors: 'locked',
  trunk: 'locked',
  engine: 'off',
  engineEndsAt: null,
  climate: { enabled: false, targetTempC: 21 },
  location: { lat: 55.7558, lon: 37.6173, label: 'Moscow, Red Square (mock)' },
});

/** Moves the cabin toward its target and stops an engine whose time ran out. */
function settle(car: CarState, now: number, since: number): void {
  if (car.engine === 'running' && car.engineEndsAt !== null && now >= car.engineEndsAt) {
    car.engine = 'off';
    car.engineEndsAt = null;
  }
  if (car.climate.enabled) {
    const minutes = (now - since) / 60_000;
    const step = COOL_RATE_C_PER_MIN * minutes;
    const gap = car.climate.targetTempC - car.cabinTempC;
    car.cabinTempC = Math.round((car.cabinTempC + Math.sign(gap) * Math.min(Math.abs(gap), step)) * 10) / 10;
  }
}

export class CarFleet {
  private readonly cars = new Map<string, { car: CarState; touchedAt: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  /** The visitor's car, settled to the current time. */
  get(visitorId: string): CarState {
    const now = this.now();
    let entry = this.cars.get(visitorId);
    if (!entry) {
      entry = { car: freshCar(), touchedAt: now };
      this.cars.set(visitorId, entry);
    }
    settle(entry.car, now, entry.touchedAt);
    entry.touchedAt = now;
    return entry.car;
  }

  telemetry(visitorId: string): Telemetry {
    const car = this.get(visitorId);
    return { ...car, engineEndsAtIso: car.engineEndsAt ? new Date(car.engineEndsAt).toISOString() : null };
  }
}
