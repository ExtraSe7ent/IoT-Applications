// The Uno's I2C reply (slave 0x08), measured in P0 on 2026-12-19: 6 bytes, big-endian int16 each,
// temperature ×10, humidity ×10, rain ADC 0–1023. 0x7FFF in a field = no DHT11 reading yet.
#pragma once
#include "types.h"

namespace gh {

// Sensor range of CONTRACT §6 (our chosen DHT11 range).
constexpr float T_MIN = -20, T_MAX = 60, H_MIN = 5, H_MAX = 95;

// `n` is how many bytes the Uno sent back. Under 4 bytes: I2C_TIMEOUT. 4–5 bytes: no rain reading.
Sample decodeUno(const uint8_t* bytes, size_t n);

// CONTRACT §2.2: round((1023 − adc) × 100 / 1023); -1 when the ADC value is impossible.
int8_t wetPercentFromAdc(int adc);

}  // namespace gh
