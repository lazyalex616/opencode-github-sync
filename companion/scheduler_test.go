package main

import (
	"path/filepath"
	"strings"
	"testing"
	"time"
)

var epoch = time.Unix(100000, 0)

func fixture(t *testing.T) plan {
	dir := t.TempDir()
	return plan{Repo: filepath.Join(dir, "repo"), Branch: "main", Head: strings.Repeat("a", 40), Watch: []string{dir}, IgnoreDirs: []string{".git", "node_modules"}, PollMS: 60000, QuietMS: 30000, FullMS: 900000, MaintenanceMS: -1}
}
func expectTask(t *testing.T, s *schedule, now time.Time, reason string) {
	t.Helper()
	task := s.dispatch(now)
	if reason == "" && task == nil {
		return
	}
	if task == nil || task.Reason != reason {
		t.Fatalf("at %v expected %q, got %v", now.Sub(epoch), reason, task)
	}
}
func ack(s *schedule, now time.Time, p plan, changed bool) {
	s.finished(now, reply{Version: 1, Generation: s.active.Generation, Status: "ok", Plan: &p, Changed: changed}, 0)
}
func started(t *testing.T) *schedule {
	s := begin(fixture(t), epoch, 0)
	expectTask(t, s, epoch, "startup")
	ack(s, epoch, s.plan, false)
	return s
}
func TestIdleHour(t *testing.T) {
	s := started(t)
	for i := 1; i <= 3600; i++ {
		now := epoch.Add(time.Duration(i) * time.Second)
		switch {
		case i%900 == 0:
			expectTask(t, s, now, "full")
			// A real edit without a corresponding watch event.
			ack(s, now, s.plan, i == 900)
		case i%60 == 0:
			expectTask(t, s, now, "probe")
			s.probed(now, s.plan.Head, 0)
		default:
			expectTask(t, s, now, "")
		}
	}
	if s.stats.Workers != 5 || s.stats.Probes != 56 || s.stats.BackstopChanges != 1 || s.stats.Retries != 0 {
		t.Fatal(s.stats)
	}
	t.Logf("startup included: %+v", s.stats)
}

func TestQuietAndGeneration(t *testing.T) {
	s := started(t)
	for i := 0; i < 100; i++ {
		now := epoch.Add(time.Duration(i) * 100 * time.Millisecond)
		s.change(now)
		expectTask(t, s, now, "")
	}
	expectTask(t, s, epoch.Add(39*time.Second), "")
	expectTask(t, s, epoch.Add(40*time.Second), "change")
	if s.active.Generation != 100 {
		t.Fatal(s.active)
	}
	s.change(epoch.Add(41 * time.Second))
	expectTask(t, s, epoch.Add(72*time.Second), "")
	ack(s, epoch.Add(72*time.Second), s.plan, true)
	expectTask(t, s, epoch.Add(72*time.Second), "change")
	ack(s, epoch.Add(74*time.Second), s.plan, true)
	expectTask(t, s, epoch.Add(75*time.Second), "")
	if s.stats.Workers != 3 || s.acknowledged != 101 {
		t.Fatal(s.stats)
	}
}

func TestOfflineAndUnacknowledgedReplies(t *testing.T) {
	s := started(t)
	now := epoch.Add(time.Minute)
	for i := 0; i < 3; i++ {
		expectTask(t, s, now, "probe")
		s.probed(now, "", 0)
		expectTask(t, s, now.Add(time.Second), "")
		now = now.Add((5 * time.Second) << i)
	}
	tip := strings.Repeat("b", 40)
	expectTask(t, s, now, "probe")
	s.probed(now, tip, 0)
	expectTask(t, s, now, "remote")
	wrong := s.plan
	wrong.Head = tip
	for _, r := range []reply{{Version: 2, Status: "ok", Plan: &wrong}, {Version: 1, Generation: 99, Status: "ok", Plan: &wrong}, {Version: 1, Status: "deferred", RetryMS: 30000}, {Version: 1, Status: "failed"}} {
		s.finished(now, r, 0)
		if s.plan.Head == tip {
			t.Fatal("unacknowledged watermark")
		}
		expectTask(t, s, now, "")
		now = s.retryAt
		expectTask(t, s, now, "remote")
	}
	ack(s, now, wrong, true)
	if s.plan.Head != tip || s.stats.FailedProbes != 3 || s.workerFailures != 0 {
		t.Fatal(s.stats)
	}
}

func TestMaintenanceAndResume(t *testing.T) {
	p := fixture(t)
	p.MaintenanceMS = 10000
	s := begin(p, epoch, 3000)
	expectTask(t, s, epoch, "")
	now := epoch.Add(3 * time.Second)
	expectTask(t, s, now, "startup")
	ack(s, now, p, false)
	now = now.Add(10 * time.Second)
	expectTask(t, s, now, "maintenance")
	p.MaintenanceMS = 3600000
	ack(s, now, p, false)
	s.invalidate("watch")
	expectTask(t, s, now, "watch")
	s.invalidate("resume")
	ack(s, now, p, false)
	expectTask(t, s, now, "resume")
	ack(s, now, p, false)
	expectTask(t, s, now.Add(time.Second), "")
}
