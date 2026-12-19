#include "sensor_track.h"

namespace gh {

SensorTrack::Change SensorTrack::update(const Sample& s, uint32_t now) {
  sample_ = s;
  has_ = true;
  at_ = now;
  if (s.error != SensorError::NONE) {
    goodRun_ = 0;
    if (badRun_ < CONFIRM) badRun_++;
    if (!alert_ && badRun_ >= CONFIRM) {
      alert_ = true;
      return Change::FAULT;
    }
  } else {
    badRun_ = 0;
    if (goodRun_ < CONFIRM) goodRun_++;
    if (alert_ && goodRun_ >= CONFIRM) {
      alert_ = false;
      return Change::RECOVERED;
    }
  }
  return Change::NONE;
}

bool SensorTrack::valid(uint32_t now) const {
  return has_ && sample_.error == SensorError::NONE && now - at_ <= MAX_AGE_MS;
}

}  // namespace gh
