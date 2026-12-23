//go:build !darwin || !cgo

package main

import "github.com/wailsapp/wails/v3/pkg/application"

func configureWindowAppearance(*application.App, *application.WebviewWindow) {}
