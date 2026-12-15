package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"math/rand/v2"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"slices"
	"syscall"
	"time"

	"github.com/fsnotify/fsnotify"
)

func main() {
	cli := flag.String("cli", "", "absolute path to the installed Node CLI entry")
	node := flag.String("node", "node", "local Node executable")
	once := flag.Bool("once", false, "run one bounded startup check, without installing a watcher")
	flag.Parse()
	exe, err := exec.LookPath(*node)
	if err != nil || !filepath.IsAbs(*cli) || flag.NArg() != 0 {
		fmt.Fprintln(os.Stderr, "Expected Node and -cli <absolute installed CLI path>")
		os.Exit(2)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err = run(ctx, runner{exe, *cli}, *once); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run(ctx context.Context, a runner, once bool) error {
	boot := a.call(ctx, request{Version: version, Reason: "plan"})
	if boot.Status != "ready" {
		return errors.New("native mode unavailable: check local opt-in, checkout and protocol version")
	}
	owner, err := os.OpenFile(filepath.Join(filepath.Dir(boot.Plan.Repo), ".native.lock"), os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return errors.New("cannot open scheduler lock")
	}
	defer owner.Close()
	if claim(owner) != nil {
		return errors.New("another scheduler owns this profile")
	}
	if once {
		r := a.call(ctx, request{Version: version, Reason: "startup"})
		if r.Status != "ok" {
			return errors.New("worker did not acknowledge startup")
		}
		return json.NewEncoder(os.Stdout).Encode(map[string]any{"status": r.Status, "changed": r.Changed, "elapsedMs": r.ElapsedMS})
	}
	return loop(ctx, a, begin(*boot.Plan, time.Now(), boot.RetryMS))
}

type completion struct {
	response reply
	tip      string
}

func loop(ctx context.Context, a runner, s *schedule) error {
	var watch *treeWatch
	var events <-chan fsnotify.Event
	var failures <-chan error
	closeWatch := func() {
		if watch != nil {
			_ = watch.Close()
		}
		watch = nil
		events = nil
		failures = nil
	}
	defer closeWatch()
	refresh := func() {
		closeWatch()
		w, err := newWatch(s.plan)
		if err != nil {
			fmt.Fprintln(os.Stderr, "watch unavailable; using bounded reconciliation")
			return
		}
		watch = w
		events = w.Events
		failures = w.Errors
	}
	refresh()
	done := make(chan completion, 1)
	last := time.Now().UnixMilli()
	metrics := json.NewEncoder(os.Stdout)
	for {
		if ctx.Err() != nil {
			// A transaction already holds the Node lock. Let it finish within
			// its own deadline before releasing scheduling ownership.
			if s.active != nil {
				<-done
			}
			return nil
		}
		now := time.Now()
		if delta := now.UnixMilli() - last; delta > 30000 || delta < -1000 {
			s.invalidate("resume")
			refresh()
		}
		last = now.UnixMilli()
		if q := s.dispatch(now); q != nil {
			go func(q request, p plan) {
				if q.Reason == "probe" {
					done <- completion{tip: probe(ctx, p)}
					return
				}
				done <- completion{response: a.call(context.WithoutCancel(ctx), q)}
			}(*q, s.plan)
		}
		alarm := time.NewTimer(s.wait(now))
		select {
		case <-ctx.Done():
		case <-alarm.C:
		case e, ok := <-events:
			if !ok {
				closeWatch()
				s.invalidate("watch")
				break
			}
			changed, err := watch.observe(e)
			if err != nil {
				closeWatch()
				s.invalidate("watch")
			} else if changed && e.Name == s.plan.Wake {
				s.invalidate("resume")
			} else if changed && e.Name == s.plan.Control {
				// Re-read opt-in even while the old plan is sleeping or paused.
				s.retryAt = time.Time{}
				s.invalidate("watch")
			} else if changed {
				s.change(time.Now())
			}
		case <-failures:
			closeWatch()
			s.invalidate("watch")
		case completed := <-done:
			task := *s.active
			jitter := rand.N(time.Second)
			if task.Reason == "probe" {
				s.probed(time.Now(), completed.tip, jitter)
				break
			}
			r := completed.response
			if r.Status == "disabled" || r.Status == "rejected" {
				alarm.Stop()
				return errors.New("native worker opted out or rejected protocol")
			}
			old := s.plan
			if r.Plan != nil && (r.Plan.Repo != old.Repo || r.Plan.Branch != old.Branch) {
				alarm.Stop()
				return errors.New("local checkout changed; restart scheduler")
			}
			s.finished(time.Now(), r, jitter)
			if watch == nil || task.Reason == "full" || !slices.Equal(old.Watch, s.plan.Watch) || !slices.Equal(old.IgnoreDirs, s.plan.IgnoreDirs) || !slices.Equal(old.IgnoreFiles, s.plan.IgnoreFiles) || !slices.Equal(old.IgnorePaths, s.plan.IgnorePaths) {
				refresh()
			}
			_ = metrics.Encode(s.stats)
		}
		alarm.Stop()
	}
}
