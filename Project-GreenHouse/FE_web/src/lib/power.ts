// Pump power as people see it. The pump only turns from its minimum (60 % measured in P0), so the web
// shows 1–100 and sends min–100; the server, the contract and the firmware keep real power (decided 2026-12-19).
// The light has no minimum (min 1), so for it both scales are the same.

/** Real power for a number shown on the web; 0 stays off, and an "on" never becomes 0 (an admin may set the minimum to 0). */
export const toPower = (shown: number, min: number): number =>
  shown <= 0 ? 0 : Math.max(1, Math.round(min + ((Math.min(100, shown) - 1) * (100 - min)) / 99));

/**
 * Number to show for a real power. Several numbers give the same power (100 numbers onto 41 powers):
 * the one the person chose wins, then a multiple of 5 (so 25/50/75/100 stay lit), then the smallest.
 */
export function toShown(power: number, min: number, chosen?: number): number {
  if (power <= 0) return 0;
  if (chosen !== undefined && chosen > 0 && toPower(chosen, min) === power) return chosen;
  const same: number[] = [];
  for (let d = 1; d <= 100; d++) if (toPower(d, min) === power) same.push(d);
  if (same.length) return same.find((d) => d % 5 === 0) ?? same[0]!;
  for (let d = 1; d <= 100; d++) if (toPower(d, min) >= power) return d;
  return 100;
}

/** The pump's minimum as the Node reports it; 60 until it has said. */
export const pumpMinOf = (s: { nodeSettings: { pumpMinPower: number } | null } | null | undefined) => s?.nodeSettings?.pumpMinPower ?? 60;
