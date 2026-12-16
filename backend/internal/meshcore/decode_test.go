package meshcore

import "testing"

func TestParseOneBytePath(t *testing.T) {
	packet, err := Parse([]byte{byte(PayloadControl<<2) | 1, 2, 0xaa, 0xbb, 0x01})
	if err != nil {
		t.Fatal(err)
	}
	if packet.HashSize != 1 || packet.HopCount != 2 || len(packet.Path) != 2 || packet.Path[0] != "AA" {
		t.Fatalf("unexpected packet: %#v", packet)
	}
}

func TestFourBytePathOnlyAllowedForTrace(t *testing.T) {
	nonTrace, err := Parse([]byte{byte(PayloadControl<<2) | 1, 0xc1, 1, 2, 3, 4})
	if err != nil {
		t.Fatal(err)
	}
	if !nonTrace.InvalidForMap {
		t.Fatal("non-trace 4-byte path was accepted for map use")
	}
	trace, err := Parse([]byte{byte(PayloadTrace<<2) | 2, 1, 0x77, 0, 0, 0, 0, 0, 0, 0, 0, 2, 1, 2, 3, 4})
	if err != nil || trace.InvalidForMap || trace.HashSize != 4 || len(trace.Path) != 1 || trace.Path[0] != "01020304" {
		t.Fatalf("trace exception was rejected: %#v, %v", trace, err)
	}
}

func TestOnlySampledTraceHopsBecomePrefixes(t *testing.T) {
	for exponent := byte(0); exponent < 4; exponent++ {
		width := 1 << exponent
		raw := []byte{byte(PayloadTrace<<2) | 3, 1, 2, 3, 4, 1, 0xcc}
		raw = append(raw, make([]byte, 8)...)
		raw = append(raw, exponent)
		for i := 0; i < width; i++ {
			raw = append(raw, 0xaa)
		}
		raw = append(raw, make([]byte, width)...)
		packet, err := Parse(raw)
		if err != nil || packet.InvalidForMap || packet.HashSize != width || len(packet.Path) != 1 || packet.Path[0] != "AAAAAAAAAAAAAAAA"[:2*width] {
			t.Fatalf("width %d included a signal byte or a planned suffix, or omitted a traversed hop", width)
		}
	}
}

func TestUnprovenPathsAreNeverDecodedAsForwarders(t *testing.T) {
	for _, raw := range [][]byte{
		{0x0a, 0, 0, 0xaa},                               // Direct with no remaining instructions.
		{0x0a, 1, 0xaa, 0, 0xbb},                         // Remaining direct hop.
		{0x0b, 1, 2, 3, 4, 1, 0xaa, 0, 0xbb},             // Transport direct.
		{0x25, 1, 0xaa, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xbb}, // Flood trace.
		{0x26, 1, 0xaa},                                  // Missing trace header.
		{0x26, 1, 0xaa, 0, 0, 0, 0, 0, 0, 0, 0, 0},       // More samples than hops.
		{0x26, 1, 0xaa, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0xbb}, // Partial two-byte hash.
		{0x26, 0x41, 1, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3}, // Packed SNR count.
	} {
		if packet, err := Parse(raw); err == nil && (!packet.InvalidForMap || len(packet.Path) != 0) {
			t.Fatal("an unsupported or incomplete packet yielded path evidence")
		}
	}
}

func TestUnsupportedWireVersionAndOversizedFields(t *testing.T) {
	for _, raw := range [][]byte{
		{0x6d, 1, 0xaa},
		append([]byte{0x2d, 0x61}, make([]byte, 66)...),
		append([]byte{0x2d, 0}, make([]byte, 185)...),
	} {
		if _, err := Parse(raw); err == nil {
			t.Fatal("unsupported packet version or field size was accepted")
		}
	}
}

func TestSourceIdentitiesAreProtocolScoped(t *testing.T) {
	plain := Packet{PayloadType: PayloadPlainText, Payload: []byte{0, 0xaa, 1}}
	if prefix, ok := SourcePrefix(plain); !ok || prefix != "AA" {
		t.Fatalf("plain source prefix = %q, %v", prefix, ok)
	}
	key := make([]byte, 32)
	for index := range key {
		key[index] = byte(index + 1)
	}
	anon := Packet{PayloadType: PayloadAnonReq, Payload: append([]byte{0}, key...)}
	if got := SourcePublicKey(anon); len(got) != 64 {
		t.Fatalf("anonymous request source key length = %d", len(got))
	}
	if _, ok := SourcePrefix(Packet{PayloadType: PayloadGroupText, Payload: []byte{0, 0xaa}}); ok {
		t.Fatal("group text incorrectly exposed a source prefix")
	}
}
