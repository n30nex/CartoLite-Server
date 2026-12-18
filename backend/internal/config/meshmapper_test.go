package config

import (
	"strings"
	"testing"
)

func TestMeshMapperEnvironment(t *testing.T) {
	t.Setenv("MQTT_ENABLED", "false")
	t.Setenv("BEACON_ORIGIN", "")
	t.Setenv("MESHMAPPER_REGION", "")
	t.Setenv("MESHMAPPER_API_KEY", "")
	cfg, err := Load("test", "abc")
	if err != nil || cfg.MeshMapper != nil {
		t.Fatal("default must not make regional requests")
	}
	t.Setenv("MESHMAPPER_REGION", "AAA")
	if _, err := Load("test", "abc"); err == nil {
		t.Fatal("regional lookup without credentials")
	}
	const key = "synthetic-credential"
	t.Setenv("MESHMAPPER_API_KEY", key)
	cfg, err = Load("test", "abc")
	if err != nil || cfg.MeshMapper == nil {
		t.Fatal("regional settings did not enable direct lookup only")
	}
	t.Setenv("MESHMAPPER_REGION", "https://aaa.example")
	if _, err := Load("test", "abc"); err == nil || strings.Contains(err.Error(), key) {
		t.Fatal("invalid host accepted or key exposed")
	}
	t.Setenv("MESHMAPPER_REGION", "")
	if _, err := Load("test", "abc"); err == nil || strings.Contains(err.Error(), key) {
		t.Fatal("missing regional target or key exposed")
	}
}
