#include "feedback.h"

#include <stdio.h>
#include <string.h>

namespace gh {

// ---------------------------------------------------------------- Chimes

namespace {
// Notes (Hz): C5 523, E5 659, G5 784, C6 1047.
const Tone ON_TONES[] = {{523, 120}, {0, 40}, {784, 160}};             // two rising
const Tone OFF_TONES[] = {{784, 120}, {0, 40}, {523, 160}};            // two falling
const Tone REJECTED_TONES[] = {{220, 150}, {0, 60}, {196, 250}};       // two low
const Tone ALERT_TONES[] = {                                            // three short beeps, three times
    {2000, 80}, {0, 80}, {2000, 80}, {0, 80}, {2000, 80}, {0, 400},
    {2000, 80}, {0, 80}, {2000, 80}, {0, 80}, {2000, 80}, {0, 400},
    {2000, 80}, {0, 80}, {2000, 80}, {0, 80}, {2000, 80}, {0, 400}};
const Tone BOOT_TONES[] = {{523, 100}, {659, 100}, {784, 100}, {1047, 180}};  // short tune
const Tone LOCATE_TONES[] = {{784, 150}, {0, 50}, {1047, 150}, {0, 50}, {659, 150}, {0, 250}};  // 800 ms, repeated

template <size_t N>
uint32_t lengthOf(const Tone (&t)[N]) {
  uint32_t ms = 0;
  for (const Tone& x : t) ms += x.ms;
  return ms;
}
}  // namespace

void Chimes::play(Chime c, uint32_t now) {
  startedMs_ = now;
  loopMs_ = 0;
  switch (c) {
    case Chime::ON: tones_ = ON_TONES; count_ = 3; totalMs_ = lengthOf(ON_TONES); break;
    case Chime::OFF: tones_ = OFF_TONES; count_ = 3; totalMs_ = lengthOf(OFF_TONES); break;
    case Chime::REJECTED: tones_ = REJECTED_TONES; count_ = 3; totalMs_ = lengthOf(REJECTED_TONES); break;
    case Chime::ALERT: tones_ = ALERT_TONES; count_ = 18; totalMs_ = lengthOf(ALERT_TONES); break;
    case Chime::BOOT: tones_ = BOOT_TONES; count_ = 4; totalMs_ = lengthOf(BOOT_TONES); break;
    case Chime::LOCATE:
      tones_ = LOCATE_TONES;
      count_ = 6;
      loopMs_ = lengthOf(LOCATE_TONES);
      totalMs_ = LOCATE_MS;
      break;
  }
}

bool Chimes::busy(uint32_t now) const { return tones_ != nullptr && now - startedMs_ < totalMs_; }

uint16_t Chimes::frequencyAt(uint32_t now) const {
  if (!busy(now)) return 0;
  uint32_t t = now - startedMs_;
  if (loopMs_ > 0) t %= loopMs_;
  for (size_t i = 0; i < count_; i++) {
    if (t < tones_[i].ms) return tones_[i].hz;
    t -= tones_[i].ms;
  }
  return 0;
}

// ---------------------------------------------------------------- LEDs

Leds ledsFor(bool brokerUp, bool alert, uint32_t now) {
  const bool blinkOn = (now / 500) % 2 == 0;
  return Leds{brokerUp ? !alert : blinkOn, alert};
}

// ---------------------------------------------------------------- Display

Lines compose(const ScreenState& s) {
  Lines l = {};
  if (s.hasSample && s.sample.hasValues) {
    snprintf(l.top, sizeof l.top, "Nhiet do: %.1fC", s.sample.temperature);
    snprintf(l.bottom, sizeof l.bottom, "Do am:    %.0f%%", s.sample.humidity);
  } else {
    snprintf(l.top, sizeof l.top, "Nhiet do: --.-C");
    snprintf(l.bottom, sizeof l.bottom, "Do am:    --%%");
  }
  return l;
}

}  // namespace gh
