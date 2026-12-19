// farmhouse-01 Node firmware (CONTRACT.md §2). This file only wires the Modules together
// (ARCHITECTURE.md "Firmware Modules"): every decision lives in lib/core and is tested on the Mac.
//
// One pass of loop():
//   network news -> Commands (Safety decides, outputs written, then the ack) -> sample the Uno every 2.5 s
//   -> Safety time limits -> outputs -> a Reading every report period (live, or kept for replay)
//   -> replays, then kept events -> LEDs, buzzer, LCD.
// Nothing in it waits on the network: the MQTT client runs in its own task.
#include <Arduino.h>
#include <esp_random.h>
#include <string.h>

#include "board.h"
#include "config.h"
#include "feedback.h"
#include "lcd.h"
#include "net.h"
#include "protocol.h"
#include "ring.h"
#include "safety.h"
#include "sensor_track.h"

using namespace gh;

namespace {

constexpr char T_TELEMETRY[] = TOPIC_BASE "/telemetry";
constexpr char T_EVENT[] = TOPIC_BASE "/event";
constexpr char T_ACK[] = TOPIC_BASE "/ack";
constexpr char T_STATUS[] = TOPIC_BASE "/status";
constexpr size_t EVENTS_PER_LOOP = 5;

struct KeptReading {
  uint32_t seq = 0, atMs = 0;
  Sample sample;
};
struct KeptEvent {
  NodeEvent event;
  uint32_t atMs = 0;
  bool hasActuators = false;
  ActuatorsView actuators;
};

char bootId[9];
Safety safety;
SensorTrack sensor;
Chimes chimes;
Display display;
Ring<KeptReading, REPLAY_SLOTS> replays;
Ring<KeptEvent, OFFLINE_EVENTS> events;

uint32_t seq = 0;
uint32_t lastSampleMs = 0, lastReportMs = 0;
uint32_t maxLoopMs = 0;
bool replaying = false, wasWifiUp = false;
char out[1536];
char cmdBuf[CMD_MAX_BYTES];

void chime(Chime c, uint32_t now) {
  if (safety.settings().chimesEnabled) chimes.play(c, now);
}

// Every event goes through this queue, so events reach the server in the order they happened,
// after any Readings kept during an outage (CONTRACT §2.5).
void raise(const NodeEvent& e, uint32_t now, bool withActuators) {
  KeptEvent k;
  k.event = e;
  k.atMs = now;
  k.hasActuators = withActuators;
  if (withActuators) k.actuators = safety.view(now);
  events.push(k);
  Serial.printf("[event] %s %s: %s\n", toString(e.level), e.code, e.message);
}

void raise(Level level, const char* code, const char* message, uint32_t now) {
  NodeEvent e;
  e.level = level;
  e.code = code;
  snprintf(e.message, sizeof e.message, "%s", message);
  raise(e, now, false);
}

void writeOutputs(uint32_t now) {
  board::writePump(safety.pumpOutput(now));
  board::writeLight(safety.lightOutput());
}

// Safety's own events: keep them for the server, show them, sound them.
void drainSafetyEvents(uint32_t now) {
  NodeEvent e;
  while (safety.popEvent(e)) {
    raise(e, now, e.withActuators);
    const ActuatorsView v = safety.view(now);
    display.flash(e, v, now);
    if (strcmp(e.code, "ACTUATOR_CHANGED") == 0) {
      const bool on = e.actuator == Actuator::PUMP ? v.pump.isOn : v.light.isOn;
      if (!e.quiet) chime(on ? Chime::ON : Chime::OFF, now);
    } else if (strcmp(e.code, "PUMP_FAULT") == 0) {
      chime(Chime::ALERT, now);
    }
  }
  if (safety.takeSettingsChanged()) board::saveSettings(safety.settings());
}

void handleNetwork(uint32_t now) {
  net::loop(now);
  const bool wifi = net::wifiUp();
  if (wifi && !wasWifiUp) raise(Level::INFO, "WIFI_CONNECTED", net::ip(), now);
  wasWifiUp = wifi;
  if (net::takeLost()) raise(Level::WARN, "BROKER_LOST", "broker connection lost", now);
  if (net::takeConnected()) {
    const size_t n = writeStatusOnline(out, sizeof out, bootId, FIRMWARE_VERSION, net::ip());
    if (n) net::publish(T_STATUS, out, n, true);
    raise(Level::INFO, "BROKER_CONNECTED", "broker connected", now);
  }
}

void handleCommands(uint32_t now) {
  size_t len;
  for (int i = 0; i < 4 && net::popCommand(cmdBuf, sizeof cmdBuf, len); i++) {
    const ParsedCommand p = parseCommand(cmdBuf, len);
    if (!p.hasCmdId) {
      Serial.println("[cmd] dropped: no usable cmdId");
      continue;
    }
    const Ack ack = safety.handle(p, now, net::epochMs(), sensor.valid(now));
    writeOutputs(now);  // CONTRACT §2.4: the ack is sent after the outputs are written
    drainSafetyEvents(now);
    const size_t n = writeAck(out, sizeof out, p.cmd.cmdId, ack, safety.view(now));
    if (n) net::publish(T_ACK, out, n, false);
    const char* reason = toString(ack.reason);
    Serial.printf("[cmd] %s -> %s%s%s\n", p.cmd.cmdId, toString(ack.status), reason ? " " : "", reason ? reason : "");
    if (ack.status == AckStatus::REJECTED) chime(Chime::REJECTED, now);
    if (safety.takeLocate()) {
      chimes.play(Chime::LOCATE, now);  // a person asked for it: plays even with chimes off
      display.flashText("Tim nha kinh", "O day!", now);
    }
  }
}

void sampleUno(uint32_t now) {
  if (now - lastSampleMs < SensorTrack::SAMPLE_EVERY_MS) return;
  lastSampleMs = now;
  const Sample s = board::readUno();
  switch (sensor.update(s, now)) {
    case SensorTrack::Change::FAULT: {
      char msg[48];
      snprintf(msg, sizeof msg, "no valid reading: %s", toString(s.error));
      raise(Level::ERROR, "SENSOR_FAULT", msg, now);
      chime(Chime::ALERT, now);
      break;
    }
    case SensorTrack::Change::RECOVERED:
      raise(Level::INFO, "SENSOR_RECOVERED", "readings valid again", now);
      break;
    default:
      break;
  }
}

bool sendLive(const KeptReading& r, uint32_t now) {
  LiveReport l;
  l.bootId = bootId;
  l.seq = r.seq;
  l.ageMs = now - r.atMs;
  l.uptimeMs = now;
  l.reportPeriodS = safety.settings().reportPeriodS;
  l.rssi = net::rssi();
  l.sample = r.sample;
  l.sampleAgeMs = sensor.ageMs(r.atMs);
  l.actuators = safety.view(now);
  l.settings = safety.settings();
  l.pending = replays.size();
  l.dropped = replays.dropped();
  l.maxLoopMs = maxLoopMs;
  l.freeHeap = ESP.getFreeHeap();
  l.sensorFault = sensor.alert();
  l.pumpFault = safety.hasPumpFault();
  const size_t n = writeTelemetry(out, sizeof out, l);
  if (n == 0 || !net::publish(T_TELEMETRY, out, n, false)) return false;
  maxLoopMs = 0;  // "since the previous telemetry message"
  return true;
}

void report(uint32_t now) {
  if (now - lastReportMs < safety.settings().reportPeriodS * 1000u) return;
  lastReportMs = now;
  KeptReading r;
  r.seq = ++seq;
  r.atMs = now;
  r.sample = sensor.latest();
  // Live only when nothing older is waiting, so the server gets Readings in the order they were measured.
  if (!(net::brokerUp() && replays.empty() && sendLive(r, now))) replays.push(r);
}

void sendKept(uint32_t now) {
  if (!net::brokerUp()) return;
  if (!replays.empty() && !replaying) {
    replaying = true;
    char msg[48];
    snprintf(msg, sizeof msg, "%u readings kept while offline", static_cast<unsigned>(replays.size()));
    raise(Level::INFO, "REPLAY_STARTED", msg, now);
  }
  for (size_t i = 0; i < REPLAYS_PER_LOOP && !replays.empty(); i++) {
    const KeptReading& k = replays.front();
    ReplayReport r;
    r.bootId = bootId;
    r.seq = k.seq;
    r.ageMs = now - k.atMs;
    r.sample = k.sample;
    const size_t n = writeReplay(out, sizeof out, r);
    if (n > 0 && !net::publish(T_TELEMETRY, out, n, false)) return;  // outbox full: next loop
    replays.pop();
  }
  if (!replays.empty()) return;
  if (replaying) {
    replaying = false;
    raise(Level::INFO, "REPLAY_DONE", "all kept readings sent", now);
  }
  for (size_t i = 0; i < EVENTS_PER_LOOP && !events.empty(); i++) {
    const KeptEvent& k = events.front();
    const size_t n = writeEvent(out, sizeof out, bootId, k.event, now - k.atMs, k.hasActuators ? &k.actuators : nullptr);
    if (n > 0 && !net::publish(T_EVENT, out, n, false)) return;
    events.pop();
  }
}

void feedback(uint32_t now) {
  const bool alert = sensor.alert() || safety.hasPumpFault();
  const Leds l = ledsFor(net::brokerUp(), alert, now);
  board::writeLeds(l.green, l.red);
  board::writeTone(chimes.frequencyAt(now));

  ScreenState s;
  s.hasSample = sensor.hasSample();
  s.sample = sensor.latest();
  s.clockOk = net::localTime(s.hour, s.minute);
  s.actuators = safety.view(now);
  s.wifiUp = net::wifiUp();
  s.rssi = net::rssi();
  s.brokerUp = net::brokerUp();
  s.sensorAlert = sensor.alert();
  s.pumpFault = safety.hasPumpFault();
  const Lines lines = display.compose(s, now);
  lcd::show(lines.top, lines.bottom);
  lcd::step();
}

}  // namespace

