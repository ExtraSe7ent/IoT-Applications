// HD44780 16×2 behind a PCF8574 at 0x27, on the I2C bus already started on GPIO33/32.
// Own driver (as in P0): LiquidCrystal_I2C would call Wire.begin() on 21/22 and take the buzzer pin.
// It never blocks the control loop: show() only records the wanted text, step() sends at most a
// few changed characters per call.
#pragma once
#include <stdint.h>

namespace lcd {

bool begin();  // ~60 ms, once in setup(); false when nothing answers at 0x27
void show(const char* top, const char* bottom);
void step();   // call every loop

}  // namespace lcd
