package config

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

const (
	AppID           = "refolio"
	DefaultVersion  = "0.8.0"
	DefaultHost     = "127.0.0.1"
	DefaultPortFrom = 18475
	DefaultPortTo   = 18479
)

// Version may be overridden at build time via:
// -ldflags "-X github.com/devloom1024/refolio/studio/internal/config.Version=..."
var Version = DefaultVersion

type Mode string

const (
	ModeLocal   Mode = "local"
	ModeDesktop Mode = "desktop"
	ModeRemote  Mode = "remote"
)

type Config struct {
	Mode           Mode
	Host           string
	Port           int // 0 means auto-select within [PortFrom, PortTo]
	PortFrom       int
	PortTo         int
	DataDir        string
	WorkspaceDir   string
	Version        string
	StaticTokens   []string
	AllowedOrigins []string
	// LocalSessionToken allows the local desktop/web frontend served from the same Refolio
	// process to authenticate via a per-process local session token.
	LocalSessionToken string
}

func DefaultDataDir() string {
	if env := strings.TrimSpace(os.Getenv("REFOLIO_DATA_DIR")); env != "" {
		return env
	}
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return filepath.Join(".", "data")
	}
	return filepath.Join(home, ".refolio")
}

func DefaultWorkspaceDir(dataDir string) string {
	if env := strings.TrimSpace(os.Getenv("REFOLIO_WORKSPACE_DIR")); env != "" {
		return env
	}
	if strings.TrimSpace(dataDir) == "" {
		dataDir = DefaultDataDir()
	}
	return filepath.Join(dataDir, "workspace")
}

func DefaultLocalConfig() Config {
	port := DefaultPortFrom
	if raw := strings.TrimSpace(os.Getenv("REFOLIO_PORT")); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil && parsed >= 0 {
			port = parsed
		}
	}
	host := DefaultHost
	if env := strings.TrimSpace(os.Getenv("REFOLIO_HOST")); env != "" {
		host = env
	}
	var tokens []string
	if env := strings.TrimSpace(os.Getenv("REFOLIO_AUTH_TOKEN")); env != "" {
		for _, part := range strings.Split(env, ",") {
			if t := strings.TrimSpace(part); t != "" {
				tokens = append(tokens, t)
			}
		}
	}
	var allowed []string
	if env := strings.TrimSpace(os.Getenv("REFOLIO_ALLOWED_ORIGINS")); env != "" {
		for _, part := range strings.Split(env, ",") {
			if o := strings.TrimSpace(part); o != "" {
				allowed = append(allowed, o)
			}
		}
	}
	ver := strings.TrimSpace(Version)
	if ver == "" {
		ver = DefaultVersion
	}
	dataDir := DefaultDataDir()
	return Config{
		Mode:           ModeLocal,
		Host:           host,
		Port:           port,
		PortFrom:       DefaultPortFrom,
		PortTo:         DefaultPortTo,
		DataDir:        dataDir,
		WorkspaceDir:   strings.TrimSpace(os.Getenv("REFOLIO_WORKSPACE_DIR")),
		Version:        ver,
		StaticTokens:   tokens,
		AllowedOrigins: allowed,
	}
}
