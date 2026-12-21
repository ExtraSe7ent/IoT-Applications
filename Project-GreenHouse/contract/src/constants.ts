// Numbers both sides need. No imports, so the web can use them without shipping the validator.
export const ACTUATOR_IDS = ["pump", "ceilingLight"] as const;
export const ROLES = ["VIEWER", "OPERATOR", "ADMIN"] as const;
export const DAYS = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"] as const;

/** DHT11 range, §6 (Aosong V1.3). The module is generic and unbranded ("V128", P0 2026-12-19), so this is our chosen range. */
export const SENSOR_RANGE = {
  temperature: { min: -20, max: 60 },
  humidity: { min: 5, max: 95 },
} as const;

export const REPORT_PERIODS_S = [5, 10, 30, 60] as const;
export const LIMITS = {
  /** Hard cap on one pump run, kept in the firmware: the pump stops even if the server or the network fails. */
  runLimitS: { min: 5, max: 600 },
  /** Pump rest between two automatic runs; a person switching by hand never waits for it (decided 2026-12-19). */
  cooldownS: { min: 1, max: 120 },
  leaseS: { min: 10, max: 3615 },
  /** How often the server checks in on a device a person switched on; the admin's choice (decided 2026-12-20). */
  connectionCheckS: { min: 10, max: 3600 },
  /** Bursts: at least 1 s, no limit the user sees; one day only keeps the numbers sane. The run limit still caps a run. */
  burstS: { min: 1, max: 86_400 },
  restS: { min: 1, max: 86_400 },
} as const;

/** The smallest allowed distance between the two limits of a Threshold Rule. */
export const MIN_BAND = { HUMIDITY: 2, TEMPERATURE: 1 } as const;
/** A person's "on" lasts one check period plus this, so a check that arrives a little late never switches it off. */
export const CHECK_GRACE_S = 15;
export const BURST_DEFAULTS = { burstS: 15, restS: 300 } as const;
