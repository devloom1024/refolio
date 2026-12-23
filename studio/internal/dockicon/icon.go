// Package dockicon prepares Refolio's shared artwork for macOS only.
package dockicon

import (
	"bytes"
	"image"
	"image/draw"
	"image/png"
	"math"
)

// Pad adds transparent space around the complete artwork, including its shadow.
// Both source PNGs have a 896/1024 body. Target 824/1024, leaving resampling
// to iconutil's input generator or AppKit so the artwork is only scaled once.
func Pad(data []byte) ([]byte, error) {
	src, err := png.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	const sourceBody, dockBody = 896, 824
	margin := int(math.Round(float64(src.Bounds().Dx()) * (sourceBody - dockBody) / (2 * dockBody)))
	dst := image.NewNRGBA(src.Bounds().Inset(-margin))
	draw.Draw(dst, src.Bounds(), src, src.Bounds().Min, draw.Src)
	var buf bytes.Buffer
	if err := png.Encode(&buf, dst); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}
