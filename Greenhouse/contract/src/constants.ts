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
  runLimitS: { min: 5, max: 30 },
  cooldownS: { min: 5, max: 120 },
  leaseS: { min: 30, max: 300 },
  restS: { max: 3600 },
} as const;

/** The smallest allowed distance between the two limits of a Threshold Rule. */
export const MIN_BAND = { HUMIDITY: 2, TEMPERATURE: 1 } as const;
export const BURST_DEFAULTS = { burstS: 15, restS: 300 } as const;
