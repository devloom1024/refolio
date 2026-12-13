package workspace

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

type GitFileChange struct {
	Status string `json:"status"`
	Path   string `json:"path"`
}

type GitCommitSummary struct {
	Hash      string `json:"hash"`
	ShortHash string `json:"shortHash"`
	Message   string `json:"message"`
	Date      string `json:"date"`
}

type GitStatus struct {
	Available  bool              `json:"available"`
	IsRepo     bool              `json:"isRepo"`
	Branch     string            `json:"branch,omitempty"`
	RemoteName string            `json:"remoteName,omitempty"`
	RemoteURL  string            `json:"remoteUrl,omitempty"`
	Ahead      int               `json:"ahead"`
	Behind     int               `json:"behind"`
	Dirty      bool              `json:"dirty"`
	HasCommits bool              `json:"hasCommits"`
	Changes    []GitFileChange   `json:"changes"`
	LastCommit *GitCommitSummary `json:"lastCommit,omitempty"`
}

type GitCommitResult struct {
	Committed bool              `json:"committed"`
	Pushed    bool              `json:"pushed"`
	Commit    *GitCommitSummary `json:"commit,omitempty"`
	Message   string            `json:"message"`
	Status    GitStatus         `json:"status"`
}

type GitPushResult struct {
	Pushed  bool      `json:"pushed"`
	Output  string    `json:"output,omitempty"`
	Status  GitStatus `json:"status"`
}

func runGit(ctx context.Context, dir string, args ...string) (string, string, error) {
	cmd := exec.CommandContext(ctx, "git", args...)
	cmd.Dir = dir
	cmd.Env = append(os.Environ(),
		"GIT_TERMINAL_PROMPT=0",
		"LC_ALL=C",
	)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err := cmd.Run()
	return stdout.String(), stderr.String(), err
}

func validateRemoteURL(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", nil
	}
	if strings.HasPrefix(trimmed, "-") || strings.ContainsAny(trimmed, "\r\n\x00") {
		return "", errors.New("invalid remote URL")
	}
	if strings.HasPrefix(trimmed, "https://") || strings.HasPrefix(trimmed, "http://") || strings.HasPrefix(trimmed, "ssh://") {
		u, err := url.Parse(trimmed)
		if err != nil || u.Host == "" {
			return "", errors.New("invalid remote URL")
		}
		return trimmed, nil
	}
	// Standard SCP-style SSH URL: git@github.com:user/repo.git
	if strings.Contains(trimmed, "@") && strings.Contains(trimmed, ":") && !strings.Contains(trimmed, " ") {
		return trimmed, nil
	}
	return "", errors.New("remote URL must use https://, ssh://, or git@host:owner/repo.git format")
}

func sanitizeRemoteURLForDisplay(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if strings.HasPrefix(trimmed, "https://") || strings.HasPrefix(trimmed, "http://") {
		if u, err := url.Parse(trimmed); err == nil && u.User != nil {
			u.User = nil
			return u.String()
		}
	}
	return trimmed
}

func isWorkspaceGitRepo(ctx context.Context, root string) bool {
	if _, err := os.Stat(filepath.Join(root, ".git")); err == nil {
		return true
	}
	out, _, err := runGit(ctx, root, "rev-parse", "--show-toplevel")
	if err != nil {
		return false
	}
	top, err1 := filepath.EvalSymlinks(strings.TrimSpace(out))
	cur, err2 := filepath.EvalSymlinks(root)
	if err1 != nil {
		top = filepath.Clean(strings.TrimSpace(out))
	}
	if err2 != nil {
		cur = filepath.Clean(root)
	}
	return top == cur
}

func readLastCommit(ctx context.Context, root string) *GitCommitSummary {
	out, _, err := runGit(ctx, root, "log", "-1", "--format=%H%x1f%h%x1f%s%x1f%aI")
	if err != nil {
		return nil
	}
	parts := strings.Split(strings.TrimSpace(out), "\x1f")
	if len(parts) < 4 {
		return nil
	}
	return &GitCommitSummary{
		Hash:      parts[0],
		ShortHash: parts[1],
		Message:   parts[2],
		Date:      parts[3],
	}
}

