package engine

import (
	"testing"
	"time"

	"github.com/n30nex/cartolite-server/backend/internal/mqtt"
)

func TestDirectInstructionsAndSignalBytesNeverBecomeRoutes(t *testing.T) {
	state := newTestEngine(t)
	now := time.Now().UnixMilli()
	relay, _ := state.upsertNode("YKF", "AA112233", "Relay", "repeater", false, 43.4, -80.4, true, now)
	state.upsertNode("YKF", "BB112233", "Other", "repeater", false, 43.45, -80.45, true, now)
	observer, _ := state.upsertNode("YKF", "CC112233", "Receiver", "companion", true, 43.5, -80.5, true, now)
	var packets []PacketEventV2
	state.SetPublisher(func(event Event) {
		if packet, ok := event.Data.(PacketEventV2); ok {
			packets = append(packets, packet)
		}
	})
	rssi := -70.0
	message := mqtt.Message{Topic: mqtt.Topic{Region: "YKF", PublisherKey: observer.Key, Kind: "packets"}, HeardAt: now, RSSI: &rssi}
	for _, raw := range []string{
		"0A01AA00BB010203",                   // Remaining direct hop and known source.
		"0B0102030401AA00BB010203",           // Same, with transport codes.
		"0A0000AA010203",                     // No remaining hop, known source.
		"2601BB",                             // SNR without a trace header.
		"2501AA",                             // Unsupported flood trace.
		"2600" + "000000000000000000" + "AA", // Untraversed plan.
	} {
		message.RawHex = raw
		packets = nil
		state.process(message)
		if len(state.routes) != 0 || len(packets) != 1 || packets[0].Mode != "observer" || len(packets[0].Segments) != 0 {
			t.Fatal("an unverified instruction or signal byte became a live hop")
		}
	}

	// One sample whose value collides with the next, still-planned repeater.
	message.RawHex = "2601BB" + "000000000000000000" + "AABB"
	packets = nil
	state.process(message)
	routeID := routePublicID(nodePublicID(relay), nodePublicID(observer))
	if len(state.routes) != 1 || state.routes[routeID] == nil || len(packets) != 1 || packets[0].PayloadType != "Trace" || len(packets[0].Segments) != 1 {
		t.Fatal("trace did not yield exactly the single completed forwarder-to-observer segment")
	}
	if segment := packets[0].Segments[0]; segment.FromID != nodePublicID(relay) || segment.ToID != nodePublicID(observer) {
		t.Fatal("trace animation would use the wrong direction")
	}
	if err := writeCheckpoint(state.checkpoint, state.nodes, state.routes); err != nil {
		t.Fatal(err)
	}
	restored, err := New(Options{Checkpoint: state.checkpoint})
	if err != nil || len(restored.routes) != 1 || restored.routes[routeID] == nil || restored.lastPacket != 0 {
		t.Fatal("checkpoint restored an unobserved hop or fabricated a live event")
	}
	message.HeardAt++
	message.RawHex = "2E01AA"
	restored.process(message)
	if route := restored.routes[routeID]; route.PacketCount != 1 || route.LastHeard != now || route.LastKind != "Trace" {
		t.Fatal("direct packet refreshed an existing aggregate route")
	}
}

func TestTraceRequiresExactFullWidthMatch(t *testing.T) {
	state := newTestEngine(t)
	now := time.Now().UnixMilli()
	relay, _ := state.upsertNode("YKF", "AA11223344556677", "Relay", "repeater", false, 43.4, -80.4, true, now)
	state.upsertNode("YKF", "AA11223399999999", "Other", "repeater", false, 43.45, -80.45, true, now)
	observer, _ := state.upsertNode("YKF", "CC112233", "Receiver", "companion", true, 43.5, -80.5, true, now)
	rssi := -70.0
	message := mqtt.Message{Topic: mqtt.Topic{Region: "YKF", PublisherKey: observer.Key, Kind: "packets"}, HeardAt: now, RSSI: &rssi}
	for _, plan := range []string{"02AA112233", "03AA11223300000000"} {
		message.RawHex = "2601BB" + "0000000000000000" + plan
		state.process(message)
		if len(state.routes) != 0 {
			t.Fatal("ambiguous or missing trace prefix produced a route")
		}
	}
	message.RawHex = "2601BB" + "000000000000000003" + relay.Key
	state.process(message)
	if len(state.routes) != 1 || state.routes[routePublicID(nodePublicID(relay), nodePublicID(observer))] == nil {
		t.Fatal("exact eight-byte trace hash failed to distinguish two shared prefixes")
	}
}

