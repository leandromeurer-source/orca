// Metadata about the access a project uses; no column holds a value. One row per project and alias,
// revoked ones included: registering a revoked alias again renews its row.
const ISO_DATE = (column: string): string =>
  `${column} TEXT CHECK(${column} IS NULL OR date(${column}) IS ${column})`

export const ACCESS_ITEM_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS access_items (
  id           TEXT PRIMARY KEY,
  project_path TEXT NOT NULL,
  alias        TEXT NOT NULL,
  kind         TEXT NOT NULL CHECK(kind IN ('secret', 'connector', 'mcp', 'paired_host', 'other')),
  purpose      TEXT NOT NULL,
  access_level TEXT NOT NULL CHECK(access_level IN ('read_only', 'file_import', 'write')),
  owner        TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'active'
               CHECK(status IN ('requested', 'active', 'expired', 'revoked')),
  ${ISO_DATE('expires_on')},
  ${ISO_DATE('review_on')},
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(project_path, alias)
);

CREATE TRIGGER IF NOT EXISTS trg_access_items_updated_at
AFTER UPDATE ON access_items
WHEN NEW.updated_at IS OLD.updated_at
BEGIN
  UPDATE access_items SET updated_at = datetime('now') WHERE id = NEW.id;
END;
`
