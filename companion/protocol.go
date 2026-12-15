package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

const version = 1
const maxReply = 64 * 1024

type request struct {
	Version    int    `json:"version"`
	Reason     string `json:"reason"`
	Generation uint64 `json:"generation"`
}

type plan struct {
	Repo          string   `json:"repo"`
	Branch        string   `json:"branch"`
	Head          string   `json:"head"`
	Control       string   `json:"control"`
	Wake          string   `json:"wake"`
	IgnorePaths   []string `json:"ignorePaths"`
	Watch         []string `json:"watch"`
	IgnoreDirs    []string `json:"ignoreDirs"`
	IgnoreFiles   []string `json:"ignoreFiles"`
	QuietMS       int64    `json:"quietMs"`
	PollMS        int64    `json:"pollMs"`
	FullMS        int64    `json:"fullMs"`
	MaintenanceMS int64    `json:"maintenanceMs"`
}

type reply struct {
	Version    int    `json:"version"`
	Generation uint64 `json:"generation"`
	Status     string `json:"status"`
	ElapsedMS  int64  `json:"elapsedMs"`
	RetryMS    int64  `json:"retryMs"`
	Changed    bool   `json:"changed"`
	Plan       *plan  `json:"plan"`
}

var hash = regexp.MustCompile(`^(?:[a-f0-9]{40}|[a-f0-9]{64})$`)

func validHash(value string) bool { return hash.MatchString(value) }

func (p plan) valid() bool {
	if !filepath.IsAbs(p.Repo) || len(p.Watch) == 0 || len(p.Watch) > 256 || len(p.Branch) == 0 || len(p.Branch) > 256 || strings.ContainsAny(p.Branch, " \t\n\r\x00*?[:\\") {
		return false
	}
	for _, root := range p.Watch {
		if !filepath.IsAbs(root) || filepath.Dir(root) == root {
			return false
		}
	}
	for _, path := range p.IgnorePaths {
		if !filepath.IsAbs(path) {
			return false
		}
	}
	return (p.Head == "" || validHash(p.Head)) && p.QuietMS >= 0 && p.QuietMS <= 3600000 && (p.PollMS == 0 || p.PollMS >= 50000 && p.PollMS <= 3600000) && p.FullMS >= 60000 && p.FullMS <= 3600000 && p.MaintenanceMS >= -1 && p.MaintenanceMS <= 86400000
}

func (r reply) valid(q request) bool {
	if r.Version != version || r.Generation != q.Generation || r.ElapsedMS < 0 || r.RetryMS < 0 || r.RetryMS > 3600000 {
		return false
	}
	switch r.Status {
	case "ready":
		return q.Reason == "plan" && r.Plan != nil && r.Plan.valid()
	case "ok":
		return q.Reason != "plan" && r.Plan != nil && r.Plan.valid() && validHash(r.Plan.Head)
	case "failed", "disabled", "deferred", "rejected":
		return r.Plan == nil
	}
	return false
}

// Limit stdout without retaining untrusted stderr or rendering it in logs.
type bounded struct{ data bytes.Buffer }

func (b *bounded) Write(data []byte) (int, error) {
	if len(data)+b.data.Len() > maxReply {
		return 0, errors.New("response exceeds limit")
	}
	return b.data.Write(data)
}

type runner struct{ node, cli string }

func (a runner) call(parent context.Context, q request) reply {
	ctx, cancel := context.WithTimeout(parent, 5*time.Minute)
	defer cancel()
	input, _ := json.Marshal(q)
	cmd := exec.CommandContext(ctx, a.node, a.cli, "worker")
	hideWindow(cmd)
	cmd.WaitDelay = time.Second
	cmd.Stdin = bytes.NewReader(input)
	var out bounded
	cmd.Stdout = &out
	if cmd.Run() != nil {
		return reply{}
	}
	var r reply
	dec := json.NewDecoder(&out.data)
	dec.DisallowUnknownFields()
	if dec.Decode(&r) != nil || dec.Decode(new(any)) != io.EOF || !r.valid(q) {
		return reply{}
	}
	return r
}

// Return the empty string for every uncertain result. Only the configured
// local origin and an exact branch ref are used. No fetch or index refresh.
func probe(parent context.Context, p plan) string {
	ctx, cancel := context.WithTimeout(parent, 20*time.Second)
	defer cancel()
	ref := "refs/heads/" + p.Branch
	cmd := exec.CommandContext(ctx, "git", "ls-remote", "--exit-code", "origin", ref)
	cmd.Dir = p.Repo
	cmd.Env = append(os.Environ(), "GIT_TERMINAL_PROMPT=0", "GIT_ASKPASS=", "GCM_INTERACTIVE=never")
	if proxy := os.Getenv("OPENCODE_SYNC_PROXY"); proxy != "" {
		cmd.Env = append(cmd.Env, "HTTPS_PROXY="+proxy, "HTTP_PROXY="+proxy, "https_proxy="+proxy, "http_proxy="+proxy)
	}
	cmd.WaitDelay = time.Second
	hideWindow(cmd)
	var out bounded
	cmd.Stdout = &out
	if cmd.Run() != nil {
		return ""
	}
	parts := strings.Fields(out.data.String())
	if len(parts) != 2 || !validHash(parts[0]) || parts[1] != ref {
		return ""
	}
	return parts[0]
}
