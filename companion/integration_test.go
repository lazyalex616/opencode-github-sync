package main

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/fsnotify/fsnotify"
)

func write(t *testing.T, file, body string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(file), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, []byte(body), 0600); err != nil {
		t.Fatal(err)
	}
}

func TestAtomicSaveAndShutdown(t *testing.T) {
	p := fixture(t)
	root := filepath.Join(p.Watch[0], "config")
	p.Watch = []string{root}
	file := filepath.Join(root, "entry.json")
	write(t, file, "first")
	w, err := newWatch(p)
	if err != nil {
		t.Fatal(err)
	}
	defer w.Close()
	wait := func(want string) {
		t.Helper()
		timeout := time.After(4 * time.Second)
		for {
			select {
			case e := <-w.Events:
				changed, err := w.observe(e)
				if err != nil {
					t.Fatal(err)
				}
				if changed && e.Name == want {
					return
				}
			case err := <-w.Errors:
				t.Fatal(err)
			case <-timeout:
				t.Fatal("missed event for", want)
			}
		}
	}
	write(t, file+".tmp", "after")
	if err = os.Rename(file+".tmp", file); err != nil {
		t.Fatal(err)
	}
	wait(file)
	sub := filepath.Join(root, "group")
	if err = os.Mkdir(sub, 0700); err != nil {
		t.Fatal(err)
	}
	wait(sub)
	note := filepath.Join(sub, "note.md")
	write(t, note, "inside")
	wait(note)
	if err = os.Rename(sub, filepath.Join(root, "moved")); err != nil {
		t.Fatal(err)
	}
	wait(filepath.Join(root, "moved"))
	if changed, _ := w.observe(fsnotify.Event{Name: filepath.Join(filepath.Dir(root), "elsewhere"), Op: fsnotify.Write}); changed {
		t.Fatal("sibling event")
	}
	if err = w.Close(); err != nil {
		t.Fatal(err)
	}
	ctx, stop := context.WithCancel(context.Background())
	stop()
	if err = loop(ctx, runner{}, begin(p, time.Now(), 0)); err != nil {
		t.Fatal(err)
	}
}

func TestExclusiveOwner(t *testing.T) {
	file := filepath.Join(t.TempDir(), "owner")
	open := func() *os.File {
		f, err := os.OpenFile(file, os.O_RDWR|os.O_CREATE, 0600)
		if err != nil {
			t.Fatal(err)
		}
		return f
	}
	a, b := open(), open()
	defer b.Close()
	if claim(a) != nil || claim(b) == nil {
		t.Fatal("owner not exclusive")
	}
	if err := a.Close(); err != nil {
		t.Fatal(err)
	}
	if claim(b) != nil {
		t.Fatal("lock did not release on close")
	}
}

func gitIn(t *testing.T, dir string, args ...string) string {
	t.Helper()
	cmd := exec.Command("git", args...)
	hideWindow(cmd)
	cmd.Dir = dir
	out, err := cmd.Output()
	if err != nil {
		t.Fatal(args[0], err)
	}
	return strings.TrimSpace(string(out))
}

func TestExactBranchProbe(t *testing.T) {
	root := t.TempDir()
	remote := filepath.Join(root, "remote.git")
	gitIn(t, root, "init", "--bare", "-b", "main", remote)
	gitIn(t, root, "init", "-b", "main")
	gitIn(t, root, "remote", "add", "origin", remote)
	p := plan{Repo: root, Branch: "main"}
	ctx := context.Background()
	if probe(ctx, p) != "" {
		t.Fatal("an empty remote is not proof of convergence")
	}
	var tip string
	for _, body := range []string{"first", "second"} {
		write(t, filepath.Join(root, "config"), body)
		gitIn(t, root, "add", "config")
		gitIn(t, root, "-c", "user.name=test", "-c", "user.email=test@example.invalid", "commit", "-m", body)
		gitIn(t, root, "push", "origin", "main")
		next := probe(ctx, p)
		if next == tip || next != gitIn(t, root, "rev-parse", "HEAD") || probe(ctx, p) != next {
			t.Fatal("bad tip")
		}
		tip = next
	}
	p.Branch = "missing"
	if probe(ctx, p) != "" {
		t.Fatal("wrong branch")
	}
	canceled, stop := context.WithCancel(ctx)
	stop()
	p.Branch = "main"
	if probe(canceled, p) != "" {
		t.Fatal("late result from canceled probe")
	}
}

// The integration check is opt-in so Go-only maintainers need no Node build.
func TestNodeRoundTrip(t *testing.T) {
	cli := os.Getenv("SYNC_TEST_CLI")
	if cli == "" {
		t.Skip("set SYNC_TEST_CLI to the built CLI entry")
	}
	if !filepath.IsAbs(cli) {
		t.Fatal("absolute CLI path required")
	}
	home := t.TempDir()
	remote := filepath.Join(home, "test.git")
	gitIn(t, home, "init", "--bare", "-b", "main", remote)
	for _, key := range []string{"SYNC_CONFIG_ROOT", "SYNC_DATA_ROOT", "SYNC_STATE_ROOT", "SYNC_CACHE_ROOT", "SYNC_TOOL_ROOT", "SYNC_REMOTE_URL", "OPENCODE_SYNC_HOST_ALIAS"} {
		t.Setenv(key, "")
	}
	for _, name := range []string{"CONFIG", "DATA", "STATE", "CACHE"} {
		t.Setenv("XDG_"+name+"_HOME", filepath.Join(home, name))
	}
	t.Setenv("SYNC_HOME", home)
	t.Setenv("SYNC_AGENTS_ROOT", filepath.Join(home, "agents", "skills"))
	t.Setenv("OPENCODE_SYNC_NO_STAGGER", "1")
	settings := map[string]any{"repo": map[string]string{"url": remote}, "machineAlias": "desk", "autosync": map[string]any{"scheduler": "native", "enabled": true, "settleSeconds": 0}, "notifications": false}
	data, _ := json.Marshal(settings)
	write(t, filepath.Join(home, "CONFIG", "opencode-sync", "machine.jsonc"), string(data))
	file := filepath.Join(home, "CONFIG", "opencode", "opencode.json")
	write(t, file, `{"model":"v1"}`)
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	node, err := exec.LookPath("node")
	if err != nil {
		t.Fatal(err)
	}
	init := exec.CommandContext(ctx, node, cli, "push")
	hideWindow(init)
	init.Dir = home
	if err = init.Run(); err != nil {
		t.Fatal("isolated link", err)
	}
	a := runner{node, cli}
	ready := a.call(ctx, request{Version: 1, Reason: "plan"})
	if ready.Status != "ready" || !validHash(ready.Plan.Head) {
		t.Fatal("protocol plan failed", ready.Status)
	}
	write(t, file, `{"model":"v2"}`)
	if err = run(ctx, a, true); err != nil {
		t.Fatal(err)
	}
	if gitIn(t, remote, "show", "main:opencode.json") != `{"model":"v2"}` {
		t.Fatal("worker did not publish")
	}
	r := a.call(ctx, request{Version: 1, Generation: 10, Reason: "full"})
	if r.Status != "deferred" || r.RetryMS <= 0 {
		t.Fatal("worker did not enforce send floor")
	}
}
