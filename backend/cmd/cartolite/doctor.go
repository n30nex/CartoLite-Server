package main

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"net/url"
	"strings"
	"sync/atomic"
	"time"

	"github.com/n30nex/cartolite-server/backend/internal/config"
	"github.com/n30nex/cartolite-server/backend/internal/meshcore"
	"github.com/n30nex/cartolite-server/backend/internal/mqtt"
)

// This short-lived subscriber never starts the HTTP server or opens state.
// Send only fixed messages and counts to the operator, including on failure.
type sample struct {
	matched    atomic.Int64
	positioned atomic.Int64
	packets    atomic.Int64
	adverts    atomic.Int64
}

func (s *sample) observe(m mqtt.Message) bool {
	s.matched.Add(1)
	if m.Retained || (m.ReportedAt > 0 && m.ReceivedAt-m.ReportedAt > mqtt.MaxLiveDelay.Milliseconds()) {
		return true
	}
	if m.Topic.Kind == "status" || m.Topic.Kind == "packets" {
		if _, _, ok := mqtt.Coordinates(m.Payload); ok {
			s.positioned.Add(1)
		}
	}
	if m.Topic.Kind != "packets" {
		return true
	}
	packet, err := meshcore.ParseHex(m.RawHex)
	if err != nil || packet.InvalidForMap {
		return true
	}
	s.packets.Add(1)
	if packet.PayloadType == meshcore.PayloadAdvert {
		ad, ok, err := meshcore.ParseAdvert(packet.Payload)
		if err == nil && ok && ad.Latitude != nil && ad.Longitude != nil {
			s.adverts.Add(1)
		}
	}
	return true
}

func (s *sample) result(out io.Writer, status mqtt.Status) int {
	fmt.Fprintf(out, "Connected %t | Subscribed %t | Matched %d | Outside regions %d | Invalid envelopes %d\n",
		status.Connected, status.Subscribed, s.matched.Load(), status.DeniedRegions, status.Malformed)
	fmt.Fprintf(out, "Recent packets %d | Positioned sources %d | Positioned adverts %d\n",
		s.packets.Load(), s.positioned.Load(), s.adverts.Load())
	switch {
	case !status.Connected:
		fmt.Fprintln(out, "Broker unavailable. Check its address, Docker network, login and TLS settings.")
	case !status.Subscribed:
		fmt.Fprintln(out, "Connected without an accepted subscription. Check read permissions and MQTT_TOPIC.")
	case s.matched.Load() == 0 && status.DeniedRegions > 0:
		fmt.Fprintln(out, "Traffic arrived outside REGION_ALLOWLIST. Check exact region labels.")
	case s.matched.Load() == 0 && status.Malformed > 0:
		fmt.Fprintln(out, "Messages arrived. Check the standard MeshCore topic structure and envelope size.")
	case s.matched.Load() == 0:
		fmt.Fprintln(out, "Quiet sample. Check the publisher, topic and read permissions, then retry during activity.")
		return 2
	case s.packets.Load() == 0:
		fmt.Fprintln(out, "No recent decodable packet. Check the packets subtopic, timestamps and bridge output.")
		return 2
	case s.adverts.Load()+s.positioned.Load() == 0:
		fmt.Fprintln(out, "Packets received. Wait for a positioned advert or observer status to populate the map.")
		return 2
	default:
		fmt.Fprintln(out, "Recent packets and position data received. Check /readyz on the running instance.")
		return 0
	}
	return 1
}

func doctor(out io.Writer, duration time.Duration) int {
	cfg, err := config.Load(version, gitSHA)
	if err != nil || !cfg.MQTTEnabled {
		fmt.Fprintln(out, "Check required configuration, MQTT settings, optional pages and basemap settings.")
		return 1
	}
	u, err := url.Parse(cfg.MQTTBrokerURL)
	if err != nil || u.Hostname() == "" || u.User != nil || strings.HasPrefix(cfg.MQTTTopic, "$") {
		fmt.Fprintln(out, "Use a broker URL without credentials and an ordinary, non-shared subscription.")
		return 1
	}
	if u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1" || u.Hostname() == "::1" {
		fmt.Fprintln(out, "Loopback points inside this container. Use the broker service name or a reachable private host address.")
	}
	// A diagnostic must never evict the running client, even with an explicit ID.
	id, err := config.NewClientID()
	if err != nil {
		fmt.Fprintln(out, "Could not create an independent MQTT session.")
		return 1
	}
	ctx, cancel := context.WithTimeout(context.Background(), duration)
	defer cancel()
	var counts sample
	sub := mqtt.NewClient(mqtt.ClientConfig{
		Enabled: true, BrokerURL: cfg.MQTTBrokerURL, Topic: cfg.MQTTTopic, ClientID: id,
		Username: cfg.MQTTUsername, Password: cfg.MQTTPassword, Regions: cfg.Regions,
	}, slog.New(slog.NewTextHandler(io.Discard, nil)), counts.observe, nil)
	fmt.Fprintln(out, "Checking MQTT with a temporary read-only subscription for up to 20 seconds.")
	sub.Start(ctx)
	ticker := time.NewTicker(200 * time.Millisecond)
	defer ticker.Stop()
	var status mqtt.Status
	for {
		select {
		case <-ctx.Done():
			return counts.result(out, status)
		case <-ticker.C:
			if ctx.Err() != nil {
				return counts.result(out, status)
			}
			status = sub.Status()
			if status.Subscribed && counts.adverts.Load() > 0 {
				return counts.result(out, status)
			}
		}
	}
}
