#include "safety.h"

#include <stdarg.h>
#include <stdio.h>
#include <string.h>

namespace gh {

namespace {
// Wrap-safe "has `end` been reached at `now`" for millis() values less than 24 days apart.
bool reached(uint32_t now, uint32_t end) { return static_cast<int32_t>(now - end) >= 0; }
uint32_t remaining(uint32_t now, uint32_t end) { return reached(now, end) ? 0 : end - now; }

const char* sourceText(Source s) {
  const char* t = toString(s);
  return t ? t : "-";
}
}  // namespace

Safety::Safety(const Settings& s) : settings_(sanitized(s)) {}

// ---------------------------------------------------------------- Commands

Ack Safety::handle(const ParsedCommand& p, uint32_t now, int64_t epochMs, bool sensorValid) {
  const Command& c = p.cmd;
  if (seen(c.cmdId)) return Ack{AckStatus::DUPLICATE, Reason::NONE, -1};
  remember(c.cmdId);
  if (p.error != Reason::NONE) return Ack{AckStatus::REJECTED, p.error, -1};
  if (epochMs > 0 && epochMs > c.expiresAt) return Ack{AckStatus::REJECTED, Reason::EXPIRED, -1};

  switch (c.type) {
    case CmdType::SET_ACTUATOR:
      return c.actuator == Actuator::PUMP ? setPump(c, now, sensorValid) : setLight(c, now);
    case CmdType::STOP_ALL: {
      Command off = c;
      off.power = 0;
      setPump(off, now, sensorValid);
      setLight(off, now);
      return Ack{};
    }
    case CmdType::SET_CONFIG:
      return setConfig(c);
    case CmdType::LOCATE:
      locate_ = true;
      return Ack{};
  }
  return Ack{AckStatus::REJECTED, Reason::UNKNOWN_COMMAND, -1};
}

Ack Safety::setPump(const Command& c, uint32_t now, bool sensorValid) {
  if (c.power == 0) {
    if (pump_.state == PumpState::RUNNING) {
      stopPump(now);
      emit(Level::INFO, "ACTUATOR_CHANGED", Actuator::PUMP, true, true, "pump off (%s)", sourceText(c.source)).quiet = c.quiet;
    }
    return Ack{};  // already off, or FAULT (which keeps it off anyway)
  }
  if (pump_.state == PumpState::FAULT) return Ack{AckStatus::REJECTED, Reason::FAULT, -1};
  // A renewal keeps a running pump going; it never starts one whose Lease already ended (the connection was lost meanwhile).
  if (c.renew && pump_.state != PumpState::RUNNING) return Ack{AckStatus::REJECTED, Reason::LEASE_ENDED, -1};
  if (!sensorValid) return Ack{AckStatus::REJECTED, Reason::SENSOR_INVALID, -1};
  // Only the Rules wait for the Cooldown; a person may start the pump again at once (decided 2026-12-19).
  if (pump_.state == PumpState::STOPPED && c.source != Source::MANUAL && coolingAt(now)) {
    return Ack{AckStatus::REJECTED, Reason::COOLDOWN, static_cast<int32_t>(remaining(now, pump_.cooldownEndMs))};
  }

  // Last guard: the web and the server never send 1 .. min-1, but if they did, the pump would stall.
  const uint8_t power = c.power < settings_.pumpMinPower ? settings_.pumpMinPower : c.power;
  const bool starting = pump_.state == PumpState::STOPPED;
  if (starting) {
    pump_.state = PumpState::RUNNING;
    pump_.startedMs = now;  // the Run Limit clock (Rules and Schedules only); never restarted by a new power or a renewal
    pump_.cooling = false;
  }
  pump_.power = power;
  pump_.source = c.source;
  // Any "on" may carry a Lease; a person's run has one too since 2026-12-20, renewed by the server while it stays on.
  pump_.hasLease = c.leaseS > 0;
  pump_.leaseEndMs = now + c.leaseS * 1000u;
  if (starting) emit(Level::INFO, "ACTUATOR_CHANGED", Actuator::PUMP, true, true, "pump on %d %% (%s)", power, sourceText(c.source)).quiet = c.quiet;
  return Ack{};
}

Ack Safety::setLight(const Command& c, uint32_t now) {
  const bool wasOn = light_.power > 0;
  if (c.power == 0) {
    lightOff();
    if (wasOn) emit(Level::INFO, "ACTUATOR_CHANGED", Actuator::LIGHT, true, true, "ceiling light off (%s)", sourceText(c.source)).quiet = c.quiet;
    return Ack{};
  }
  if (c.renew && !wasOn) return Ack{AckStatus::REJECTED, Reason::LEASE_ENDED, -1};
  light_.power = c.power;
  light_.source = c.source;
  light_.hasLease = c.leaseS > 0;
  light_.leaseEndMs = now + c.leaseS * 1000u;
  if (!wasOn) emit(Level::INFO, "ACTUATOR_CHANGED", Actuator::LIGHT, true, true, "ceiling light on %d %% (%s)", c.power, sourceText(c.source)).quiet = c.quiet;
  return Ack{};
}

Ack Safety::setConfig(const Command& c) {
  Settings next = settings_;
  if (c.hasRunLimitS) next.runLimitS = c.config.runLimitS;
  if (c.hasCooldownS) next.cooldownS = c.config.cooldownS;
  if (c.hasPumpMinPower) next.pumpMinPower = c.config.pumpMinPower;
  if (c.hasChimesEnabled) next.chimesEnabled = c.config.chimesEnabled;
  if (c.hasReportPeriodS) next.reportPeriodS = c.config.reportPeriodS;
  next = sanitized(next);
  const bool changed = next.runLimitS != settings_.runLimitS || next.cooldownS != settings_.cooldownS ||
                       next.pumpMinPower != settings_.pumpMinPower || next.chimesEnabled != settings_.chimesEnabled ||
                       next.reportPeriodS != settings_.reportPeriodS;
  if (changed) {
    settings_ = next;
    settingsChanged_ = true;
    emit(Level::INFO, "SETTINGS_CHANGED", Actuator::PUMP, false, false, "run %ds, rest %ds, min %d%%, report %ds, chimes %s",
         next.runLimitS, next.cooldownS, next.pumpMinPower, next.reportPeriodS, next.chimesEnabled ? "on" : "off");
  }
  return Ack{};
}

// ---------------------------------------------------------------- Time

void Safety::tick(uint32_t now, bool sensorValid, bool brokerUp) {
  // A finished Cooldown is forgotten at once: reached() only holds for 24 days, after which it would read as cooling again.
  if (pump_.cooling && reached(now, pump_.cooldownEndMs)) pump_.cooling = false;
  // Pump
  if (pump_.state == PumpState::RUNNING) {
    if (!sensorValid) {
      pump_.state = PumpState::FAULT;
      pump_.power = 0;
      pump_.source = Source::NONE;
      pump_.hasLease = false;
      pump_.faultReason = Reason::SENSOR_INVALID;
      pump_.causeCleared = false;
      emit(Level::ERROR, "PUMP_FAULT", Actuator::PUMP, true, true, "pump stopped: no valid reading");
    } else if (pump_.source != Source::MANUAL && reached(now, pump_.startedMs + settings_.runLimitS * 1000u)) {
      stopPump(now);
      emit(Level::WARN, "PUMP_RUN_LIMIT", Actuator::PUMP, true, true, "pump stopped after %d s", settings_.runLimitS);
    } else if (pump_.hasLease && reached(now, pump_.leaseEndMs)) {
      stopPump(now);
      emit(Level::WARN, "LEASE_EXPIRED", Actuator::PUMP, true, true, "pump lease ended without renewal");
    }
  } else if (pump_.state == PumpState::FAULT) {
    if (!sensorValid) {
      pump_.causeCleared = false;
    } else if (!pump_.causeCleared) {
      pump_.causeCleared = true;
      pump_.clearedSinceMs = now;
    } else if (now - pump_.clearedSinceMs >= FAULT_CLEAR_MS) {
      pump_.state = PumpState::STOPPED;
      pump_.faultReason = Reason::NONE;
      pump_.cooling = true;
      pump_.cooldownEndMs = now + settings_.cooldownS * 1000u;
      emit(Level::INFO, "PUMP_FAULT_CLEARED", Actuator::PUMP, true, true, "pump fault cleared, resting %d s", settings_.cooldownS);
    }
  }

  // Light
  if (light_.power > 0 && light_.hasLease && reached(now, light_.leaseEndMs)) {
    lightOff();
    emit(Level::WARN, "LEASE_EXPIRED", Actuator::LIGHT, true, true, "ceiling light lease ended without renewal");
  }

  // Failsafe: the Node knows at once it has lost the broker, so automatic outputs go off after 30 s, a limit the Node
  // keeps itself whatever the server sent. A person's outputs end with their Lease; with the broker up but the server
  // gone, the Leases (check period + 15 s) are what switch everything off.
  if (brokerUp) {
    everConnected_ = true;
    brokerDown_ = false;
    if (failsafe_) {
      failsafe_ = false;
      emit(Level::INFO, "FAILSAFE_CLEARED", Actuator::PUMP, false, false, "broker back");
    }
  } else {
    if (!brokerDown_) {
      brokerDown_ = true;
      brokerDownSinceMs_ = now;
    }
    if (everConnected_ && !failsafe_ && now - brokerDownSinceMs_ >= FAILSAFE_AFTER_MS) {
      failsafe_ = true;
      if (pump_.state == PumpState::RUNNING && pump_.source != Source::MANUAL) stopPump(now);
      if (light_.power > 0 && light_.source != Source::MANUAL) lightOff();
      emit(Level::WARN, "FAILSAFE_ENTERED", Actuator::PUMP, false, true, "no broker for 30 s: automatic outputs off");
    }
  }
}

uint8_t Safety::pumpOutput(uint32_t now) const {
  if (pump_.state != PumpState::RUNNING) return 0;
  return now - pump_.startedMs < KICK_MS ? 100 : pump_.power;
}

ActuatorsView Safety::view(uint32_t now) const {
  ActuatorsView v;
  v.pump.state = pump_.state;
  v.pump.faultReason = pump_.faultReason;
  if (pump_.state == PumpState::RUNNING) {
    v.pump.power = pump_.power;
    v.pump.isOn = true;
    v.pump.source = pump_.source;
    if (pump_.source != Source::MANUAL) v.pump.runRemainingMs = remaining(now, pump_.startedMs + settings_.runLimitS * 1000u);
    if (pump_.hasLease) v.pump.leaseRemainingMs = static_cast<int32_t>(remaining(now, pump_.leaseEndMs));
  }
  if (pump_.state == PumpState::STOPPED && coolingAt(now)) v.pump.cooldownRemainingMs = remaining(now, pump_.cooldownEndMs);
  v.light.power = light_.power;
  v.light.isOn = light_.power > 0;
  v.light.source = light_.power > 0 ? light_.source : Source::NONE;
  if (light_.power > 0 && light_.hasLease) v.light.leaseRemainingMs = static_cast<int32_t>(remaining(now, light_.leaseEndMs));
  return v;
}

// ---------------------------------------------------------------- Helpers

void Safety::stopPump(uint32_t now) {
  pump_.state = PumpState::STOPPED;
  pump_.power = 0;
  pump_.source = Source::NONE;
  pump_.hasLease = false;
  pump_.cooling = true;
  pump_.cooldownEndMs = now + settings_.cooldownS * 1000u;
}

void Safety::lightOff() { light_ = Light{}; }

bool Safety::coolingAt(uint32_t now) const { return pump_.cooling && !reached(now, pump_.cooldownEndMs); }

bool Safety::seen(const char* cmdId) const {
  for (const auto& id : cmdIds_) {
    if (id[0] != '\0' && strcmp(id, cmdId) == 0) return true;
  }
  return false;
}

void Safety::remember(const char* cmdId) {
  strncpy(cmdIds_[cmdNext_], cmdId, CMD_ID_MAX);
  cmdIds_[cmdNext_][CMD_ID_MAX] = '\0';
  cmdNext_ = (cmdNext_ + 1) % REMEMBERED_CMDS;
}

bool Safety::takeSettingsChanged() {
  const bool was = settingsChanged_;
  settingsChanged_ = false;
  return was;
}

bool Safety::takeLocate() {
  const bool was = locate_;
  locate_ = false;
  return was;
}

NodeEvent& Safety::emit(Level level, const char* code, Actuator a, bool hasActuator, bool withActuators, const char* fmt, ...) {
  // When full the oldest event is dropped; the caller drains every loop, so this only happens in a burst.
  if (evCount_ == EVENT_SLOTS) {
    evHead_ = (evHead_ + 1) % EVENT_SLOTS;
    evCount_--;
  }
  NodeEvent& e = events_[(evHead_ + evCount_) % EVENT_SLOTS];
  e = NodeEvent{};
  e.level = level;
  e.code = code;
  e.actuator = a;
  e.hasActuator = hasActuator;
  e.withActuators = withActuators;
  va_list args;
  va_start(args, fmt);
  vsnprintf(e.message, sizeof e.message, fmt, args);
  va_end(args);
  evCount_++;
  return e;
}

bool Safety::popEvent(NodeEvent& out) {
  if (evCount_ == 0) return false;
  out = events_[evHead_];
  evHead_ = (evHead_ + 1) % EVENT_SLOTS;
  evCount_--;
  return true;
}

}  // namespace gh
