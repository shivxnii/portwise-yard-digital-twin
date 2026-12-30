/*
 * Portwise Yard - RTG crane node (ESP32, Arduino core).
 *
 * STATUS: reference sketch. It has NOT been compiled or run on hardware in this repository: the whole workflow was
 * verified with the mock ESP32 (server/src/tools/mockEsp32.ts), which sends exactly the JSON built below.
 * The three functions marked TODO (UWB, hoist laser, RFID) depend on the modules you choose.
 *
 * Libraries: ESP32Encoder, ArduinoWebsockets (Gil Maimon), ArduinoJson (v7), Adafruit MPU6050 (+ Adafruit Unified Sensor).
 *
 * What it sends (one JSON array per WebSocket frame):
 *   encoder  {gantry, trolley, hoist}            cumulative signed ticks
 *   imu      {ax, ay, az, gx, gy, gz}            yard-frame m/s^2 (gravity included on az) and rad/s
 *   uwb      {entity:"crane", id, x, y, z?}      absolute spreader position in yard metres
 *   hoist    {z, loadKg?}                        absolute spreader underside height in metres
 *   spreader {locked, landed, sizeFt?}           twist-lock + landing switches
 *   rfid     {reader, location:"spreader", tag}  EPC of the box under the spreader
 *   heartbeat{fw, rssi}
 * No timestamps are sent: the server stamps arrival time. If you have NTP, add "ts" (ms since epoch).
 */
#include <WiFi.h>
#include <ArduinoWebsockets.h>
#include <ArduinoJson.h>
#include <ESP32Encoder.h>
#include <Wire.h>
#include <Adafruit_MPU6050.h>
#include "config.h"

using namespace websockets;

WebsocketsClient ws;
ESP32Encoder encGantry, encTrolley, encHoist;
Adafruit_MPU6050 imu;
JsonDocument doc;   // reused for each frame

static bool lastLocked = false, lastLanded = false;
static uint32_t tEnc, tImu, tUwb, tHoist, tHb, tSpr;

// ---------- TODO: module specific ----------------------------------------------------------------------------
// UWB tag (e.g. Qorvo DW3000 / Makerfabs ESP32 UWB). Return true when a fresh fix is available.
// Anchors are surveyed once; the tag (or a gateway) solves x,y,z in the YARD frame (origin = SW fence corner, metres).
bool readUwb(float &x, float &y, float &z) { return false; }

// Absolute hoist height: laser/ultrasonic range or draw-wire sensor mounted on the trolley looking at the spreader.
// Return the height of the spreader UNDERSIDE above the ground in metres.
bool readHoistZ(float &z, float &loadKg) { return false; }

// UHF RFID reader on a UART (e.g. Chafon, R200). Return true with the EPC as upper-case hex when a tag was read.
bool readRfid(String &epc) { return false; }
// --------------------------------------------------------------------------------------------------------------

void sendFrame() {
  String out;
  serializeJson(doc, out);
  ws.send(out);
  doc.clear();
}

void connectWs() {
  String url = String("ws://") + SERVER_HOST + ":" + SERVER_PORT + SERVER_PATH;
  while (!ws.connect(url)) { delay(1000); }
}

void setup() {
  Serial.begin(115200);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  while (WiFi.status() != WL_CONNECTED) delay(300);

  ESP32Encoder::useInternalWeakPullResistors = puType::up;
  encGantry.attachFullQuad(PIN_GANTRY_A, PIN_GANTRY_B);
  encTrolley.attachFullQuad(PIN_TROLLEY_A, PIN_TROLLEY_B);
  encHoist.attachFullQuad(PIN_HOIST_A, PIN_HOIST_B);
  encGantry.clearCount(); encTrolley.clearCount(); encHoist.clearCount();

  pinMode(PIN_LOCKED, INPUT);
  pinMode(PIN_LANDED, INPUT);

  Wire.begin(PIN_SDA, PIN_SCL);
  Wire.setClock(400000);
  if (!imu.begin()) Serial.println("IMU not found");
  imu.setAccelerometerRange(MPU6050_RANGE_4_G);
  imu.setGyroRange(MPU6050_RANGE_500_DEG);
  imu.setFilterBandwidth(MPU6050_BAND_44_HZ);

  connectWs();
}