func (s *Store) GitStatus() (GitStatus, error) {
	status := GitStatus{Changes: []GitFileChange{}}
	if _, err := exec.LookPath("git"); err != nil {
		return status, nil
	}
	status.Available = true

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	if !isWorkspaceGitRepo(ctx, s.root) {
		return status, nil
	}
	status.IsRepo = true

	// Branch name (works even on unborn HEAD)
	if brOut, _, err := runGit(ctx, s.root, "symbolic-ref", "--short", "HEAD"); err == nil {
		status.Branch = strings.TrimSpace(brOut)
	} else if revOut, _, err := runGit(ctx, s.root, "rev-parse", "--abbrev-ref", "HEAD"); err == nil {
		status.Branch = strings.TrimSpace(revOut)
	}

	// Remote info (prefer origin, fallback to first configured remote)
	if remOut, _, err := runGit(ctx, s.root, "remote"); err == nil {
		remotes := strings.Fields(remOut)
		remoteName := ""
		for _, r := range remotes {
			if r == "origin" {
				remoteName = "origin"
				break
			}
		}
		if remoteName == "" && len(remotes) > 0 {
			remoteName = remotes[0]
		}
		if remoteName != "" {
			status.RemoteName = remoteName
			if urlOut, _, err := runGit(ctx, s.root, "remote", "get-url", remoteName); err == nil {
				status.RemoteURL = sanitizeRemoteURLForDisplay(urlOut)
			}
		}
	}

	// Porcelain status v1 with branch info
	out, _, err := runGit(ctx, s.root, "status", "--porcelain=v1", "-b", "-uall")
	if err != nil {
		return status, fmt.Errorf("git status failed: %w", err)
	}
	for _, line := range strings.Split(strings.TrimRight(out, "\r\n"), "\n") {
		if line == "" {
			continue
		}
		if strings.HasPrefix(line, "## ") {
			header := strings.TrimPrefix(line, "## ")
			if idx := strings.Index(header, "["); idx >= 0 {
				bracket := strings.Trim(header[idx:], "[]")
				for _, seg := range strings.Split(bracket, ",") {
					seg = strings.TrimSpace(seg)
					if strings.HasPrefix(seg, "ahead ") {
						status.Ahead, _ = strconv.Atoi(strings.TrimPrefix(seg, "ahead "))
					} else if strings.HasPrefix(seg, "behind ") {
						status.Behind, _ = strconv.Atoi(strings.TrimPrefix(seg, "behind "))
					}
				}
			}
			continue
		}
		if len(line) < 4 {
			continue
		}
		xy := line[:2]
		filePath := strings.TrimSpace(line[3:])
		// Unquote git C-escaped paths if needed
		filePath = strings.Trim(filePath, `"`)
		code := "M"
		switch {
		case xy == "??":
			code = "?"
		case strings.Contains(xy, "A"):
			code = "A"
		case strings.Contains(xy, "D"):
			code = "D"
		case strings.Contains(xy, "R"):
			code = "R"
		}
		status.Changes = append(status.Changes, GitFileChange{
			Status: code,
			Path:   filePath,
		})
	}
	status.Dirty = len(status.Changes) > 0

	if last := readLastCommit(ctx, s.root); last != nil {
		status.HasCommits = true
		status.LastCommit = last
	}

	return status, nil
}

func (s *Store) GitInit(remoteURL string) (GitStatus, error) {
	if _, err := exec.LookPath("git"); err != nil {
		return GitStatus{}, errors.New("git is not installed on this machine")
	}
	cleanURL, err := validateRemoteURL(remoteURL)
	if err != nil {
		return GitStatus{}, err
	}
	if err := EnsureGitignore(s.root); err != nil {
		return GitStatus{}, err
	}

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	if !isWorkspaceGitRepo(ctx, s.root) {
		if _, stderr, err := runGit(ctx, s.root, "init", "-b", "main"); err != nil {
			// Fallback for older git versions without -b
			if _, stderr2, err2 := runGit(ctx, s.root, "init"); err2 != nil {
				return GitStatus{}, fmt.Errorf("git init failed: %s %s", strings.TrimSpace(stderr), strings.TrimSpace(stderr2))
			}
		}
	}

	if cleanURL != "" {
		if _, err := s.GitSetRemote(cleanURL); err != nil {
			return GitStatus{}, err
		}
	}

	return s.GitStatus()
}

