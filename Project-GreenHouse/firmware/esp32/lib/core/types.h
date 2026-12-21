// Shared vocabulary of the firmware (CONTRACT.md §1–2). Pure C++: builds on the board and on the Mac.
#pragma once
#include <stdint.h>
#include <stddef.h>

namespace gh {

enum class Actuator : uint8_t { PUMP, LIGHT };
enum class Source : uint8_t { NONE, MANUAL, RULE, SCHEDULE };
enum class PumpState : uint8_t { STOPPED, RUNNING, FAULT };
enum class SensorError : uint8_t { NONE, I2C_TIMEOUT, SENSOR_ERROR, OUT_OF_RANGE };
enum class CmdType : uint8_t { SET_ACTUATOR, STOP_ALL, SET_CONFIG, LOCATE };
enum class AckStatus : uint8_t { APPLIED, REJECTED, DUPLICATE };
enum class Level : uint8_t { INFO, WARN, ERROR };

// §2.4 reasons. NONE = no reason (APPLIED / DUPLICATE).
enum class Reason : uint8_t {
  NONE, COOLDOWN, FAULT, SENSOR_INVALID, LEASE_REQUIRED, EXPIRED, INVALID_VALUE,
  UNKNOWN_ACTUATOR, UNKNOWN_COMMAND, MALFORMED, LEASE_ENDED,
};

constexpr size_t CMD_ID_MAX = 64;  // ack schema: 1–64 characters

// Node settings (§2.3 SET_CONFIG). Saved to flash; defaults measured in P0.
struct Settings {
  uint16_t runLimitS = 15;    // 5–600: no single pump run lasts longer, whoever started it
  uint8_t cooldownS = 10;     // 1–120: rest before an automatic start; a person never waits for it
  uint8_t pumpMinPower = 60;  // 0–100; 60 % is the lowest the real pump keeps turning at (P0)
  bool chimesEnabled = true;
  uint8_t reportPeriodS = 5;  // 5, 10, 30 or 60
};

bool isValidReportPeriod(int s);
// Puts every field back to its default when it is out of range (flash written by an older build).
Settings sanitized(Settings s);

struct Command {
  char cmdId[CMD_ID_MAX + 1] = {0};
  CmdType type = CmdType::LOCATE;
  int64_t expiresAt = 0;  // epoch ms
  // SET_ACTUATOR, STOP_ALL
  Actuator actuator = Actuator::PUMP;
  uint8_t power = 0;
  Source source = Source::MANUAL;
  uint16_t leaseS = 0;  // 0 = no lease
  bool quiet = false;   // the Rule that sent it wants no on/off chime
  bool renew = false;   // the server renewing its Lease: applied only while the device is still on
  // SET_CONFIG: only the fields that are present
  bool hasRunLimitS = false, hasCooldownS = false, hasPumpMinPower = false, hasChimesEnabled = false, hasReportPeriodS = false;
  Settings config;
};

// Result of reading one MQTT `cmd` payload.
struct ParsedCommand {
  bool hasCmdId = false;      // false: nothing can be acknowledged, the message is dropped
  Reason error = Reason::NONE;  // NONE: `cmd` is usable
  Command cmd;
};

struct Ack {
  AckStatus status = AckStatus::APPLIED;
  Reason reason = Reason::NONE;
  int32_t remainingMs = -1;  // details.remainingMs, -1 = no details
};

// What one Actuator looks like in telemetry, acks and events (§2.2 `actuators`).
struct PumpView {
  uint8_t power = 0;
  bool isOn = false;
  Source source = Source::NONE;
  PumpState state = PumpState::STOPPED;
  uint32_t runRemainingMs = 0, cooldownRemainingMs = 0;
  int32_t leaseRemainingMs = -1;  // -1 = null
  Reason faultReason = Reason::NONE;  // NONE = null
};
struct LightView {
  uint8_t power = 0;
  bool isOn = false;
  Source source = Source::NONE;
  int32_t leaseRemainingMs = -1;
};
struct ActuatorsView {
  PumpView pump;
  LightView light;
};

// One sample from the Uno, already decoded.
struct Sample {
  bool hasValues = false;  // false when the error is I2C_TIMEOUT or SENSOR_ERROR
  float temperature = 0, humidity = 0;
  SensorError error = SensorError::I2C_TIMEOUT;
  int8_t wetPercent = -1;  // -1 = no rain reading
};

const char* toString(Source s);       // "MANUAL", … ; NONE -> nullptr
const char* toString(PumpState s);
const char* toString(SensorError e);  // NONE -> nullptr
const char* toString(AckStatus s);
const char* toString(Reason r);       // NONE -> nullptr
const char* toString(Level l);
const char* toString(Actuator a);     // "pump", "ceilingLight"

}  // namespace gh
