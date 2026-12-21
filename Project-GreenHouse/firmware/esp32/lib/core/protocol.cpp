#include "protocol.h"

#include <math.h>
#include <string.h>
#include <ArduinoJson.h>

namespace gh {

// ---------------------------------------------------------------- Reading a Command

namespace {

bool intIn(JsonVariantConst v, long lo, long hi, long& out) {
  if (!v.is<long>()) return false;  // false for 60.5, "60", true, null
  out = v.as<long>();
  return out >= lo && out <= hi;
}

bool readSource(JsonVariantConst v, Source& out) {
  const char* s = v.as<const char*>();
  if (s == nullptr) return false;
  if (strcmp(s, "MANUAL") == 0) out = Source::MANUAL;
  else if (strcmp(s, "RULE") == 0) out = Source::RULE;
  else if (strcmp(s, "SCHEDULE") == 0) out = Source::SCHEDULE;
  else return false;
  return true;
}

Reason readSetActuator(JsonObjectConst o, Command& c) {
  const char* actuator = o["actuator"].as<const char*>();
  if (actuator == nullptr || o["power"].isNull() || o["source"].isNull()) return Reason::MALFORMED;
  if (strcmp(actuator, "pump") == 0) c.actuator = Actuator::PUMP;
  else if (strcmp(actuator, "ceilingLight") == 0) c.actuator = Actuator::LIGHT;
  else return Reason::UNKNOWN_ACTUATOR;
  long n;
  if (!intIn(o["power"], 0, 100, n)) return Reason::INVALID_VALUE;
  c.power = static_cast<uint8_t>(n);
  if (!readSource(o["source"], c.source)) return Reason::MALFORMED;
  if (!o["leaseS"].isNull()) {
    if (!intIn(o["leaseS"], 10, 3615, n)) return Reason::INVALID_VALUE;
    c.leaseS = static_cast<uint16_t>(n);
  }
  if (!o["quiet"].isNull()) {
    if (!o["quiet"].is<bool>()) return Reason::INVALID_VALUE;
    c.quiet = o["quiet"].as<bool>();
  }
  if (!o["renew"].isNull()) {
    if (!o["renew"].is<bool>()) return Reason::INVALID_VALUE;
    c.renew = o["renew"].as<bool>();
  }
  // Every "on" carries a Lease, a person's too (2026-12-20), so nothing runs on once the server is gone.
  if (c.power > 0 && c.leaseS == 0) return Reason::LEASE_REQUIRED;
  return Reason::NONE;
}

Reason readSetConfig(JsonObjectConst o, Command& c) {
  long n;
  if (!o["runLimitS"].isNull()) {
    if (!intIn(o["runLimitS"], 5, 600, n)) return Reason::INVALID_VALUE;
    c.hasRunLimitS = true;
    c.config.runLimitS = static_cast<uint16_t>(n);
  }
  if (!o["cooldownS"].isNull()) {
    if (!intIn(o["cooldownS"], 1, 120, n)) return Reason::INVALID_VALUE;
    c.hasCooldownS = true;
    c.config.cooldownS = static_cast<uint8_t>(n);
  }
  if (!o["pumpMinPower"].isNull()) {
    if (!intIn(o["pumpMinPower"], 0, 100, n)) return Reason::INVALID_VALUE;
    c.hasPumpMinPower = true;
    c.config.pumpMinPower = static_cast<uint8_t>(n);
  }
  if (!o["chimesEnabled"].isNull()) {
    if (!o["chimesEnabled"].is<bool>()) return Reason::INVALID_VALUE;
    c.hasChimesEnabled = true;
    c.config.chimesEnabled = o["chimesEnabled"].as<bool>();
  }
  if (!o["reportPeriodS"].isNull()) {
    if (!intIn(o["reportPeriodS"], 5, 60, n) || !isValidReportPeriod(static_cast<int>(n))) return Reason::INVALID_VALUE;
    c.hasReportPeriodS = true;
    c.config.reportPeriodS = static_cast<uint8_t>(n);
  }
  return Reason::NONE;
}

}  // namespace

ParsedCommand parseCommand(const char* json, size_t len) {
  ParsedCommand p;
  JsonDocument doc;
  if (deserializeJson(doc, json, len) || !doc.is<JsonObjectConst>()) return p;
  JsonObjectConst o = doc.as<JsonObjectConst>();

  const char* id = o["cmdId"].as<const char*>();
  if (id == nullptr || id[0] == '\0' || strlen(id) > CMD_ID_MAX) return p;
  strncpy(p.cmd.cmdId, id, CMD_ID_MAX);
  p.hasCmdId = true;

  Command& c = p.cmd;
  const char* type = o["type"].as<const char*>();
  if (o["v"].as<long>() != 1 || !o["v"].is<long>() || !o["expiresAt"].is<int64_t>() || o["expiresAt"].as<int64_t>() < 0 || type == nullptr) {
    p.error = Reason::MALFORMED;
    return p;
  }
  c.expiresAt = o["expiresAt"].as<int64_t>();

  if (strcmp(type, "SET_ACTUATOR") == 0) {
    c.type = CmdType::SET_ACTUATOR;
    p.error = readSetActuator(o, c);
  } else if (strcmp(type, "STOP_ALL") == 0) {
    c.type = CmdType::STOP_ALL;
    if (!readSource(o["source"], c.source)) p.error = Reason::MALFORMED;
  } else if (strcmp(type, "SET_CONFIG") == 0) {
    c.type = CmdType::SET_CONFIG;
    p.error = readSetConfig(o, c);
  } else if (strcmp(type, "LOCATE") == 0) {
    c.type = CmdType::LOCATE;
  } else {
    p.error = Reason::UNKNOWN_COMMAND;
  }
  return p;
}

// ---------------------------------------------------------------- Writing messages

namespace {

// One decimal, as the DHT11 reports it; avoids 23.399999 from a float.
double oneDecimal(float v) { return round(static_cast<double>(v) * 10.0) / 10.0; }

void putSource(JsonObject o, Source s) {
  const char* t = toString(s);
  if (t) o["source"] = t;
  else o["source"] = nullptr;
}

void putLease(JsonObject o, int32_t ms) {
  if (ms >= 0) o["leaseRemainingMs"] = ms;
  else o["leaseRemainingMs"] = nullptr;
}

void putActuators(JsonObject root, const ActuatorsView& a) {
  JsonObject act = root["actuators"].to<JsonObject>();
  JsonObject pump = act["pump"].to<JsonObject>();
  pump["power"] = a.pump.power;
  pump["isOn"] = a.pump.isOn;
  putSource(pump, a.pump.source);
  pump["state"] = toString(a.pump.state);
  pump["runRemainingMs"] = a.pump.runRemainingMs;
  pump["cooldownRemainingMs"] = a.pump.cooldownRemainingMs;
  putLease(pump, a.pump.leaseRemainingMs);
  const char* fault = toString(a.pump.faultReason);
  if (fault) pump["faultReason"] = fault;
  else pump["faultReason"] = nullptr;

  JsonObject light = act["ceilingLight"].to<JsonObject>();
  light["power"] = a.light.power;
  light["isOn"] = a.light.isOn;
  putSource(light, a.light.source);
  putLease(light, a.light.leaseRemainingMs);
}

void putSensorValues(JsonObject sensor, const Sample& s) {
  if (s.hasValues) {
    sensor["temperature"] = oneDecimal(s.temperature);
    sensor["humidity"] = oneDecimal(s.humidity);
  } else {
    sensor["temperature"] = nullptr;
    sensor["humidity"] = nullptr;
  }
  const char* e = toString(s.error);
  if (e) sensor["error"] = e;
  else sensor["error"] = nullptr;
}

size_t finish(const JsonDocument& doc, char* out, size_t cap) {
  if (doc.overflowed() || measureJson(doc) >= cap) return 0;
  return serializeJson(doc, out, cap);
}

}  // namespace

size_t writeStatusOnline(char* out, size_t cap, const char* bootId, const char* firmware, const char* ip) {
  JsonDocument doc;
  doc["v"] = 1;
  doc["state"] = "ONLINE";
  doc["bootId"] = bootId;
  doc["firmware"] = firmware;
  doc["ip"] = ip;
  return finish(doc, out, cap);
}

size_t writeStatusOffline(char* out, size_t cap) {
  JsonDocument doc;
  doc["v"] = 1;
  doc["state"] = "OFFLINE";
  return finish(doc, out, cap);
}

size_t writeTelemetry(char* out, size_t cap, const LiveReport& r) {
  JsonDocument doc;
  doc["v"] = 1;
  doc["bootId"] = r.bootId;
  doc["seq"] = r.seq;
  doc["ageMs"] = r.ageMs;
  doc["uptimeMs"] = r.uptimeMs;
  doc["reportPeriodS"] = r.reportPeriodS;
  doc["rssi"] = r.rssi;
  JsonObject sensor = doc["sensor"].to<JsonObject>();
  putSensorValues(sensor, r.sample);
  sensor["sampleAgeMs"] = r.sampleAgeMs;
  if (r.sample.wetPercent >= 0) sensor["rain"]["wetPercent"] = r.sample.wetPercent;
  else sensor["rain"] = nullptr;
  putActuators(doc.as<JsonObject>(), r.actuators);
  JsonObject settings = doc["settings"].to<JsonObject>();
  settings["runLimitS"] = r.settings.runLimitS;
  settings["cooldownS"] = r.settings.cooldownS;
  settings["pumpMinPower"] = r.settings.pumpMinPower;
  settings["chimesEnabled"] = r.settings.chimesEnabled;
  doc["buffer"]["pending"] = r.pending;
  doc["buffer"]["dropped"] = r.dropped;
  doc["diag"]["maxLoopMs"] = r.maxLoopMs;
  doc["diag"]["freeHeap"] = r.freeHeap;
  JsonArray alerts = doc["alerts"].to<JsonArray>();
  if (r.sensorFault) alerts.add("SENSOR_FAULT");
  if (r.pumpFault) alerts.add("PUMP_FAULT");
  return finish(doc, out, cap);
}

size_t writeReplay(char* out, size_t cap, const ReplayReport& r) {
  JsonDocument doc;
  doc["v"] = 1;
  doc["bootId"] = r.bootId;
  doc["seq"] = r.seq;
  doc["ageMs"] = r.ageMs;
  doc["replay"] = true;
  putSensorValues(doc["sensor"].to<JsonObject>(), r.sample);
  return finish(doc, out, cap);
}

size_t writeAck(char* out, size_t cap, const char* cmdId, const Ack& ack, const ActuatorsView& a) {
  JsonDocument doc;
  doc["v"] = 1;
  doc["cmdId"] = cmdId;
  doc["status"] = toString(ack.status);
  const char* reason = toString(ack.reason);
  if (reason) doc["reason"] = reason;
  else doc["reason"] = nullptr;
  if (ack.remainingMs >= 0) doc["details"]["remainingMs"] = ack.remainingMs;
  else doc["details"] = nullptr;
  putActuators(doc.as<JsonObject>(), a);
  return finish(doc, out, cap);
}

size_t writeEvent(char* out, size_t cap, const char* bootId, const NodeEvent& e, uint32_t ageMs, const ActuatorsView* actuators) {
  JsonDocument doc;
  doc["v"] = 1;
  doc["bootId"] = bootId;
  doc["level"] = toString(e.level);
  doc["code"] = e.code;
  doc["message"] = e.message;
  if (e.hasActuator) doc["actuator"] = toString(e.actuator);
  doc["ageMs"] = ageMs;
  if (actuators) putActuators(doc.as<JsonObject>(), *actuators);
  return finish(doc, out, cap);
}

}  // namespace gh
