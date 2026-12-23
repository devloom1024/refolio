//go:build darwin && cgo

package main

/*
#cgo CFLAGS: -x objective-c
#cgo LDFLAGS: -framework AppKit
#import <AppKit/AppKit.h>

static void applyWindowAppearance(void *handle, int mode) {
	NSWindow *window = (NSWindow *)handle;
	NSAppearance *appearance = nil;
	if (mode == 1) appearance = [NSAppearance appearanceNamed:NSAppearanceNameAqua];
	if (mode == 2) appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
	window.appearance = appearance;
	window.opaque = YES;

	// Match the rail's light and dark --sidebar colours at the rounded window edge.
	window.backgroundColor = [NSColor colorWithName:nil dynamicProvider:^NSColor *(NSAppearance *current) {
		NSAppearanceName match = [current bestMatchFromAppearancesWithNames:@[NSAppearanceNameAqua, NSAppearanceNameDarkAqua]];
		CGFloat channel = [match isEqualToString:NSAppearanceNameDarkAqua] ? 23.0 / 255 : 250.0 / 255;
		return [NSColor colorWithSRGBRed:channel green:channel blue:channel alpha:1];
	}];
}
*/
import "C"

import "github.com/wailsapp/wails/v3/pkg/application"

func configureWindowAppearance(app *application.App, window *application.WebviewWindow) {
	// Start opaque while the webview loads the saved appearance.
	window.SetBackgroundColour(application.NewRGB(250, 250, 250))
	app.Event.On("studio:appearance", func(event *application.CustomEvent) {
		if event.Sender != window.Name() {
			return
		}
		var mode C.int
		switch event.Data {
		case "system":
			mode = 0
		case "light":
			mode = 1
		case "dark":
			mode = 2
		default:
			return
		}
		application.InvokeSync(func() {
			if handle := window.NativeWindow(); handle != nil {
				C.applyWindowAppearance(handle, mode)
			}
		})
	})
}
