// Per-crane configuration. One ESP32 node per RTG; the same sketch runs on all of them.
#pragma once

#define WIFI_SSID      "yard-ot"
#define WIFI_PASS      "change-me"

// Server running Portwise Yard (see docs/hardware-integration.md). Plain ws:// inside the yard network;
// put a TLS-terminating proxy in front of it if the link leaves the site.
#define SERVER_HOST    "192.168.1.10"
#define SERVER_PORT    8787
#define SERVER_PATH    "/ingest"

#define DEVICE_ID      "esp32-rtg-a"   // unique per board
#define CRANE_ID       "RTG-A"         // which RTG this board is on (matches the server's block layout)
#define READER_ID      "rfid-rtg-a"    // spreader RFID antenna

// Encoder pins (quadrature A/B). Counts must be reported as *cumulative signed ticks* since power-on.
#define PIN_GANTRY_A   32
#define PIN_GANTRY_B   33
#define PIN_TROLLEY_A  25
#define PIN_TROLLEY_B  26
#define PIN_HOIST_A    27
#define PIN_HOIST_B    14

// Twist-lock and landing switches on the spreader (active low, internal pull-ups)
#define PIN_LOCKED     34
#define PIN_LANDED     35

// I2C IMU on the spreader
#define PIN_SDA        21
#define PIN_SCL        22

// IMU mounting: rotation from the sensor frame to the yard frame (X east, Y north, Z up) as a row-major 3x3 matrix.
// Identity means "sensor X points east, sensor Y north, sensor Z up". Measure this during commissioning
// (see docs/hardware-integration.md, "IMU orientation").
static const float IMU_R[9] = { 1, 0, 0,
                                0, 1, 0,
                                0, 0, 1 };

// Message rates (Hz)
#define RATE_ENCODER_HZ 20
#define RATE_IMU_HZ     50
#define RATE_UWB_HZ     10
#define RATE_HOIST_HZ   10
#define RATE_HEARTBEAT_HZ 1
