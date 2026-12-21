package credentials

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

var ErrNotFound = errors.New("credential record not found")

type TokenRecord struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	Scope      string `json:"scope"`
	CreatedAt  string `json:"createdAt"`
	LastUsedAt string `json:"lastUsedAt,omitempty"`
}

type storedToken struct {
	TokenRecord
	TokenHash string `json:"tokenHash"`
}

type filePayload struct {
	Version           int           `json:"version"`
	InstanceID        string        `json:"instanceId"`
	Tokens            []storedToken `json:"tokens,omitempty"`
	LastActiveProject string        `json:"lastActiveProject,omitempty"`
	ActiveWorkspace   string        `json:"activeWorkspace,omitempty"`
	RecentWorkspaces  []string      `json:"recentWorkspaces,omitempty"`
}

// Store persists sensitive machine-local credentials (API token hashes, instance ID,
// and local preferences) strictly outside any Git workspace repository.
type Store struct {
	mu   sync.RWMutex
	path string
	data filePayload
}

func nowISO() string {
	return time.Now().UTC().Format(time.RFC3339Nano)
}

func randomHex(nBytes int) (string, error) {
	buf := make([]byte, nBytes)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}

func hashToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

func Open(filePath string) (*Store, error) {
	if strings.TrimSpace(filePath) == "" {
		return nil, errors.New("credentials path is required")
	}
	if err := os.MkdirAll(filepath.Dir(filePath), 0o700); err != nil {
		return nil, fmt.Errorf("create credentials dir: %w", err)
	}

	s := &Store{
		path: filePath,
		data: filePayload{Version: 1},
	}

	raw, err := os.ReadFile(filePath)
	if err != nil {
		if !errors.Is(err, os.ErrNotExist) {
			return nil, fmt.Errorf("read credentials: %w", err)
		}
	} else if len(strings.TrimSpace(string(raw))) > 0 {
		if err := json.Unmarshal(raw, &s.data); err != nil {
			return nil, fmt.Errorf("parse credentials: %w", err)
		}
		if s.data.Version == 0 {
			s.data.Version = 1
		}
	}

	if strings.TrimSpace(s.data.InstanceID) == "" {
		suffix, err := randomHex(12)
		if err != nil {
			return nil, err
		}
		s.data.InstanceID = "refolio_" + suffix
		if err := s.saveLocked(); err != nil {
			return nil, err
		}
	}

	return s, nil
}

func (s *Store) Path() string {
	return s.path
}

func (s *Store) saveLocked() error {
	bytes, err := json.MarshalIndent(s.data, "", "  ")
	if err != nil {
		return err
	}
	bytes = append(bytes, '\n')

	dir := filepath.Dir(s.path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".credentials-*.tmp")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	if err := tmp.Chmod(0o600); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpPath)
		return err
	}
	if _, err := tmp.Write(bytes); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpPath)
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	if err := os.Rename(tmpPath, s.path); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	return nil
}

func (s *Store) GetOrCreateInstanceID() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.data.InstanceID
}

func (s *Store) CreateToken(name, scope string) (plainToken string, rec TokenRecord, err error) {
	if strings.TrimSpace(name) == "" {
		name = "API Client"
	}
	if strings.TrimSpace(scope) == "" {
		scope = "full"
	}
	idHex, err := randomHex(8)
	if err != nil {
		return "", TokenRecord{}, err
	}
	secretHex, err := randomHex(24)
	if err != nil {
		return "", TokenRecord{}, err
	}
	plainToken = "rfl_" + secretHex
	rec = TokenRecord{
		ID:        "tok_" + idHex,
		Name:      strings.TrimSpace(name),
		Scope:     strings.TrimSpace(scope),
		CreatedAt: nowISO(),
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	s.data.Tokens = append([]storedToken{{
		TokenRecord: rec,
		TokenHash:   hashToken(plainToken),
	}}, s.data.Tokens...)
	if err := s.saveLocked(); err != nil {
		return "", TokenRecord{}, err
	}
	return plainToken, rec, nil
}

func (s *Store) ValidateToken(plainToken string) (TokenRecord, bool, error) {
	trimmed := strings.TrimSpace(plainToken)
	if trimmed == "" {
		return TokenRecord{}, false, nil
	}
	targetHash := hashToken(trimmed)

	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.data.Tokens {
		if subtle.ConstantTimeCompare([]byte(s.data.Tokens[i].TokenHash), []byte(targetHash)) == 1 {
			s.data.Tokens[i].LastUsedAt = nowISO()
			_ = s.saveLocked()
			return s.data.Tokens[i].TokenRecord, true, nil
		}
	}
	return TokenRecord{}, false, nil
}

func (s *Store) ListTokens() []TokenRecord {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]TokenRecord, 0, len(s.data.Tokens))
	for _, t := range s.data.Tokens {
		out = append(out, t.TokenRecord)
	}
	return out
}

func (s *Store) RevokeToken(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i, t := range s.data.Tokens {
		if t.ID == id {
			s.data.Tokens = append(s.data.Tokens[:i], s.data.Tokens[i+1:]...)
			return s.saveLocked()
		}
	}
	return ErrNotFound
}

func (s *Store) GetLastActiveProject() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.data.LastActiveProject
}

func (s *Store) SetLastActiveProject(slug string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.data.LastActiveProject = strings.TrimSpace(slug)
	return s.saveLocked()
}

func (s *Store) GetActiveWorkspace() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.data.ActiveWorkspace
}

func (s *Store) SetActiveWorkspace(dir string) error {
	clean := filepath.Clean(strings.TrimSpace(dir))
	if clean == "" || clean == "." {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.data.ActiveWorkspace = clean
	next := []string{clean}
	for _, existing := range s.data.RecentWorkspaces {
		if existing != clean {
			next = append(next, existing)
		}
		if len(next) >= 10 {
			break
		}
	}
	s.data.RecentWorkspaces = next
	return s.saveLocked()
}

func (s *Store) GetRecentWorkspaces() []string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]string, len(s.data.RecentWorkspaces))
	copy(out, s.data.RecentWorkspaces)
	return out
}

func (s *Store) RecordWorkspace(dir string) error {
	clean := filepath.Clean(strings.TrimSpace(dir))
	if clean == "" || clean == "." {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	next := []string{clean}
	for _, existing := range s.data.RecentWorkspaces {
		if existing != clean {
			next = append(next, existing)
		}
		if len(next) >= 10 {
			break
		}
	}
	s.data.RecentWorkspaces = next
	return s.saveLocked()
}
