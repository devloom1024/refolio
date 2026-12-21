package credentials

import (
	"os"
	"path/filepath"
	"testing"
)

func TestCredentialsPersistenceAndTokens(t *testing.T) {
	dir := t.TempDir()
	credPath := filepath.Join(dir, "credentials.json")

	s, err := Open(credPath)
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}
	id1 := s.GetOrCreateInstanceID()
	if id1 == "" {
		t.Fatalf("expected non-empty instance ID")
	}

	plain, rec, err := s.CreateToken("Chrome Plugin", "full")
	if err != nil {
		t.Fatalf("CreateToken failed: %v", err)
	}
	if rec.ID == "" || plain == "" {
		t.Fatalf("expected token and record")
	}

	got, ok, err := s.ValidateToken(plain)
	if err != nil || !ok || got.ID != rec.ID {
		t.Fatalf("ValidateToken failed: ok=%v err=%v", ok, err)
	}
	if _, ok, _ := s.ValidateToken("wrong-token"); ok {
		t.Fatalf("expected wrong token to fail")
	}

	if err := s.RecordWorkspace("/tmp/my-kb"); err != nil {
		t.Fatalf("RecordWorkspace failed: %v", err)
	}
	if err := s.SetLastActiveProject("transformer-notes"); err != nil {
		t.Fatalf("SetLastActiveProject failed: %v", err)
	}

	// Reopen from disk to verify persistence and permissions
	info, err := os.Stat(credPath)
	if err != nil {
		t.Fatalf("stat credentials.json: %v", err)
	}
	if info.Mode().Perm()&0o077 != 0 {
		t.Fatalf("expected 0600 permissions on credentials.json, got %o", info.Mode().Perm())
	}

	s2, err := Open(credPath)
	if err != nil {
		t.Fatalf("reopen failed: %v", err)
	}
	if s2.GetOrCreateInstanceID() != id1 {
		t.Fatalf("instance ID changed across reopen")
	}
	if s2.GetLastActiveProject() != "transformer-notes" {
		t.Fatalf("lastActiveProject not persisted")
	}
	if len(s2.GetRecentWorkspaces()) != 1 {
		t.Fatalf("recentWorkspaces not persisted")
	}
	if err := s2.RevokeToken(rec.ID); err != nil {
		t.Fatalf("RevokeToken failed: %v", err)
	}
	if _, ok, _ := s2.ValidateToken(plain); ok {
		t.Fatalf("revoked token should not validate")
	}
}