func TestPublicAliasesCannotBypassRegionalRouteChecks(t *testing.T) {
	state := newTestEngine(t)
	now := time.Now().UnixMilli()
	state.upsertNode("YKF", "AA112233", "Relay", "repeater", false, 43.4, -80.4, true, now)
	state.upsertNode("YKF", "CC112233", "Receiver", "companion", true, 43.5, -80.5, true, now)
	rssi := -70.0
	message := mqtt.Message{Topic: mqtt.Topic{Region: "YKF", PublisherKey: "CC112233", Kind: "packets"}, HeardAt: now, RSSI: &rssi, RawHex: "2D01AA"}
	state.upsertNode("YYZ", "AA112233", "Current", "companion", false, 43.4, -80.4, true, now+1)
	state.process(message)
	if len(state.routes) != 0 {
		t.Fatal("old regional role supplied a non-forwarding public relay")
	}
	state.upsertNode("YYZ", "AA112233", "Current", "repeater", false, 49.2, -123.1, true, now+2)
	state.process(message)
	if len(state.routes) != 0 {
		t.Fatal("public aliases would draw a segment beyond the distance gate")
	}
	state.upsertNode("YYZ", "AA112233", "Current", "repeater", false, 43.41, -80.41, true, now+3)
	state.process(message)
	if len(state.routes) != 1 {
		t.Fatal("compatible public alias hid a valid regional hop")
	}
}

func TestInvalidFrameDoesNotRefreshObserver(t *testing.T) {
	state := newTestEngine(t)
	now := time.Now().UnixMilli()
	observer, _ := state.upsertNode("YKF", "CC112233", "Receiver", "companion", true, 43.5, -80.5, true, now)
	for _, raw := range []string{"", "2D02AA", "6D01AA"} {
		state.process(mqtt.Message{Topic: mqtt.Topic{Region: "YKF", PublisherKey: observer.Key, Kind: "packets"}, HeardAt: now + 1000, RawHex: raw, ObserverName: "Unexpected"})
		if observer.LastSeen != now || observer.Label != "Receiver" || state.lastPacket != 0 {
			t.Fatal("a malformed frame changed live observer metadata")
		}
	}
}

func TestBulkExpiryReselectsOnlySurvivingAliases(t *testing.T) {
	state := newTestEngine(t)
	now := time.Now().UnixMilli()
	expired := now - nodeRetentionWindow.Milliseconds() - 1
	old, _ := state.upsertNode("YKF", "AA112233", "Old", "repeater", false, 43.4, -80.4, true, expired)
	alias, _ := state.upsertNode("YYZ", old.Key, "Current", "unknown", true, 0, 0, false, now)
	orphan, _ := state.upsertNode("YKF", "BB112233", "Old", "repeater", false, 43.4, -80.4, true, expired)
	healthy, _ := state.upsertNode("YKF", "CC112233", "Current", "repeater", false, 43.4, -80.4, true, now)
	if state.nodeIDs[nodePublicID(old)] != old {
		t.Fatal("expected the positioned alias to be preferred until it expires")
	}
	if _, count := state.pruneDurableState(now); count != 2 {
		t.Fatalf("expired %d aliases, want two", count)
	}
	if state.nodeIDs[nodePublicID(old)] != alias || state.nodeIDs[nodePublicID(orphan)] != nil || state.nodeIDs[nodePublicID(healthy)] != healthy {
		t.Fatal("bulk pruning lost or retained an incorrect public alias")
	}
}
