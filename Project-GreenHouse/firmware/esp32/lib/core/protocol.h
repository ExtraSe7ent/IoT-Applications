// Protocol: CONTRACT §2 messages in and out, with ArduinoJson. Pure; the same fixtures
// (contract/fixtures/*.json) are checked here and by the zod schemas on the TypeScript side.
#pragma once
#include "safety.h"
#include "types.h"

namespace gh {

// `T/cmd` payload -> Command, or the §2.4 reason to reject it with.
ParsedCommand parseCommand(const char* json, size_t len);

// What one live `T/telemetry` message carries (§2.2).
struct LiveReport {
  const char* bootId = "";
  uint32_t seq = 0, ageMs = 0, uptimeMs = 0;
  uint8_t reportPeriodS = 5;
  int rssi = 0;
  Sample sample;
  uint32_t sampleAgeMs = 0;
  ActuatorsView actuators;
  Settings settings;
  uint32_t pending = 0, dropped = 0;
  uint32_t maxLoopMs = 0, freeHeap = 0;
  bool sensorFault = false, pumpFault = false;
};

// One Reading kept during an outage and sent later (§2.2 Replay).
struct ReplayReport {
  const char* bootId = "";
  uint32_t seq = 0, ageMs = 0;
  Sample sample;
};

// Each writer returns the length written into `out`, or 0 if it did not fit.
size_t writeStatusOnline(char* out, size_t cap, const char* bootId, const char* firmware, const char* ip);
size_t writeStatusOffline(char* out, size_t cap);
size_t writeTelemetry(char* out, size_t cap, const LiveReport& r);
size_t writeReplay(char* out, size_t cap, const ReplayReport& r);
size_t writeAck(char* out, size_t cap, const char* cmdId, const Ack& ack, const ActuatorsView& a);
// `actuators` is null when the event does not change an Actuator.
size_t writeEvent(char* out, size_t cap, const char* bootId, const NodeEvent& e, uint32_t ageMs, const ActuatorsView* actuators);

}  // namespace gh
