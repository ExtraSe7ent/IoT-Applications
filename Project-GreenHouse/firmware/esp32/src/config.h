// Board facts measured in P0 (Plan/p0-hardware-log.md) and fixed names from CONTRACT §1–2.
#pragma once
#include <stdint.h>

#define FIRMWARE_VERSION "1.0.0"
#define NODE_ID "farmhouse-01"
#define TOPIC_BASE "greenhouse/" NODE_ID
// The broker certificate always carries this name (BE/broker/scripts/make-certs.sh), whatever the
// MacBook's IP is today, so the Node checks it against this name and connects by BROKER_HOST.
#define BROKER_CERT_NAME "greenhouse.local"
#define BROKER_PORT 8883

namespace pin {
constexpr int PUMP_IN1 = 5;    // motor 1, A4950 U9 -> J9: held LOW (strapping pin, blips on reset)
constexpr int PUMP_IN2 = 17;   // motor 1 PWM (IN1 low + PWM on IN2 = fast decay, as measured in P0)
constexpr int FAN_IN1 = 23;    // motor 2 = the broken fan: held LOW, never driven
constexpr int FAN_IN2 = 22;
constexpr int LIGHT = 12;      // ceiling light, port J13 (P0 2026-12-19)
constexpr int LIGHT_J11 = 13;  // the other light port, nothing used on it: held LOW
constexpr int BUZZER = 21;
constexpr int LED_RED = 26;
constexpr int LED_GREEN = 27;
constexpr int I2C_SDA = 33;    // shared by the Uno (0x08) and the LCD (0x27)
constexpr int I2C_SCL = 32;
}  // namespace pin

namespace ledc {
// One LEDC timer each, so the buzzer's changing frequency never moves the motor or light PWM.
constexpr uint8_t CH_PUMP = 0, CH_LIGHT = 2, CH_BUZZER = 4;
constexpr uint32_t PWM_HZ = 20000;  // the pump minimum of 60 % was measured at 20 kHz
constexpr uint8_t PWM_BITS = 8;
}  // namespace ledc

constexpr uint8_t UNO_ADDR = 0x08;
constexpr uint8_t LCD_ADDR = 0x27;
constexpr uint32_t I2C_HZ = 100000;
constexpr uint16_t I2C_TIMEOUT_MS = 25;

constexpr size_t REPLAY_SLOTS = 120;     // CONTRACT §2.2: one Reading per period while offline
constexpr size_t OFFLINE_EVENTS = 20;    // CONTRACT §2.5
constexpr size_t REPLAYS_PER_LOOP = 10;  // CONTRACT §2.2
constexpr size_t INFLIGHT_SLOTS = 20;    // Readings sent but not yet PUBACKed (CONTRACT §2.2)
constexpr uint32_t PUBACK_OVERDUE_MS = 30000;  // no PUBACK by then: send it again
constexpr size_t CMD_MAX_BYTES = 768;    // a Command is ~250 bytes; anything larger is dropped