void setup() {
  board::outputsOff();  // CONTRACT §2.6 Boot: every Actuator off as the first statement
  board::begin();
  Serial.begin(115200);
  snprintf(bootId, sizeof bootId, "%08lx", static_cast<unsigned long>(esp_random()));
  safety = Safety(board::loadSettings());
  lcd::begin();
  lcd::show("Nha kinh", "Dang khoi dong");
  net::begin(bootId);
  enableLoopWDT();  // a stuck loop resets the board, and a reset turns every output off
  const uint32_t now = millis();
  sensor.update(board::readUno(), now);
  lastSampleMs = lastReportMs = now;
  raise(Level::INFO, "BOOT", "firmware " FIRMWARE_VERSION, now);
  chime(Chime::BOOT, now);
  Serial.printf("[boot] %s firmware %s, boot %s\n", NODE_ID, FIRMWARE_VERSION, bootId);
}

void loop() {
  const uint32_t start = millis();
  handleNetwork(start);
  handleCommands(start);
  sampleUno(start);
  safety.tick(start, sensor.valid(start), net::brokerUp());
  drainSafetyEvents(start);
  writeOutputs(start);
  report(start);
  sendKept(start);
  feedback(start);
  const uint32_t took = millis() - start;
  if (took > maxLoopMs) maxLoopMs = took;
  delay(1);  // let the idle task run
}
