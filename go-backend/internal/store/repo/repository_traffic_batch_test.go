package repo

import (
	"errors"
	"go-backend/internal/store/model"
	"path/filepath"
	"testing"
)

func TestNodeTrafficBatchAcknowledgementIsIdempotent(t *testing.T) {
	r, err := Open(filepath.Join(t.TempDir(), "batch.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	initial := []*model.NodeMetric{{NodeID: 7, Timestamp: 1000, NetInBytes: 100, Uptime: 10}}
	batch := []*model.NodeMetric{{NodeID: 7, Timestamp: 2000, NetInBytes: 200, Uptime: 11}}
	if err := r.SaveNodeMetricBatch("stream", 1, initial); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 3; i++ {
		if err := r.SaveNodeMetricBatch("stream", 2, batch); err != nil {
			t.Fatal(err)
		}
	}
	totals, err := r.NodeTrafficSince(0)
	if err != nil {
		t.Fatal(err)
	}
	if totals[7][0] != 100 {
		t.Fatalf("duplicate commit: %v", totals)
	}
	var count int64
	if err := r.DB().Model(&model.NodeMetric{}).Count(&count).Error; err != nil {
		t.Fatal(err)
	}
	if count != 2 {
		t.Fatalf("duplicate raw metrics: %d", count)
	}
	batch[0].NetInBytes++
	if err := r.SaveNodeMetricBatch("stream", 2, batch); !errors.Is(err, ErrTrafficSequence) {
		t.Fatalf("reused identity accepted: %v", err)
	}
	if err := r.SaveNodeMetricBatch("stream", 4, batch); !errors.Is(err, ErrTrafficSequence) {
		t.Fatalf("sequence gap accepted: %v", err)
	}
}

func TestNodeTrafficUpgradeUsesLastSavedRawSample(t *testing.T) {
	r, err := Open(filepath.Join(t.TempDir(), "upgrade.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	old := []*model.NodeMetric{{NodeID: 1, Timestamp: 1000, Uptime: 10, NetInBytes: 1000}}
	if err := r.InsertNodeMetricBatch(old); err != nil {
		t.Fatal(err)
	}
	next := []*model.NodeMetric{{NodeID: 1, Timestamp: 2000, Uptime: 11, NetInBytes: 1200}}
	if err := r.SaveNodeMetricBatch("after-upgrade", 1, next); err != nil {
		t.Fatal(err)
	}
	totals, err := r.NodeTrafficSince(0)
	if err != nil {
		t.Fatal(err)
	}
	if totals[1][0] != 200 {
		t.Fatalf("upgrade lost the saved baseline: %v", totals)
	}
}

// A counter that drops while the node stays up (a container's interface
// went away) adds nothing; a reboot counts what was sent since boot.
func TestNodeTrafficCounterDropsAndReboots(t *testing.T) {
	r, err := Open(filepath.Join(t.TempDir(), "drops.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	const day = int64(86400)
	up := 239 * day // seconds the node has been up at the first sample
	t0 := int64(1_800_000_000_000)
	sample := func(sec, uptime, in, out int64) *model.NodeMetric {
		return &model.NodeMetric{NodeID: 3, Timestamp: t0 + sec*1000, Uptime: uptime, NetInBytes: in, NetOutBytes: out}
	}
	const tb = int64(1) << 40
	steps := [][]*model.NodeMetric{
		{sample(0, up, 10*tb, 20*tb)},
		// +1000 / +2000 bytes.
		{sample(60, up+60, 10*tb+1000, 20*tb+2000)},
		// A veth with 1 TB went away: the sum drops, the node is still up.
		{sample(120, up+120, 9*tb+1500, 19*tb+2500)},
		// +500 / +500 after the drop.
		{sample(180, up+180, 9*tb+2000, 19*tb+3000)},
		// Rebooted, then offline a day: uptime is larger than before the
		// first sample would allow, but the boot time moved.
		{sample(180+2*day, day, 7000, 8000)},
	}
	for i, batch := range steps {
		if err := r.SaveNodeMetricBatch("drops", int64(i+1), batch); err != nil {
			t.Fatal(err)
		}
	}
	totals, err := r.NodeTrafficSince(0)
	if err != nil {
		t.Fatal(err)
	}
	if got, want := totals[3], [2]int64{1000 + 500 + 7000, 2000 + 500 + 8000}; got != want {
		t.Fatalf("traffic %v, want %v (a dropped interface must not add its total again)", got, want)
	}
}

func TestNodeTrafficClockJumpZeroSampleAndHostSwitchDoNotBookCumulativeSpike(t *testing.T) {
	r, err := Open(filepath.Join(t.TempDir(), "phantom.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()

	const day = int64(86400)
	const gb = int64(1) << 30
	const mb = int64(1) << 20
	t0 := int64(1_800_000_000_000)
	sample := func(nodeID, sec, uptime, in, out int64) *model.NodeMetric {
		return &model.NodeMetric{
			NodeID:      nodeID,
			Timestamp:   t0 + sec*1000,
			Uptime:      uptime,
			NetInBytes:  in,
			NetOutBytes: out,
		}
	}

	// Node 1: panel clock jump (+300s) / VM pause on a 30-day server must NOT
	// trigger a false reboot and book the 68 GB / 66 GB cumulative counters.
	steps1 := [][]*model.NodeMetric{
		{sample(1, 0, 30*day, 68*gb, 66*gb)},
		{sample(1, 305, 30*day+5, 68*gb+mb, 66*gb+mb)},
		// Transient (0, 0) counter failure must not overwrite baseline to zero.
		{sample(1, 310, 30*day+10, 0, 0)},
		{sample(1, 315, 30*day+15, 68*gb+2*mb, 66*gb+2*mb)},
		// Container restart sharing host NIC (uptime drops to 5s, counters do not reset).
		{sample(1, 320, 5, 68*gb+3*mb, 66*gb+3*mb)},
		// Transient host.Uptime() read failure (0) paired with a dropped veth.
		{sample(1, 325, 0, 67*gb+3*mb, 65*gb+3*mb)},
		{sample(1, 330, 15, 67*gb+4*mb, 65*gb+4*mb)},
	}
	for i, batch := range steps1 {
		if err := r.SaveNodeMetricBatch("n1", int64(i+1), batch); err != nil {
			t.Fatal(err)
		}
	}

	// Node 2: initial (0, 0) sample must not seed a zero baseline.
	steps2 := [][]*model.NodeMetric{
		{sample(2, 0, 30*day, 0, 0)},
		{sample(2, 5, 30*day+5, 68*gb, 66*gb)},
		{sample(2, 10, 30*day+10, 68*gb+mb, 66*gb+mb)},
	}
	for i, batch := range steps2 {
		if err := r.SaveNodeMetricBatch("n2", int64(i+1), batch); err != nil {
			t.Fatal(err)
		}
	}

	// Node 3: switched to another long-running host with shorter uptime and
	// smaller counters, then later switched to a host with much larger counters
	// in a 5s step (exceeds plausible rate) -> both re-baseline silently.
	steps3 := [][]*model.NodeMetric{
		{sample(3, 0, 60*day, 90*gb, 80*gb)},
		{sample(3, 300, 10*day, 50*gb, 40*gb)},
		{sample(3, 305, 10*day+5, 50*gb+mb, 40*gb+mb)},
		{sample(3, 310, 20*day, 120*gb, 110*gb)},
		{sample(3, 315, 20*day+5, 120*gb+mb, 110*gb+mb)},
	}
	for i, batch := range steps3 {
		if err := r.SaveNodeMetricBatch("n3", int64(i+1), batch); err != nil {
			t.Fatal(err)
		}
	}

	totals, err := r.NodeTrafficSince(0)
	if err != nil {
		t.Fatal(err)
	}
	if got, want := totals[1], [2]int64{4 * mb, 4 * mb}; got != want {
		t.Fatalf("node 1 traffic %v, want %v", got, want)
	}
	if got, want := totals[2], [2]int64{mb, mb}; got != want {
		t.Fatalf("node 2 traffic %v, want %v", got, want)
	}
	if got, want := totals[3], [2]int64{2 * mb, 2 * mb}; got != want {
		t.Fatalf("node 3 traffic %v, want %v", got, want)
	}
}