static void header(JsonObject m, const char *type) {
  m["v"] = 1; m["dev"] = DEVICE_ID; m["crane"] = CRANE_ID; m["type"] = type;
}

static void rotate(const float v[3], float o[3]) {
  for (int i = 0; i < 3; i++) o[i] = IMU_R[i * 3] * v[0] + IMU_R[i * 3 + 1] * v[1] + IMU_R[i * 3 + 2] * v[2];
}

void sendSpreader() {
  bool locked = digitalRead(PIN_LOCKED) == LOW, landed = digitalRead(PIN_LANDED) == LOW;
  JsonArray a = doc.to<JsonArray>();
  JsonObject m = a.add<JsonObject>(); header(m, "spreader");
  m["locked"] = locked; m["landed"] = landed;
  sendFrame();
  lastLocked = locked; lastLanded = landed;
}

void loop() {
  if (!ws.available()) { connectWs(); }
  ws.poll();
  uint32_t now = millis();

  // Twist-lock / landing edges are the events the server turns into "picked" and "placed": send immediately, plus 2 Hz refresh.
  bool locked = digitalRead(PIN_LOCKED) == LOW, landed = digitalRead(PIN_LANDED) == LOW;
  if (locked != lastLocked || landed != lastLanded || now - tSpr > 500) { tSpr = now; sendSpreader(); }

  // When the spreader first sits on a box, read its tag and send it before the twist-locks close.
  if (landed && !locked) {
    String epc;
    if (readRfid(epc)) {
      JsonArray a = doc.to<JsonArray>();
      JsonObject m = a.add<JsonObject>(); header(m, "rfid");
      m["reader"] = READER_ID; m["location"] = "spreader"; m["tag"] = epc;
      sendFrame();
    }
  }

  JsonArray a = doc.to<JsonArray>();
  if (now - tEnc >= 1000 / RATE_ENCODER_HZ) {
    tEnc = now;
    JsonObject m = a.add<JsonObject>(); header(m, "encoder");
    m["gantry"] = (int32_t)encGantry.getCount(); m["trolley"] = (int32_t)encTrolley.getCount(); m["hoist"] = (int32_t)encHoist.getCount();
  }
  if (now - tImu >= 1000 / RATE_IMU_HZ) {
    tImu = now;
    sensors_event_t acc, gyr, tmp; imu.getEvent(&acc, &gyr, &tmp);
    float a_s[3] = { acc.acceleration.x, acc.acceleration.y, acc.acceleration.z }, g_s[3] = { gyr.gyro.x, gyr.gyro.y, gyr.gyro.z }, a_y[3], g_y[3];
    rotate(a_s, a_y); rotate(g_s, g_y);
    JsonObject m = a.add<JsonObject>(); header(m, "imu");
    m["ax"] = a_y[0]; m["ay"] = a_y[1]; m["az"] = a_y[2]; m["gx"] = g_y[0]; m["gy"] = g_y[1]; m["gz"] = g_y[2];
  }
  if (now - tUwb >= 1000 / RATE_UWB_HZ) {
    tUwb = now;
    float x, y, z;
    if (readUwb(x, y, z)) { JsonObject m = a.add<JsonObject>(); header(m, "uwb"); m["entity"] = "crane"; m["id"] = CRANE_ID; m["x"] = x; m["y"] = y; m["z"] = z; }
  }
  if (now - tHoist >= 1000 / RATE_HOIST_HZ) {
    tHoist = now;
    float z, kg = 0;
    if (readHoistZ(z, kg)) { JsonObject m = a.add<JsonObject>(); header(m, "hoist"); m["z"] = z; m["loadKg"] = kg; }
  }
  if (now - tHb >= 1000 / RATE_HEARTBEAT_HZ) {
    tHb = now;
    JsonObject m = a.add<JsonObject>(); header(m, "heartbeat"); m["fw"] = "crane-node-0.1"; m["rssi"] = WiFi.RSSI();
  }
  if (a.size()) sendFrame(); else doc.clear();
}
