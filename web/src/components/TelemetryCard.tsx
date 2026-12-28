// The car status widget. It is drawn inside the chat under an answer, and also in the page header area.
import type { CarStatus } from '../lib/api.ts';

const batteryTone = (percent: number): string => (percent < 20 ? 'low' : percent < 50 ? 'mid' : 'ok');

export function TelemetryCard({ car }: { car: CarStatus }) {
  const ends = car.engineEndsAtIso ? new Date(car.engineEndsAtIso) : null;
  return (
    <section className="car-card" aria-label="Vehicle status">
      <div className="car-card__row car-card__row--hero">
        <div>
          <div className="car-card__label">Battery</div>
          <div className="car-card__value">{car.batteryPercent}%</div>
        </div>
        <div className="car-meter" role="img" aria-label={`Battery ${car.batteryPercent} percent`}>
          <span className={`car-meter__fill car-meter__fill--${batteryTone(car.batteryPercent)}`} style={{ width: `${car.batteryPercent}%` }} />
        </div>
        <div>
          <div className="car-card__label">Cabin</div>
          <div className="car-card__value">{car.cabinTempC.toFixed(1)}°C</div>
        </div>
      </div>
      <dl className="car-card__grid">
        <div><dt>Doors</dt><dd data-state={car.doors}>{car.doors}</dd></div>
        <div><dt>Trunk</dt><dd data-state={car.trunk}>{car.trunk}</dd></div>
        <div><dt>Engine</dt><dd data-state={car.engine}>{car.engine === 'running' && ends ? `running until ${ends.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : car.engine}</dd></div>
        <div><dt>Climate</dt><dd>{car.climate.enabled ? `on, ${car.climate.targetTempC}°C` : 'off'}</dd></div>
      </dl>
      <div className="car-card__place">{car.location.label}</div>
    </section>
  );
}

/** Tolerant reader for a tool result: the model's tool output is JSON text. */
export function readCar(result: string | null): CarStatus | null {
  if (!result) return null;
  try {
    const data = JSON.parse(result) as Partial<CarStatus>;
    return typeof data.batteryPercent === 'number' && typeof data.cabinTempC === 'number' && data.climate && data.location
      ? (data as CarStatus)
      : null;
  } catch {
    return null;
  }
}
