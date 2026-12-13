package mqtt

import "testing"

func TestRegionAllowlistIsOptional(t *testing.T) {
	if !regionAllowed(nil, "EU_WEST") || !regionAllowed(map[string]struct{}{}, "AU") {
		t.Fatal("empty allowlist did not accept a valid worldwide region")
	}
	allowlist := map[string]struct{}{"EU_WEST": {}}
	if !regionAllowed(allowlist, "EU_WEST") || regionAllowed(allowlist, "US_WEST") {
		t.Fatal("configured allowlist did not stay exact")
	}
}

type fixtureAck struct {
	*lifecycleToken
	results map[string]byte
}

func (a fixtureAck) Result() map[string]byte { return a.results }

func TestSubscriptionGrant(t *testing.T) {
	for _, qos := range []byte{0, 1, 2, 128, 255} {
		ack := fixtureAck{newLifecycleToken(), map[string]byte{"topic": qos}}
		if granted(ack, "topic") != (qos <= 2) || granted(ack, "absent") {
			t.Fatal("an invalid or denied SUBACK must not indicate a healthy feed")
		}
	}
}
