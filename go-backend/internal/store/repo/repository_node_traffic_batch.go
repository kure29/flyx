package repo

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"go-backend/internal/store/model"
	"gorm.io/gorm/clause"
	"log"
	"math"
	"sort"
	"time"
)

// SaveNodeMetricBatch keeps samples, counter baselines and history increments
// atomic. Retrying an uncertain commit cannot add the same bytes twice.
func (r *Repository) SaveNodeMetricBatch(stream string, sequence int64, samples []*model.NodeMetric) error {
	data, err := json.Marshal(samples)
	if err != nil {
		return err
	}
	digest := fmt.Sprintf("%x", sha256.Sum256(data))
	_, err = r.ApplyTrafficBatch("node-history:"+stream, sequence, digest, func(tx *Repository) error {
		byNode := map[int64][]*model.NodeMetric{}
		for _, sample := range samples {
			if sample.NodeID > 0 && sample.NetInBytes >= 0 && sample.NetOutBytes >= 0 {
				byNode[sample.NodeID] = append(byNode[sample.NodeID], sample)
			}
		}
		ids := make([]int64, 0, len(byNode))
		for id := range byNode {
			ids = append(ids, id)
		}
		sort.Slice(ids, func(i, j int) bool { return ids[i] < ids[j] })
		for _, id := range ids {
			nodeSamples := byNode[id]
			sort.SliceStable(nodeSamples, func(i, j int) bool {
				return nodeSamples[i].Timestamp < nodeSamples[j].Timestamp
			})
			baseline := model.NodeTrafficBaseline{NodeID: id}
			if err := tx.db.Clauses(clause.OnConflict{DoNothing: true}).Create(&baseline).Error; err != nil {
				return err
			}
			if err := tx.db.Clauses(clause.Locking{Strength: "UPDATE"}).First(&baseline, "node_id = ?", id).Error; err != nil {
				return err
			}
			if baseline.Timestamp == 0 {
				// Upgrade from the old in-memory accumulator using its last
				// successfully saved raw sample, when one is available.
				latest, err := tx.GetLatestNodeMetric(id)
				if err != nil {
					return err
				}
				if latest != nil && hasNetworkCounter(latest.NetInBytes, latest.NetOutBytes) {
					baseline.InBytes, baseline.OutBytes, baseline.Uptime, baseline.Timestamp = latest.NetInBytes, latest.NetOutBytes, latest.Uptime, latest.Timestamp
				}
			}
			traffic := map[int64][2]int64{}
			for _, sample := range nodeSamples {
				if !hasNetworkCounter(sample.NetInBytes, sample.NetOutBytes) {
					// A (0, 0) reading on a live node indicates a missing or
					// failed counter read; never seed or overwrite the baseline
					// with zeros or the next reading would book the node's
					// entire lifetime counter as a single delta.
					continue
				}
				if sample.Timestamp < baseline.Timestamp {
					continue
				}
				if baseline.Timestamp > 0 {
					in, out := trafficDelta(baseline, sample)
					if in > 0 || out > 0 {
						hour := sample.Timestamp - sample.Timestamp%int64(15*time.Minute/time.Millisecond)
						total := traffic[hour]
						total[0] += in
						total[1] += out
						traffic[hour] = total
					}
				}
				nextUptime := sample.Uptime
				if nextUptime <= 0 && baseline.Uptime > 0 {
					// Preserve estimated uptime across a transient host.Uptime()
					// read failure so a later counter drop is not misread as a reboot.
					nextUptime = baseline.Uptime + max((sample.Timestamp-baseline.Timestamp)/1000, 0)
				}
				baseline.InBytes, baseline.OutBytes, baseline.Uptime, baseline.Timestamp = sample.NetInBytes, sample.NetOutBytes, nextUptime, sample.Timestamp
			}
			rows := make([]model.NodeTraffic, 0, len(traffic))
			for hour, total := range traffic {
				rows = append(rows, model.NodeTraffic{NodeID: id, Hour: hour, BucketMinutes: 15, InBytes: total[0], OutBytes: total[1]})
			}
			if err := tx.AddNodeTraffic(rows); err != nil {
				return err
			}
			if err := tx.db.Save(&baseline).Error; err != nil {
				return err
			}
		}
		// GORM assigns IDs even when a transaction later rolls back. Keep the
		// pending input immutable so its digest remains stable on retries.
		copies := make([]*model.NodeMetric, len(samples))
		for i, sample := range samples {
			copy := *sample
			copy.ID = 0
			copies[i] = &copy
		}
		return tx.InsertNodeMetricBatch(copies)
	})
	return err
}

