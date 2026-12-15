package main

import (
	"time"
)

// The loop owns this state. All deadlines take a caller-supplied clock so a
// missed event or an hour offline can be exercised without sleeping.
type counters struct {
	Probes, FailedProbes, Workers, Retries, BackstopChanges uint64
}

type schedule struct {
	plan                                         plan
	generation, acknowledged                     uint64
	active                                       *request
	urgent                                       string
	remote                                       bool
	pollAt, fullAt, maintainAt, quietAt, retryAt time.Time
	probeFailures, workerFailures                int
	stats                                        counters
}

func begin(p plan, now time.Time, wait int64) *schedule {
	s := &schedule{plan: p, urgent: "startup", retryAt: now.Add(ms(wait))}
	s.nextPoll(now)
	s.fullAt = now.Add(ms(p.FullMS))
	s.maintenance(now)
	return s
}

func ms(n int64) time.Duration  { return time.Duration(n) * time.Millisecond }
func due(t, now time.Time) bool { return !t.IsZero() && !now.Before(t) }

func (s *schedule) maintenance(now time.Time) {
	s.maintainAt = time.Time{}
	if s.plan.MaintenanceMS >= 0 {
		s.maintainAt = now.Add(ms(s.plan.MaintenanceMS))
	}
}

func (s *schedule) nextPoll(now time.Time) {
	s.pollAt = time.Time{}
	if s.plan.PollMS > 0 {
		s.pollAt = now.Add(ms(s.plan.PollMS))
	}
}

func (s *schedule) change(now time.Time) {
	s.generation++
	s.quietAt = now.Add(ms(s.plan.QuietMS))
}

func (s *schedule) invalidate(reason string) {
	s.generation++
	s.urgent = reason
}

// A probe and a worker use the same single-flight slot. A probe cannot
// acknowledge an event or replace the last reconciled watermark.
func (s *schedule) dispatch(now time.Time) *request {
	if s.active != nil || now.Before(s.retryAt) {
		return nil
	}
	reason := ""
	if !now.Before(s.quietAt) {
		switch {
		case s.urgent != "":
			reason = s.urgent
			s.urgent = ""
		case due(s.fullAt, now):
			reason = "full"
		case due(s.maintainAt, now):
			reason = "maintenance"
		case s.generation != s.acknowledged:
			reason = "change"
		case s.remote:
			reason = "remote"
		}
	}
	if reason == "" && !s.remote && due(s.pollAt, now) {
		reason = "probe"
	}
	if reason == "" {
		return nil
	}
	if reason == "probe" {
		s.stats.Probes++
	} else {
		s.stats.Workers++
	}
	s.active = &request{Version: version, Reason: reason, Generation: s.generation}
	return s.active
}

func retry(failures int, jitter time.Duration) time.Duration {
	return min(5*time.Minute, (5*time.Second<<min(6, failures-1))+min(jitter, time.Second))
}

func (s *schedule) probed(now time.Time, tip string, jitter time.Duration) {
	s.active = nil
	if !validHash(tip) {
		s.stats.FailedProbes++
		s.stats.Retries++
		s.probeFailures++
		s.pollAt = now.Add(retry(s.probeFailures, jitter))
		return
	}
	s.probeFailures = 0
	s.remote = tip != s.plan.Head
	s.nextPoll(now)
}

func (s *schedule) finished(now time.Time, r reply, jitter time.Duration) {
	task := s.active
	s.active = nil
	if !r.valid(*task) || r.Status != "ok" || r.Plan.Repo != s.plan.Repo || r.Plan.Branch != s.plan.Branch {
		// The due clocks remain due, and generations remain unacknowledged.
		if s.urgent == "" && (task.Reason == "startup" || task.Reason == "resume" || task.Reason == "watch") {
			s.urgent = task.Reason
		}
		s.stats.Retries++
		wait := 2 * time.Second
		if !r.valid(*task) || r.Status != "deferred" {
			s.workerFailures++
			wait = retry(s.workerFailures, jitter)
		}
		if r.valid(*task) {
			wait = max(wait, ms(r.RetryMS))
		}
		s.retryAt = now.Add(wait)
		return
	}
	if task.Reason == "full" && r.Changed && !s.remote && task.Generation == s.acknowledged {
		s.stats.BackstopChanges++
	}
	s.workerFailures = 0
	s.probeFailures = 0
	s.retryAt = time.Time{}
	s.remote = false
	s.plan = *r.Plan
	s.acknowledged = task.Generation
	if task.Reason == "startup" || task.Reason == "full" || task.Reason == "resume" || task.Reason == "watch" {
		s.fullAt = now.Add(ms(s.plan.FullMS))
	}
	if due(s.pollAt, now) || s.pollAt.IsZero() || s.plan.PollMS == 0 {
		s.nextPoll(now)
	}
	s.maintenance(now)
}

// Wake only at a useful deadline, with a small heartbeat to detect sleep.
func (s *schedule) wait(now time.Time) time.Duration {
	next := now.Add(10 * time.Second)
	if s.active == nil {
		for _, deadline := range []time.Time{s.pollAt, s.fullAt, s.maintainAt, s.quietAt, s.retryAt} {
			if deadline.After(now) && deadline.Before(next) {
				next = deadline
			}
		}
	}
	return next.Sub(now)
}
