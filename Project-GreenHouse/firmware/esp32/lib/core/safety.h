// Safety: the Pump State machine and the Ceiling Light, with every limit the Node promises
// (CONTRACT §2.3, §2.4, §2.6). Pure: it never touches a pin. Callers ask it what the outputs
// should be and write them; times are millis() values (wrap-safe), epochMs is 0 until NTP has synced.
#pragma once
#include "types.h"

namespace gh {

struct NodeEvent {
  Level level = Level::INFO;
  const char* code = "";  // §2.5 code, a string literal
  char message[72] = {0};
  bool hasActuator = false;
  Actuator actuator = Actuator::PUMP;
  bool withActuators = false;  // the event changed an Actuator: carry the `actuators` snapshot
  bool quiet = false;          // switched by a Command that asked for no chime
};

class Safety {
 public:
  static constexpr uint32_t KICK_MS = 300;             // start at 100 % to overcome static friction (P0)
  static constexpr uint32_t FAULT_CLEAR_MS = 3000;     // FAULT -> STOPPED 3 s after the cause clears
  static constexpr size_t REMEMBERED_CMDS = 32;
  static constexpr size_t EVENT_SLOTS = 8;

  explicit Safety(const Settings& s = Settings());

  // One Command as read from `T/cmd`. `p.hasCmdId` must be true (nothing to acknowledge otherwise).
  Ack handle(const ParsedCommand& p, uint32_t nowMs, int64_t epochMs, bool sensorValid);

  static constexpr uint32_t FAILSAFE_AFTER_MS = 30000; // without the broker
  // Time-driven limits: Run Limit, Leases, FAULT, Failsafe. Call every loop.
  void tick(uint32_t nowMs, bool sensorValid, bool brokerUp = true);
  bool isFailsafe() const { return failsafe_; }

  // Output power in % to write to the pins now (the kick shows as 100).
  uint8_t pumpOutput(uint32_t nowMs) const;
  uint8_t lightOutput() const { return light_.power; }

  ActuatorsView view(uint32_t nowMs) const;
  const Settings& settings() const { return settings_; }
  bool hasPumpFault() const { return pump_.state == PumpState::FAULT; }

  bool takeSettingsChanged();  // true once after SET_CONFIG changed something (save it to flash)
  bool takeLocate();           // true once after an applied LOCATE
  bool popEvent(NodeEvent& out);

 private:
  struct Pump {
    PumpState state = PumpState::STOPPED;
    uint8_t power = 0;
    Source source = Source::NONE;
    uint32_t startedMs = 0;
    bool hasLease = false;
    uint32_t leaseEndMs = 0;
    bool cooling = false;
    uint32_t cooldownEndMs = 0;
    Reason faultReason = Reason::NONE;
    bool causeCleared = false;
    uint32_t clearedSinceMs = 0;
  };
  struct Light {
    uint8_t power = 0;
    Source source = Source::NONE;
    bool hasLease = false;
    uint32_t leaseEndMs = 0;
  };

  Ack setPump(const Command& c, uint32_t now, bool sensorValid);
  Ack setLight(const Command& c, uint32_t now);
  Ack setConfig(const Command& c);
  void stopPump(uint32_t now);
  void lightOff();
  bool coolingAt(uint32_t now) const;
  bool seen(const char* cmdId) const;
  void remember(const char* cmdId);
  NodeEvent& emit(Level level, const char* code, Actuator a, bool hasActuator, bool withActuators, const char* fmt, ...);

  Settings settings_;
  Pump pump_;
  Light light_;
  bool settingsChanged_ = false;
  bool locate_ = false;

  char cmdIds_[REMEMBERED_CMDS][CMD_ID_MAX + 1] = {};
  size_t cmdNext_ = 0;

  NodeEvent events_[EVENT_SLOTS];
  size_t evHead_ = 0, evCount_ = 0;
  bool failsafe_ = false;
  bool everConnected_ = false;
  bool brokerDown_ = true;
  uint32_t brokerDownSinceMs_ = 0;
};

}  // namespace gh
