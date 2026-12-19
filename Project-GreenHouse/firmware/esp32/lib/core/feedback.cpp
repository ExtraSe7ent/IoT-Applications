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

namespace {
const char* sourceName(Source s) {
  switch (s) {
    case Source::MANUAL: return "Tay";
    case Source::RULE: return "Luat";
    case Source::SCHEDULE: return "Lich";
    default: return nullptr;
  }
}

void put(char (&line)[17], const char* text) {
  strncpy(line, text, 16);
  line[16] = '\0';
}
}  // namespace

void Display::flashText(const char* top, const char* bottom, uint32_t now) {
  put(flash_.top, top);
  put(flash_.bottom, bottom);
  flashing_ = true;
  flashAt_ = now;
}

bool Display::flash(const NodeEvent& e, const ActuatorsView& a, uint32_t now) {
  const bool pump = e.actuator == Actuator::PUMP;
  const char* name = pump ? "Bom" : "Den";
  char top[17], bottom[17];
  if (strcmp(e.code, "ACTUATOR_CHANGED") == 0) {
    const bool on = pump ? a.pump.isOn : a.light.isOn;
    const char* src = sourceName(pump ? a.pump.source : a.light.source);
    if (on && src) snprintf(top, sizeof top, "%s: BAT (%s)", name, src);
    else snprintf(top, sizeof top, "%s: %s", name, on ? "BAT" : "TAT");
    if (on) snprintf(bottom, sizeof bottom, "Cong suat %d%%", pump ? a.pump.power : a.light.power);
    else bottom[0] = '\0';
  } else if (strcmp(e.code, "PUMP_RUN_LIMIT") == 0) {
    snprintf(top, sizeof top, "Bom: TAT");
    snprintf(bottom, sizeof bottom, "Het gio chay");
  } else if (strcmp(e.code, "LEASE_EXPIRED") == 0) {
    snprintf(top, sizeof top, "%s: TAT", name);
    snprintf(bottom, sizeof bottom, "Het han lenh TD");
  } else if (strcmp(e.code, "FAILSAFE_ENTERED") == 0) {
    snprintf(top, sizeof top, "Mat may chu");
    snprintf(bottom, sizeof bottom, "Tat TB tu dong");
  } else if (strcmp(e.code, "SETTINGS_CHANGED") == 0) {
    snprintf(top, sizeof top, "Cai dat moi");
    snprintf(bottom, sizeof bottom, "Da luu");
  } else {
    return false;
  }
  flashText(top, bottom, now);
  return true;
}

Lines Display::compose(const ScreenState& s, uint32_t now) const {
  Lines l = {};
  if (s.pumpFault || s.sensorAlert) {
    put(l.top, "!! CANH BAO !!");
    put(l.bottom, s.pumpFault ? "Bom loi cam bien" : "Cam bien loi");
    return l;
  }
  if (flashing_ && now - flashAt_ < FLASH_MS) return flash_;

  switch ((now / PAGE_MS) % 3) {
    case 0: {  // Reading and time
      if (s.hasSample && s.sample.hasValues) snprintf(l.top, sizeof l.top, "T:%.1fC H:%.0f%%", s.sample.temperature, s.sample.humidity);
      else put(l.top, "T:--.-C H:--%");
      char clock[8] = "--:--";
      if (s.clockOk) snprintf(clock, sizeof clock, "%02u:%02u", static_cast<unsigned>(s.hour) % 24u, static_cast<unsigned>(s.minute) % 60u);
      const char* rain = !s.hasSample || s.sample.wetPercent < 0 ? "--" : s.sample.wetPercent >= 50 ? "Uot" : "Kho";
      snprintf(l.bottom, sizeof l.bottom, "%s Mua:%s", clock, rain);
      break;
    }
    case 1: {  // Actuators
      const PumpView& p = s.actuators.pump;
      if (p.state == PumpState::FAULT) put(l.top, "Bom: LOI");
      else if (p.isOn) snprintf(l.top, sizeof l.top, "Bom: BAT %d%%", p.power);
      else if (p.cooldownRemainingMs > 0) {
        const uint32_t secs = (p.cooldownRemainingMs + 999) / 1000;  // at most 120 (cooldownS)
        snprintf(l.top, sizeof l.top, "Bom: NGHI %us", static_cast<unsigned>(secs > 999 ? 999 : secs));
      }
      else put(l.top, "Bom: TAT");
      if (s.actuators.light.isOn) snprintf(l.bottom, sizeof l.bottom, "Den: BAT %d%%", s.actuators.light.power);
      else put(l.bottom, "Den: TAT");
      break;
    }
    default: {  // Connection
      if (s.wifiUp) snprintf(l.top, sizeof l.top, "WiFi: %ddBm", s.rssi);
      else put(l.top, "WiFi: dang noi");
      put(l.bottom, s.brokerUp ? "May chu: OK" : "May chu: mat");
      break;
    }
  }
  return l;
}

}  // namespace gh
