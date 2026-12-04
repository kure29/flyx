package model

// TunnelEntryFailover owns the settings for one existing DNS record. The
// API token is kept in the panel database and omitted from logical backups.
type TunnelEntryFailover struct {
	TunnelID int64  `gorm:"column:tunnel_id;primaryKey;autoIncrement:false"`
	Domain   string `gorm:"not null;uniqueIndex"`
	ZoneID   string `gorm:"column:zone_id;not null"`
	RecordID string `gorm:"column:record_id;not null"`
	APIToken string `gorm:"column:api_token;not null" json:"-"`
	Port     int    `gorm:"not null"`
}

func (TunnelEntryFailover) TableName() string { return "tunnel_entry_failover" }