// rebootSlackSeconds is how far the computed boot time may move between two
// samples (clock jitter, report delay) before it counts as a reboot.
const rebootSlackSeconds = 120

// maxPlausibleBytesPerSec caps a single step's per-direction delta (40 Gbps =
// 5 GB/s). A counter jump exceeding this rate indicates a baseline mismatch,
// interface rebind, or host switch rather than real traffic; we re-baseline
// silently instead of booking a phantom spike.
const maxPlausibleBytesPerSec int64 = 5 * 1000 * 1000 * 1000

func hasNetworkCounter(inBytes, outBytes int64) bool {
	return inBytes >= 0 && outBytes >= 0 && (inBytes > 0 || outBytes > 0)
}

func allNonZeroCountersDropped(prev model.NodeTrafficBaseline, sample *model.NodeMetric) bool {
	if prev.InBytes > 0 && sample.NetInBytes >= prev.InBytes {
		return false
	}
	if prev.OutBytes > 0 && sample.NetOutBytes >= prev.OutBytes {
		return false
	}
	return sample.NetInBytes < prev.InBytes || sample.NetOutBytes < prev.OutBytes
}

func withinPlausibleRate(inBytes, outBytes, windowSec int64) bool {
	if windowSec < 1 {
		windowSec = 1
	}
	if windowSec >= math.MaxInt64/maxPlausibleBytesPerSec {
		return true
	}
	limit := windowSec * maxPlausibleBytesPerSec
	return inBytes <= limit && outBytes <= limit
}

// trafficDelta is the traffic between two counter samples of a node. The
// counters are the sums over the node's network interfaces since boot.
//
// After a reboot they restart from zero, so the new sample is all new
// traffic. A counter that goes down without a reboot means an interface went
// away (a container's veth, a VPN tunnel): its bytes were already counted, so
// that step adds nothing. Treating it or a clock/baseline mismatch as a reboot
// added the whole total since boot again, tens of GBs or terabytes in one bucket.
func trafficDelta(prev model.NodeTrafficBaseline, sample *model.NodeMetric) (int64, int64) {
	elapsedSec := max((sample.Timestamp-prev.Timestamp)/1000, 1)
	windowSec := elapsedSec

	var in, out int64
	if allNonZeroCountersDropped(prev, sample) && nodeRebooted(prev, sample) {
		in, out = sample.NetInBytes, sample.NetOutBytes
		if sample.Uptime > 0 && sample.Uptime < windowSec {
			windowSec = sample.Uptime
		}
	} else {
		in = max(sample.NetInBytes-prev.InBytes, 0)
		out = max(sample.NetOutBytes-prev.OutBytes, 0)
	}

	if !withinPlausibleRate(in, out, windowSec) {
		log.Printf("node traffic anomaly: re-baselining node=%d delta_in=%d delta_out=%d window_s=%d prev=(in=%d out=%d up=%d) cur=(in=%d out=%d up=%d)",
			sample.NodeID, in, out, windowSec,
			prev.InBytes, prev.OutBytes, prev.Uptime,
			sample.NetInBytes, sample.NetOutBytes, sample.Uptime)
		return 0, 0
	}
	return in, out
}

// nodeRebooted reports whether the node booted again between the samples:
// its new boot time (sample time minus uptime) must lie at or after the
// previous sample (within clock slack) and either uptime went back or boot
// time moved later. Without uptimes on either sample, a full counter drop is
// taken as a reboot (still bounded by withinPlausibleRate in trafficDelta).
func nodeRebooted(prev model.NodeTrafficBaseline, sample *model.NodeMetric) bool {
	prevSec := prev.Timestamp / 1000
	sampleSec := sample.Timestamp / 1000

	if prev.Uptime > 0 && sample.Uptime > 0 {
		prevBoot := prevSec - prev.Uptime
		boot := sampleSec - sample.Uptime
		if boot < prevSec-rebootSlackSeconds {
			return false
		}
		return sample.Uptime < prev.Uptime || boot > prevBoot+rebootSlackSeconds
	}
	if prev.Uptime > 0 && sample.Uptime <= 0 {
		return false
	}
	if prev.Uptime <= 0 && sample.Uptime > 0 {
		boot := sampleSec - sample.Uptime
		return boot >= prevSec-rebootSlackSeconds && allNonZeroCountersDropped(prev, sample)
	}
	return allNonZeroCountersDropped(prev, sample)
}
