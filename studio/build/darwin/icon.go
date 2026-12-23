// Prepare the shared PNG for the macOS iconset without changing the source.
package main

import (
	"log"
	"os"

	"github.com/devloom1024/refolio/studio/internal/dockicon"
)

func main() {
	if len(os.Args) != 3 {
		log.Fatal("usage: go run ./build/darwin <source.png> <output.png>")
	}
	src, err := os.ReadFile(os.Args[1])
	if err != nil {
		log.Fatal(err)
	}
	padded, err := dockicon.Pad(src)
	if err != nil {
		log.Fatal(err)
	}
	if err := os.WriteFile(os.Args[2], padded, 0o644); err != nil {
		log.Fatal(err)
	}
}
