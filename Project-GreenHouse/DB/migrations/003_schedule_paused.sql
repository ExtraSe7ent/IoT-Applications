-- 2026-12-21: a Schedule can be paused by the server like a Threshold Rule:
-- NO_EFFECT (a pump Schedule's Bursts did not raise the humidity) or NO_HEAT (the light did not warm the greenhouse).
ALTER TABLE schedules ADD COLUMN paused_reason TEXT;
