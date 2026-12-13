package main

import (
	"bytes"
	"encoding/binary"
	"encoding/hex"
	"strings"
	"testing"
	"time"

	"github.com/n30nex/cartolite-server/backend/internal/mqtt"
)

func TestDoctorStates(t *testing.T) {
	for _, tc := range []struct {
		status mqtt.Status
		part   string
		code   int
	}{
		{mqtt.Status{}, "unavailable", 1},
		{mqtt.Status{Connected: true}, "accepted subscription", 1},
		{mqtt.Status{Connected: true, Subscribed: true}, "Quiet sample", 2},
		{mqtt.Status{Connected: true, Subscribed: true, DeniedRegions: 2}, "REGION_ALLOWLIST", 1},
		{mqtt.Status{Connected: true, Subscribed: true, Malformed: 1}, "standard MeshCore", 1},
	} {
		var output bytes.Buffer
		var counts sample
		if counts.result(&output, tc.status) != tc.code || !strings.Contains(output.String(), tc.part) {
			t.Fatal("incorrect diagnostic")
		}
	}
}

func TestDoctorPrivateSample(t *testing.T) {
	var output bytes.Buffer
	var counts sample
	status := mqtt.Status{Connected: true, Subscribed: true}
	packet := make([]byte, 111)
	packet[0], packet[102] = 0x11, 0x12
	binary.LittleEndian.PutUint32(packet[103:], 42000000)
	binary.LittleEndian.PutUint32(packet[107:], 17000000)
	m := mqtt.Message{Topic: mqtt.Topic{Kind: "packets"}, ObserverName: "sensitive-label", RawHex: hex.EncodeToString(packet)}
	m.Retained = true
	counts.observe(m)
	m.Retained = false
	m.ReceivedAt, m.ReportedAt = 600000, 1
	counts.observe(m)
	if counts.result(&output, status) != 2 || counts.adverts.Load() != 0 {
		t.Fatal("retained or late message counted as live")
	}
	m.ReportedAt = m.ReceivedAt
	counts.observe(m)
	if counts.result(&output, status) != 0 || counts.adverts.Load() != 1 {
		t.Fatal("positioned advert missed")
	}
	if strings.Contains(output.String(), m.ObserverName) || strings.Contains(output.String(), m.RawHex) {
		t.Fatal("diagnostic contained private input")
	}
}

func TestDoctorRejectsSharedOrEmbeddedIdentity(t *testing.T) {
	t.Setenv("MQTT_ENABLED", "true")
	t.Setenv("MQTT_BROKER_URL", "tcp://localhost:1883")
	t.Setenv("MQTT_TOPIC", "$share/private/meshcore/#")
	var output bytes.Buffer
	if doctor(&output, time.Millisecond) != 1 || strings.Contains(output.String(), "private") {
		t.Fatal("shared subscription handling failed")
	}
	t.Setenv("MQTT_TOPIC", "meshcore/#")
	t.Setenv("MQTT_BROKER_URL", "tcp://user:private@localhost:1883")
	if doctor(&output, time.Millisecond) != 1 || strings.Contains(output.String(), "private") {
		t.Fatal("credentials must stay private")
	}
}
