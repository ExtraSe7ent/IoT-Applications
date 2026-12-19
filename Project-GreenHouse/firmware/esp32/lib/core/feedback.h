// What people see and hear on the board (CONTRACT §2.6): Chimes, Status LEDs, Board Display pages.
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

struct ScreenState {
  bool hasSample = false;
  Sample sample;
  bool clockOk = false;
  int hour = 0, minute = 0;  // Vietnam time
  ActuatorsView actuators;
  bool wifiUp = false;
  int rssi = 0;
  bool brokerUp = false;
  bool sensorAlert = false;
  bool pumpFault = false;
};

class Display {
 public:
  static constexpr uint32_t PAGE_MS = 4000;
  static constexpr uint32_t FLASH_MS = 5000;

  // Show an event for 5 s instead of the pages, using `a` as it is after the event.
  // Returns false when the event has no screen.
  bool flash(const NodeEvent& e, const ActuatorsView& a, uint32_t now);
  void flashText(const char* top, const char* bottom, uint32_t nowMs);
  // An alert stays until it clears; otherwise an event flash; otherwise pages every 4 s.
  Lines compose(const ScreenState& s, uint32_t nowMs) const;

 private:
  Lines flash_ = {};
  bool flashing_ = false;
  uint32_t flashAt_ = 0;
};

}  // namespace gh
