package repo

import (
	"errors"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"go-backend/internal/store/model"
)

func (r *Repository) EntryFailover(tunnelID int64) (*model.TunnelEntryFailover, error) {
	var cfg model.TunnelEntryFailover
	err := r.db.Take(&cfg, "tunnel_id = ?", tunnelID).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &cfg, nil
}

func (r *Repository) SaveEntryFailover(cfg *model.TunnelEntryFailover) error {
	return r.db.Transaction(func(tx *gorm.DB) error {
		var tunnel model.Tunnel
		if err := tx.Select("id").Take(&tunnel, "id = ?", cfg.TunnelID).Error; err != nil {
			return err
		}
		return tx.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "tunnel_id"}},
			DoUpdates: clause.AssignmentColumns([]string{"domain", "zone_id", "record_id", "api_token", "port"}),
		}).Create(cfg).Error
	})
}

func (r *Repository) DeleteEntryFailover(tunnelID int64) error {
	return r.db.Delete(&model.TunnelEntryFailover{}, "tunnel_id = ?", tunnelID).Error
}

func (r *Repository) ListEntryFailoverTunnelIDs() ([]int64, error) {
	var ids []int64
	err := r.db.Model(&model.TunnelEntryFailover{}).Order("tunnel_id ASC").Pluck("tunnel_id", &ids).Error
	return ids, err
}

func (r *Repository) EntryFailoverDomains() (map[int64]string, error) {
	var rows []model.TunnelEntryFailover
	if err := r.db.Select("tunnel_id", "domain").Find(&rows).Error; err != nil {
		return nil, err
	}
	domains := make(map[int64]string, len(rows))
	for _, row := range rows {
		domains[row.TunnelID] = row.Domain
	}
	return domains, nil
}

// HasSharedEntryProbePort checks that the probe port belongs to one active
// forward deployed on every entry, rather than some unrelated listener.
func (r *Repository) HasSharedEntryProbePort(tunnelID int64, port int, entryIDs []int64) (bool, error) {
	var row struct{ ForwardID int64 }
	res := r.db.Table("forward_port").Select("forward_port.forward_id").
		Joins("JOIN forward ON forward.id = forward_port.forward_id").
		Where("forward.tunnel_id = ? AND forward.status = 1 AND forward_port.port = ? AND forward_port.node_id IN ?", tunnelID, port, entryIDs).
		Group("forward_port.forward_id").Having("COUNT(DISTINCT forward_port.node_id) = ?", len(entryIDs)).Limit(1).Scan(&row)
	return res.RowsAffected > 0, res.Error
}
