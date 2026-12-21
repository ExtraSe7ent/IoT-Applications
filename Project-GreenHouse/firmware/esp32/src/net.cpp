#include "net.h"

#include <Arduino.h>
#include <WiFi.h>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>
#include <mqtt_client.h>
#include <string.h>
#include <sys/time.h>
#include <time.h>

#include "config.h"
#include "secrets.h"

namespace net {

namespace {
constexpr uint32_t SWITCH_NETWORK_AFTER_MS = 20000;
constexpr char OFFLINE[] = "{\"v\":1,\"state\":\"OFFLINE\"}";  // CONTRACT §2.1 Last Will
constexpr char STATUS_TOPIC[] = TOPIC_BASE "/status";
constexpr char CMD_TOPIC[] = TOPIC_BASE "/cmd";

struct CmdMsg {
  uint16_t len;
  char data[CMD_MAX_BYTES];
};

esp_mqtt_client_handle_t client = nullptr;
QueueHandle_t commands = nullptr;
QueueHandle_t published = nullptr;  // PUBACKed message ids, for loop()
volatile bool connected = false, justConnected = false, justLost = false;
char uri[96];
char ipText[16] = "";

bool started = false;
int network = 0;  // 0 = WIFI_SSID, 1 = WIFI_SSID_2
uint32_t tryingSinceMs = 0;

bool hasSecondNetwork() { return WIFI_SSID_2[0] != '\0'; }

void joinNetwork(int which, uint32_t now) {
  network = which;
  tryingSinceMs = now;
  WiFi.disconnect();
  if (which == 0) WiFi.begin(WIFI_SSID, WIFI_PASS);
  else WiFi.begin(WIFI_SSID_2, WIFI_PASS_2);
}

// Runs in the MQTT client's own task: only flags and a queue, never the outputs.
void onMqtt(void*, esp_event_base_t, int32_t id, void* data) {
  auto* e = static_cast<esp_mqtt_event_handle_t>(data);
  switch (static_cast<esp_mqtt_event_id_t>(id)) {
    case MQTT_EVENT_CONNECTED:
      esp_mqtt_client_subscribe(client, CMD_TOPIC, 1);
      connected = true;
      justConnected = true;
      break;
    case MQTT_EVENT_DISCONNECTED:
      if (connected) justLost = true;
      connected = false;
      break;
    case MQTT_EVENT_PUBLISHED:
      xQueueSend(published, &e->msg_id, 0);  // full: that Reading counts as overdue and is sent again
      break;
    case MQTT_EVENT_DATA: {
      // Commands are small and arrive in one piece; anything split or oversized is dropped.
      const bool isCmd = e->topic_len == static_cast<int>(sizeof CMD_TOPIC - 1) && memcmp(e->topic, CMD_TOPIC, e->topic_len) == 0;
      if (!isCmd || e->current_data_offset != 0 || e->data_len != e->total_data_len || e->data_len >= static_cast<int>(CMD_MAX_BYTES)) break;
      CmdMsg m;
      m.len = static_cast<uint16_t>(e->data_len);
      memcpy(m.data, e->data, e->data_len);
      xQueueSend(commands, &m, 0);  // full queue: dropped; the server marks the Command EXPIRED
      break;
    }
    default:
      break;
  }
}

void startMqtt() {
  snprintf(uri, sizeof uri, "mqtts://%s:%d", BROKER_HOST, BROKER_PORT);
  esp_mqtt_client_config_t cfg = {};
  cfg.broker.address.uri = uri;
  cfg.broker.verification.certificate = CA_PEM;           // only our CA is trusted
  cfg.broker.verification.common_name = BROKER_CERT_NAME;  // and the certificate must be for this name
  cfg.credentials.username = MQTT_USER;
  cfg.credentials.client_id = NODE_ID;
  cfg.credentials.authentication.password = MQTT_PASS;
  cfg.session.last_will.topic = STATUS_TOPIC;
  cfg.session.last_will.msg = OFFLINE;
  cfg.session.last_will.qos = 1;
  cfg.session.last_will.retain = 1;
  cfg.session.disable_clean_session = false;  // clean session: no Commands queued while away (TH06)
  cfg.session.keepalive = 15;
  cfg.network.reconnect_timeout_ms = 5000;
  cfg.network.timeout_ms = 5000;
  cfg.buffer.size = 2048;
  cfg.buffer.out_size = 2048;
  cfg.outbox.limit = 16 * 1024;  // bounded, so a long outage cannot eat the heap
  cfg.task.stack_size = 6144;
  client = esp_mqtt_client_init(&cfg);
  esp_mqtt_client_register_event(client, MQTT_EVENT_ANY, onMqtt, nullptr);
  esp_mqtt_client_start(client);
}
}  // namespace

void begin(const char*) {
  commands = xQueueCreate(4, sizeof(CmdMsg));
  published = xQueueCreate(32, sizeof(int));
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.persistent(false);  // never write the Wi-Fi password to the ESP32's own flash area
  joinNetwork(0, millis());
  // Vietnam time, UTC+7, no daylight saving.
  configTzTime("<+07>-7", "pool.ntp.org", "time.google.com");
}

void loop(uint32_t now) {
  if (WiFi.status() == WL_CONNECTED) {
    tryingSinceMs = now;
    if (!started) {
      started = true;
      startMqtt();  // retries on its own from now on
    }
    return;
  }
  if (hasSecondNetwork() && now - tryingSinceMs >= SWITCH_NETWORK_AFTER_MS) joinNetwork(1 - network, now);
}

bool wifiUp() { return WiFi.status() == WL_CONNECTED; }
int rssi() { return wifiUp() ? WiFi.RSSI() : 0; }

const char* ip() {
  if (!wifiUp()) return "";
  IPAddress a = WiFi.localIP();
  snprintf(ipText, sizeof ipText, "%u.%u.%u.%u", a[0], a[1], a[2], a[3]);
  return ipText;
}

bool brokerUp() { return connected; }

bool takeConnected() {
  if (!justConnected) return false;
  justConnected = false;
  return true;
}

bool takeLost() {
  if (!justLost) return false;
  justLost = false;
  return true;
}

bool publish(const char* topic, const char* payload, size_t len, bool retain, int* msgId) {
  if (client == nullptr || !connected) return false;
  const int id = esp_mqtt_client_enqueue(client, topic, payload, static_cast<int>(len), 1, retain ? 1 : 0, true);
  if (id < 0) return false;
  if (msgId != nullptr) *msgId = id;
  return true;
}

bool takePublished(int& msgId) { return published != nullptr && xQueueReceive(published, &msgId, 0) == pdTRUE; }

bool popCommand(char* buf, size_t cap, size_t& len) {
  CmdMsg m;
  if (commands == nullptr || xQueueReceive(commands, &m, 0) != pdTRUE) return false;
  len = m.len < cap - 1 ? m.len : cap - 1;
  memcpy(buf, m.data, len);
  buf[len] = '\0';
  return true;
}

bool clockOk() { return time(nullptr) > 1700000000; }  // after Nov 2023: NTP has answered

int64_t epochMs() {
  if (!clockOk()) return 0;
  timeval tv;
  gettimeofday(&tv, nullptr);
  return static_cast<int64_t>(tv.tv_sec) * 1000 + tv.tv_usec / 1000;
}

bool localTime(int& hour, int& minute) {
  if (!clockOk()) return false;
  time_t t = time(nullptr);
  tm local;
  localtime_r(&t, &local);
  hour = local.tm_hour;
  minute = local.tm_min;
  return true;
}

}  // namespace net
