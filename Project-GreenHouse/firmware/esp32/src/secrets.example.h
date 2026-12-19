// Copy to secrets.h (git-ignored), or better run `npm run firmware:secrets` from New/,
// which fills the broker account and CA from BE/broker/ and asks for the Wi-Fi.
#pragma once

#define WIFI_SSID "TEN_WIFI"
#define WIFI_PASS "MAT_KHAU_WIFI"
// Optional second network (for example the phone hotspot on demo day); leave "" if none.
#define WIFI_SSID_2 ""
#define WIFI_PASS_2 ""

// The MacBook running the broker: its .local name (works on any network) or its IP.
#define BROKER_HOST "ten-may.local"

// The Node's broker account (BE/broker/secrets/accounts.env: NODE_USER / NODE_PASS).
#define MQTT_USER "node-farmhouse-01"
#define MQTT_PASS "DOI_MAT_KHAU"

// Our own CA (BE/broker/certs/ca.crt). Only certificates it signed are trusted.
static const char CA_PEM[] = R"PEM(-----BEGIN CERTIFICATE-----
...
-----END CERTIFICATE-----
)PEM";
