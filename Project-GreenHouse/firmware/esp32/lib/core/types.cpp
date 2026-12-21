#include "types.h"

namespace gh {

bool isValidReportPeriod(int s) { return s == 5 || s == 10 || s == 30 || s == 60; }

Settings sanitized(Settings s) {
  const Settings d;
  if (s.runLimitS < 5 || s.runLimitS > 600) s.runLimitS = d.runLimitS;
  if (s.cooldownS < 1 || s.cooldownS > 120) s.cooldownS = d.cooldownS;
  if (s.pumpMinPower > 100) s.pumpMinPower = d.pumpMinPower;
  if (!isValidReportPeriod(s.reportPeriodS)) s.reportPeriodS = d.reportPeriodS;
  return s;
}

const char* toString(Source s) {
  switch (s) {
    case Source::MANUAL: return "MANUAL";
    case Source::RULE: return "RULE";
    case Source::SCHEDULE: return "SCHEDULE";
    default: return nullptr;
  }
}

const char* toString(PumpState s) {
  switch (s) {
    case PumpState::RUNNING: return "RUNNING";
    case PumpState::FAULT: return "FAULT";
    default: return "STOPPED";
  }
}

const char* toString(SensorError e) {
  switch (e) {
    case SensorError::I2C_TIMEOUT: return "I2C_TIMEOUT";
    case SensorError::SENSOR_ERROR: return "SENSOR_ERROR";
    case SensorError::OUT_OF_RANGE: return "OUT_OF_RANGE";
    default: return nullptr;
  }
}

const char* toString(AckStatus s) {
  switch (s) {
    case AckStatus::REJECTED: return "REJECTED";
    case AckStatus::DUPLICATE: return "DUPLICATE";
    default: return "APPLIED";
  }
}

const char* toString(Reason r) {
  switch (r) {
    case Reason::COOLDOWN: return "COOLDOWN";
    case Reason::FAULT: return "FAULT";
    case Reason::SENSOR_INVALID: return "SENSOR_INVALID";
    case Reason::LEASE_REQUIRED: return "LEASE_REQUIRED";
    case Reason::LEASE_ENDED: return "LEASE_ENDED";
    case Reason::EXPIRED: return "EXPIRED";
    case Reason::INVALID_VALUE: return "INVALID_VALUE";
    case Reason::UNKNOWN_ACTUATOR: return "UNKNOWN_ACTUATOR";
    case Reason::UNKNOWN_COMMAND: return "UNKNOWN_COMMAND";
    case Reason::MALFORMED: return "MALFORMED";
    default: return nullptr;
  }
}

const char* toString(Level l) {
  switch (l) {
    case Level::WARN: return "WARN";
    case Level::ERROR: return "ERROR";
    default: return "INFO";
  }
}

const char* toString(Actuator a) { return a == Actuator::PUMP ? "pump" : "ceilingLight"; }

}  // namespace gh
