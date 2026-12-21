// What people see and hear on the board (CONTRACT §2.6): Chimes, Status LEDs, the Board Display.
// Pure: it says which tone, which LEDs, which two lines; the hardware adapters only copy that out.
#pragma once
#include "safety.h"
#include "types.h"

namespace gh {

// ---- Chimes: a non-blocking tone sequencer ----
enum class Chime : uint8_t { ON, OFF, REJECTED, ALERT, BOOT, LOCATE };

struct Tone {
  uint16_t hz;  // 0 = silence
  uint16_t ms;
};

class Chimes {
 public:
  static constexpr uint32_t LOCATE_MS = 5000;
  void play(Chime c, uint32_t nowMs);  // replaces whatever is playing
  uint16_t frequencyAt(uint32_t nowMs) const;
  bool busy(uint32_t nowMs) const;

 private:
  const Tone* tones_ = nullptr;
  size_t count_ = 0;
  uint32_t startedMs_ = 0, totalMs_ = 0, loopMs_ = 0;
};

// ---- Status LEDs ----
struct Leds {
  bool green, red;
};
// Green steady: broker connected and no alert. Green blinking: not connected. Red: any alert.
Leds ledsFor(bool brokerUp, bool alert, uint32_t nowMs);

// ---- Board Display (LCD 16×2, ASCII only) ----
struct Lines {
  char top[17];
  char bottom[17];
};

// The owner's choice (2026-12-21): the screen shows the Reading only, no pages, events or alerts
// (the web, the LEDs and the buzzer carry those).
struct ScreenState {
  bool hasSample = false;
  Sample sample;
};

Lines compose(const ScreenState& s);

}  // namespace gh
