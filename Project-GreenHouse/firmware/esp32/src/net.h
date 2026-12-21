// Link: Wi-Fi, MQTT over TLS with our CA (ESP-IDF esp-mqtt, which can publish with QoS 1 as
// CONTRACT §2 asks), and the clock (NTP, Vietnam time). The MQTT client runs in its own task;
// this module hands its news to loop() through flags and a queue, so loop() never waits on the network.
#pragma once
#include <stddef.h>
#include <stdint.h>

namespace net {

void begin(const char* bootId);
void loop(uint32_t nowMs);  // Wi-Fi retries and network switching

bool wifiUp();
int rssi();
const char* ip();  // "" while Wi-Fi is down

bool brokerUp();
bool takeConnected();  // true once for each new broker session
bool takeLost();       // true once for each lost broker session

// QoS 1. Queued in the MQTT client's outbox and sent by its task. False if it could not be queued.
// `msgId`, if given, receives the id that takePublished() reports once the broker confirms it.
bool publish(const char* topic, const char* payload, size_t len, bool retain, int* msgId = nullptr);

// One message id the broker has confirmed (PUBACK) since the last call, if any.
bool takePublished(int& msgId);

// One `T/cmd` payload received since the last call, if any.
bool popCommand(char* buf, size_t cap, size_t& len);

bool clockOk();
int64_t epochMs();  // 0 until NTP has synced
bool localTime(int& hour, int& minute);

}  // namespace net
