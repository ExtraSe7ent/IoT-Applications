#include "board.h"

#include <Arduino.h>
#include <Preferences.h>
#include <Wire.h>

#include "config.h"
#include "uno_decode.h"

namespace board {

namespace {
uint16_t toneNow = 0xFFFF;
uint32_t duty(uint8_t percent) { return (static_cast<uint32_t>(percent > 100 ? 100 : percent) * 255u) / 100u; }
}  // namespace

void outputsOff() {
  // Motor inputs low first: GPIO5 is pulled high by the chip during reset (P0, CONTRACT §2.6 Boot).
  for (int p : {pin::PUMP_IN1, pin::PUMP_IN2, pin::FAN_IN1, pin::FAN_IN2, pin::LIGHT, pin::LIGHT_J11, pin::LED_RED, pin::LED_GREEN, pin::BUZZER}) {
    pinMode(p, OUTPUT);
    digitalWrite(p, LOW);
  }
}

void begin() {
  ledcAttachChannel(pin::PUMP_IN2, ledc::PWM_HZ, ledc::PWM_BITS, ledc::CH_PUMP);
  ledcAttachChannel(pin::LIGHT, ledc::PWM_HZ, ledc::PWM_BITS, ledc::CH_LIGHT);
  ledcAttachChannel(pin::BUZZER, 2000, ledc::PWM_BITS, ledc::CH_BUZZER);
  ledcWrite(pin::PUMP_IN2, 0);
  ledcWrite(pin::LIGHT, 0);
  writeTone(0);
  Wire.begin(pin::I2C_SDA, pin::I2C_SCL, I2C_HZ);
  Wire.setTimeOut(I2C_TIMEOUT_MS);
}

void writePump(uint8_t percent) {
  digitalWrite(pin::PUMP_IN1, LOW);
  ledcWrite(pin::PUMP_IN2, duty(percent));
}

void writeLight(uint8_t percent) { ledcWrite(pin::LIGHT, duty(percent)); }

void writeLeds(bool green, bool red) {
  digitalWrite(pin::LED_GREEN, green ? HIGH : LOW);
  digitalWrite(pin::LED_RED, red ? HIGH : LOW);
}

void writeTone(uint16_t hz) {
  if (hz == toneNow) return;
  toneNow = hz;
  ledcWriteTone(pin::BUZZER, hz);  // 0 stops it
}

gh::Sample readUno() {
  uint8_t b[6];
  size_t n = Wire.requestFrom(UNO_ADDR, static_cast<uint8_t>(sizeof b));
  for (size_t i = 0; i < n && i < sizeof b; i++) b[i] = static_cast<uint8_t>(Wire.read());
  while (Wire.available()) Wire.read();
  return gh::decodeUno(b, n);
}

gh::Settings loadSettings() {
  Preferences p;
  gh::Settings s;
  if (p.begin("gh-node", true)) {
    // The Run Limit outgrew one byte; builds before 2026-12-19 kept it under "runLimitS".
    s.runLimitS = p.getUShort("runLimit16", p.getUChar("runLimitS", s.runLimitS));
    s.cooldownS = p.getUChar("cooldownS", s.cooldownS);
    s.pumpMinPower = p.getUChar("pumpMin", s.pumpMinPower);
    s.chimesEnabled = p.getBool("chimes", s.chimesEnabled);
    s.reportPeriodS = p.getUChar("reportS", s.reportPeriodS);
    p.end();
  }
  return gh::sanitized(s);
}

void saveSettings(const gh::Settings& s) {
  Preferences p;
  if (!p.begin("gh-node", false)) return;
  p.putUShort("runLimit16", s.runLimitS);
  p.putUChar("cooldownS", s.cooldownS);
  p.putUChar("pumpMin", s.pumpMinPower);
  p.putBool("chimes", s.chimesEnabled);
  p.putUChar("reportS", s.reportPeriodS);
  p.end();
}

}  // namespace board
