/*
 * Portwise Yard - RFID gate reader (ESP32). REFERENCE SKETCH, not compiled or run on hardware here.
 * A truck passing the portal makes the UHF reader report the container's EPC; this node forwards it.
 * The server then registers the container at the gate, assigns a slot, and the planner/crane jobs follow.
 * Set GATE_LOCATION to "gate-in" or "gate-out" per portal.
 */
#include <WiFi.h>
#include <ArduinoWebsockets.h>
#include <ArduinoJson.h>

using namespace websockets;
WebsocketsClient ws;

const char *WIFI_SSID = "yard-ot", *WIFI_PASS = "change-me";
const char *SERVER_URL = "ws://192.168.1.10:8787/ingest";
const char *DEVICE_ID = "gate-in-1", *READER_ID = "gate-in-1", *GATE_LOCATION = "gate-in";

// TODO: read your reader's UART protocol and return an EPC hex string (upper case) when a tag is seen.
bool readTag(String &epc, int &rssi) { return false; }

static String lastEpc; static uint32_t lastAt, lastBeat;

void setup() {
  Serial.begin(115200);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  while (WiFi.status() != WL_CONNECTED) delay(300);
  while (!ws.connect(SERVER_URL)) delay(1000);
}

void loop() {
  if (!ws.available()) { while (!ws.connect(SERVER_URL)) delay(1000); }
  ws.poll();
  String epc; int rssi;
  if (readTag(epc, rssi) && !(epc == lastEpc && millis() - lastAt < 5000)) {   // de-duplicate repeated reads of one tag
    lastEpc = epc; lastAt = millis();
    JsonDocument d; JsonObject m = d.to<JsonArray>().add<JsonObject>();
    m["v"] = 1; m["dev"] = DEVICE_ID; m["type"] = "rfid"; m["reader"] = READER_ID; m["location"] = GATE_LOCATION; m["tag"] = epc; m["rssi"] = rssi;
    String out; serializeJson(d, out); ws.send(out);
  }
  // A reader is silent between trucks, so it sends a heartbeat every 5 s. The Home page's sensor check uses it to tell "idle" from "dead".
  if (millis() - lastBeat >= 5000) {
    lastBeat = millis();
    JsonDocument d; JsonObject m = d.to<JsonArray>().add<JsonObject>();
    m["v"] = 1; m["dev"] = DEVICE_ID; m["type"] = "heartbeat"; m["fw"] = "gate-0.1"; m["rssi"] = WiFi.RSSI();
    String out; serializeJson(d, out); ws.send(out);
  }
}
