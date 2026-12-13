package config

import "testing"

func TestPresentation(t *testing.T) {
	t.Setenv("PUBLIC_INSTANCE_NAME", "  Îles & Coast  ")
	t.Setenv("PUBLIC_MAP_HOME", "179.5, -20, 8")
	name, home, err := presentation()
	if err != nil || name != "Îles & Coast" || home != "179.5,-20,8" {
		t.Fatal("invalid public presentation defaults")
	}
	for _, invalid := range []string{"-181,0,1", "0,86,4", "0,0,NaN", "1,2", "0,0,20"} {
		t.Setenv("PUBLIC_MAP_HOME", invalid)
		if _, _, err := presentation(); err == nil {
			t.Fatal("invalid map bounds accepted")
		}
	}
	t.Setenv("PUBLIC_MAP_HOME", "")
	t.Setenv("PUBLIC_INSTANCE_NAME", "<script>")
	if _, _, err := presentation(); err == nil {
		t.Fatal("unsafe name accepted")
	}
}
