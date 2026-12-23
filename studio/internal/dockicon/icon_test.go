package dockicon

import (
	"bytes"
	"image"
	"image/png"
	"math"
	"os"
	"testing"
)

func TestDockArtworkFitsAndStaysCentered(t *testing.T) {
	for _, path := range []string{"../../build/appicon.png", "../../cmd/desktop/assets/appicon.png"} {
		t.Run(path, func(t *testing.T) {
			src, err := os.ReadFile(path)
			if err != nil {
				t.Fatal(err)
			}
			data, err := Pad(src)
			if err != nil {
				t.Fatal(err)
			}
			icon, err := png.Decode(bytes.NewReader(data))
			if err != nil {
				t.Fatal(err)
			}
			// Exclude the soft shadow when measuring the rounded square.
			var body image.Rectangle
			for y := range icon.Bounds().Dy() {
				for x := range icon.Bounds().Dx() {
					if _, _, _, alpha := icon.At(x, y).RGBA(); alpha >= 0x8000 {
						body = body.Union(image.Rect(x, y, x+1, y+1))
					}
				}
			}
			size := icon.Bounds().Dx()
			margin := int(math.Round(float64(size) * 100 / 1024))
			if want := icon.Bounds().Inset(margin); body != want {
				t.Fatalf("body = %v, want %v", body, want)
			}
			if _, _, _, alpha := icon.At(size/2, 0).RGBA(); alpha != 0 {
				t.Fatal("expected transparent padding")
			}
		})
	}
}
