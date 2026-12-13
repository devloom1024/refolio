package workspace

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

// PickDirectoryResult represents the outcome of invoking the native OS folder picker.
type PickDirectoryResult struct {
	Path      string `json:"path,omitempty"`
	Cancelled bool   `json:"cancelled,omitempty"`
}

// PickLocalDirectory opens the operating system's native directory chooser dialog
// (Finder on macOS, FolderBrowserDialog on Windows, zenity/kdialog on Linux).
func PickLocalDirectory(ctx context.Context, prompt string) (PickDirectoryResult, error) {
	if strings.TrimSpace(prompt) == "" {
		prompt = "选择或新建 Refolio 工作区文件夹"
	}
	if ctx == nil {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(context.Background(), 5*time.Minute)
		defer cancel()
	}

	switch runtime.GOOS {
	case "darwin":
		safePrompt := strings.ReplaceAll(strings.ReplaceAll(prompt, `\`, `\\`), `"`, `\"`)
		script := fmt.Sprintf(`POSIX path of (choose folder with prompt "%s")`, safePrompt)
		cmd := exec.CommandContext(ctx, "osascript", "-e", script)
		var stdout, stderr bytes.Buffer
		cmd.Stdout = &stdout
		cmd.Stderr = &stderr
		if err := cmd.Run(); err != nil {
			errText := stderr.String()
			// macOS AppleScript returns error -128 when the user clicks Cancel.
			if strings.Contains(errText, "-128") || strings.Contains(strings.ToLower(errText), "cancel") {
				return PickDirectoryResult{Cancelled: true}, nil
			}
			return PickDirectoryResult{}, fmt.Errorf("打开系统文件夹选择器失败: %s", strings.TrimSpace(errText))
		}
		chosen := filepath.Clean(strings.TrimSpace(stdout.String()))
		if chosen == "" || chosen == "." {
			return PickDirectoryResult{Cancelled: true}, nil
		}
		return PickDirectoryResult{Path: chosen}, nil

	case "windows":
		safePrompt := strings.ReplaceAll(prompt, `'`, `''`)
		ps := fmt.Sprintf(
			`Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = '%s'; $d.ShowNewFolderButton = $true; if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.SelectedPath }`,
			safePrompt,
		)
		cmd := exec.CommandContext(ctx, "powershell", "-NoProfile", "-NonInteractive", "-STA", "-Command", ps)
		var stdout, stderr bytes.Buffer
		cmd.Stdout = &stdout
		cmd.Stderr = &stderr
		if err := cmd.Run(); err != nil {
			return PickDirectoryResult{}, fmt.Errorf("打开系统文件夹选择器失败: %s", strings.TrimSpace(stderr.String()))
		}
		chosen := strings.TrimSpace(stdout.String())
		if chosen == "" {
			return PickDirectoryResult{Cancelled: true}, nil
		}
		return PickDirectoryResult{Path: filepath.Clean(chosen)}, nil

	default:
		if _, err := exec.LookPath("zenity"); err == nil {
			cmd := exec.CommandContext(ctx, "zenity", "--file-selection", "--directory", "--title="+prompt)
			var stdout bytes.Buffer
			cmd.Stdout = &stdout
			if err := cmd.Run(); err != nil {
				return PickDirectoryResult{Cancelled: true}, nil
			}
			chosen := strings.TrimSpace(stdout.String())
			if chosen == "" {
				return PickDirectoryResult{Cancelled: true}, nil
			}
			return PickDirectoryResult{Path: filepath.Clean(chosen)}, nil
		}
		if _, err := exec.LookPath("kdialog"); err == nil {
			cmd := exec.CommandContext(ctx, "kdialog", "--getexistingdirectory", "--title", prompt)
			var stdout bytes.Buffer
			cmd.Stdout = &stdout
			if err := cmd.Run(); err != nil {
				return PickDirectoryResult{Cancelled: true}, nil
			}
			chosen := strings.TrimSpace(stdout.String())
			if chosen == "" {
				return PickDirectoryResult{Cancelled: true}, nil
			}
			return PickDirectoryResult{Path: filepath.Clean(chosen)}, nil
		}
		return PickDirectoryResult{}, errors.New("当前系统未检测到图形化文件夹选择器（zenity / kdialog）")
	}
}
