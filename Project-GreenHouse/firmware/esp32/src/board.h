// Board adapters: output pins, Status LEDs, buzzer, the Uno over I2C, settings in flash.
// Thin on purpose; every decision is made in lib/core.
#pragma once
#include "types.h"

namespace board {

// First statement of setup(): every output off and owned by the firmware.
void outputsOff();
void begin();  // PWM channels, buzzer, I2C bus

void writePump(uint8_t percent);
void writeLight(uint8_t percent);
void writeLeds(bool green, bool red);
void writeTone(uint16_t hz);  // 0 = silent; only touches the buzzer when the tone changes

// Reads the Uno's 6 bytes (≈1 ms at 100 kHz).
gh::Sample readUno();

gh::Settings loadSettings();
void saveSettings(const gh::Settings& s);

}  // namespace board
