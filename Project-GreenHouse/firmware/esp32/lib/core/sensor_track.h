// The latest sample from the Uno and whether it may be trusted (CONTRACT §2.2, §2.6).
// Pump safety uses `valid()` at once; the SENSOR_FAULT alert and its events wait for two samples
// in a row, so one bad read does not flood the event log.
#pragma once
#include "types.h"

namespace gh {

class SensorTrack {
 public:
  static constexpr uint32_t SAMPLE_EVERY_MS = 2500;
  static constexpr uint32_t MAX_AGE_MS = 3 * SAMPLE_EVERY_MS;  // older than this counts as invalid
  static constexpr uint8_t CONFIRM = 2;

  enum class Change : uint8_t { NONE, FAULT, RECOVERED };

  // Record one read attempt. Returns a change of the alert, if any.
  Change update(const Sample& s, uint32_t nowMs);

  bool hasSample() const { return has_; }
  const Sample& latest() const { return sample_; }
  uint32_t ageMs(uint32_t nowMs) const { return has_ ? nowMs - at_ : 0; }
  // Safe to run the Pump on: a recent sample with no error at all (OUT_OF_RANGE included).
  bool valid(uint32_t nowMs) const;
  bool alert() const { return alert_; }

 private:
  Sample sample_;
  bool has_ = false;
  uint32_t at_ = 0;
  bool alert_ = false;
  uint8_t badRun_ = 0, goodRun_ = 0;
};

}  // namespace gh
