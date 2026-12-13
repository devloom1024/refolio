package workspace

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestWorkspaceScaffoldAndGitCommitPush(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git not installed")
	}

	tmp := t.TempDir()
	wsDir := filepath.Join(tmp, "my-notes")
	bareRemote := filepath.Join(tmp, "origin.git")

	// Create a local bare repo as push target
	if err := os.MkdirAll(bareRemote, 0o755); err != nil {
		t.Fatalf("mkdir bare remote: %v", err)
	}
	if _, stderr, err := runGit(context.Background(), bareRemote, "init", "--bare"); err != nil {
		t.Fatalf("git init --bare failed: %v %s", err, stderr)
	}

	if err := ScaffoldWorkspaceDir(wsDir, "测试知识库"); err != nil {
		t.Fatalf("ScaffoldWorkspaceDir: %v", err)
	}

	ws, err := Open(wsDir)
	if err != nil {
		t.Fatalf("Open workspace: %v", err)
	}
	defer ws.Close()

	st0, err := ws.GitStatus()
	if err != nil || !st0.Available || st0.IsRepo {
		t.Fatalf("expected non-repo initial git status, got %+v err=%v", st0, err)
	}

	st1, err := ws.GitInit("")
	if err != nil || !st1.IsRepo || !st1.Dirty {
		t.Fatalf("GitInit failed: %+v err=%v", st1, err)
	}

	// Ensure .refolio/index.db is ignored by .gitignore
	for _, ch := range st1.Changes {
		if ch.Path == ".refolio/index.db" || filepath.Base(ch.Path) == "index.db" {
			t.Fatalf(".refolio/index.db must be ignored by git: %+v", st1.Changes)
		}
	}

	// Set local user config for test commit
	_, _, _ = runGit(context.Background(), wsDir, "config", "user.name", "Refolio Test")
	_, _, _ = runGit(context.Background(), wsDir, "config", "user.email", "test@refolio.local")

	// Add local bare repo as origin (bypass URL scheme check directly via git remote add for local path)
	if _, stderr, err := runGit(context.Background(), wsDir, "remote", "add", "origin", bareRemote); err != nil {
		t.Fatalf("git remote add origin: %v %s", err, stderr)
	}

	// Commit + push in one step
	commitRes, err := ws.GitCommit("feat: initial refolio workspace", true)
	if err != nil {
		t.Fatalf("GitCommit+push failed: %v", err)
	}
	if !commitRes.Committed || !commitRes.Pushed || commitRes.Commit == nil {
		t.Fatalf("unexpected commit result: %+v", commitRes)
	}
	if commitRes.Status.Dirty || !commitRes.Status.HasCommits {
		t.Fatalf("expected clean status after commit & push, got %+v", commitRes.Status)
	}

	// Reject dangerous remote URLs
	if _, err := ws.GitSetRemote("--upload-pack=evil"); err == nil {
		t.Fatalf("expected error for option-injection remote URL")
	}
	if st, err := ws.GitSetRemote("git@github.com:example/notes.git"); err != nil || st.RemoteURL != "git@github.com:example/notes.git" {
		t.Fatalf("GitSetRemote SSH URL failed: %+v err=%v", st, err)
	}
}