func (s *Store) GitSetRemote(remoteURL string) (GitStatus, error) {
	cleanURL, err := validateRemoteURL(remoteURL)
	if err != nil {
		return GitStatus{}, err
	}
	if cleanURL == "" {
		return GitStatus{}, errors.New("remote URL is required")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	if !isWorkspaceGitRepo(ctx, s.root) {
		return GitStatus{}, errors.New("workspace is not a git repository")
	}

	if _, _, err := runGit(ctx, s.root, "remote", "get-url", "origin"); err == nil {
		if _, stderr, setErr := runGit(ctx, s.root, "remote", "set-url", "origin", cleanURL); setErr != nil {
			return GitStatus{}, fmt.Errorf("git remote set-url failed: %s", strings.TrimSpace(stderr))
		}
	} else {
		if _, stderr, addErr := runGit(ctx, s.root, "remote", "add", "origin", cleanURL); addErr != nil {
			return GitStatus{}, fmt.Errorf("git remote add failed: %s", strings.TrimSpace(stderr))
		}
	}
	return s.GitStatus()
}

func (s *Store) GitCommit(message string, pushAfter bool) (GitCommitResult, error) {
	msg := strings.TrimSpace(message)
	if msg == "" {
		msg = "chore: update refolio workspace"
	}

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	if !isWorkspaceGitRepo(ctx, s.root) {
		return GitCommitResult{}, errors.New("当前工作区尚未初始化 Git 仓库")
	}
	_ = EnsureGitignore(s.root)

	if _, stderr, err := runGit(ctx, s.root, "add", "-A"); err != nil {
		return GitCommitResult{}, fmt.Errorf("git add failed: %s", strings.TrimSpace(stderr))
	}

	// Check whether anything is staged
	_, _, diffErr := runGit(ctx, s.root, "diff", "--cached", "--quiet")
	committed := false
	if diffErr != nil {
		if _, stderr, err := runGit(ctx, s.root, "commit", "-m", msg); err != nil {
			errMsg := strings.TrimSpace(stderr)
			if errMsg == "" {
				errMsg = err.Error()
			}
			return GitCommitResult{}, fmt.Errorf("git commit 失败：%s", errMsg)
		}
		committed = true
	}

	pushed := false
	if pushAfter {
		pushRes, err := s.GitPush()
		if err != nil {
			st, _ := s.GitStatus()
			return GitCommitResult{
				Committed: committed,
				Pushed:    false,
				Commit:    st.LastCommit,
				Message:   msg,
				Status:    st,
			}, err
		}
		pushed = pushRes.Pushed
	}

	st, err := s.GitStatus()
	if err != nil {
		return GitCommitResult{}, err
	}
	return GitCommitResult{
		Committed: committed,
		Pushed:    pushed,
		Commit:    st.LastCommit,
		Message:   msg,
		Status:    st,
	}, nil
}

func (s *Store) GitPush() (GitPushResult, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()

	st, err := s.GitStatus()
	if err != nil {
		return GitPushResult{}, err
	}
	if !st.IsRepo {
		return GitPushResult{}, errors.New("当前工作区尚未初始化 Git 仓库")
	}
	if st.RemoteName == "" {
		return GitPushResult{}, errors.New("尚未配置远程仓库（origin），请先填写 GitHub 仓库地址")
	}
	if !st.HasCommits {
		return GitPushResult{}, errors.New("尚无任何提交记录，请先提交更改后再推送")
	}

	branch := st.Branch
	if branch == "" || branch == "HEAD" {
		branch = "main"
	}

	// Check whether upstream tracking branch is already configured
	_, _, upErr := runGit(ctx, s.root, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}")
	var stdout, stderr string
	var pushErr error
	if upErr != nil {
		stdout, stderr, pushErr = runGit(ctx, s.root, "push", "-u", st.RemoteName, branch)
	} else {
		stdout, stderr, pushErr = runGit(ctx, s.root, "push")
	}
	combined := strings.TrimSpace(strings.TrimSpace(stdout) + "\n" + strings.TrimSpace(stderr))
	if pushErr != nil {
		if combined == "" {
			combined = pushErr.Error()
		}
		return GitPushResult{}, fmt.Errorf("git push 失败：%s", combined)
	}

	nextStatus, _ := s.GitStatus()
	return GitPushResult{
		Pushed: true,
		Output: combined,
		Status: nextStatus,
	}, nil
}
