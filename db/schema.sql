-- ============================================================
-- HyperCity Dashboard – Complete Schema
-- ============================================================

-- ============================================================
-- CORE TABLES
-- ============================================================

CREATE TABLE IF NOT EXISTS users (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  discord_id      TEXT UNIQUE NOT NULL,
  username        TEXT NOT NULL,
  discriminator   TEXT,
  avatar          TEXT,
  banner          TEXT,
  email           TEXT,
  bio             TEXT,
  timezone        TEXT DEFAULT 'UTC',
  last_login_at   TEXT,
  banned          INTEGER NOT NULL DEFAULT 0,
  banned_reason   TEXT,
  banned_at       TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT NOT NULL DEFAULT (datetime('now')),
    pwa_installed INTEGER NOT NULL DEFAULT 0,
first_pwa_login TEXT,
last_pwa_login TEXT,
last_web_login TEXT,
last_login_platform TEXT DEFAULT 'web',
last_browser TEXT,
last_os TEXT
);

CREATE INDEX IF NOT EXISTS idx_users_pwa_installed
ON users(pwa_installed);

CREATE INDEX IF NOT EXISTS idx_users_last_login_platform
ON users(last_login_platform);


CREATE TABLE IF NOT EXISTS sessions (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id               INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  refresh_token_hash    TEXT NOT NULL,
  prev_refresh_token_hash TEXT,
  prev_hash_expires_at  TEXT,
  device_type           TEXT,
  browser               TEXT,
  os                    TEXT,
  user_agent            TEXT,
  ip_address            TEXT,
  country               TEXT,
  remember              INTEGER NOT NULL DEFAULT 0,
  created_at            TEXT NOT NULL DEFAULT (datetime('now')),
  last_used_at          TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at            TEXT NOT NULL,
  revoked_at            TEXT
);

CREATE TABLE IF NOT EXISTS notifications (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type        TEXT NOT NULL DEFAULT 'info',
  title       TEXT NOT NULL,
  message     TEXT NOT NULL,
  read        INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);



CREATE TABLE IF NOT EXISTS settings (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  theme       TEXT NOT NULL DEFAULT 'dark',
  language    TEXT NOT NULL DEFAULT 'en',
    time_format TEXT NOT NULL DEFAULT '24',
  email_notifications INTEGER NOT NULL DEFAULT 1,
  push_notifications INTEGER NOT NULL DEFAULT 1,
  profile_public INTEGER NOT NULL DEFAULT 1,
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS roles (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT UNIQUE NOT NULL,
  description TEXT,
  color       TEXT DEFAULT '#8b8fa3',
  icon        TEXT DEFAULT 'bi-shield',
  priority    INTEGER DEFAULT 0,
  enabled     INTEGER NOT NULL DEFAULT 1,
  protected   INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS permissions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT UNIQUE NOT NULL,
  description TEXT
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id       INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id INTEGER NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE IF NOT EXISTS user_roles (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id     INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  assigned_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  assigned_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, role_id)
);

CREATE TABLE IF NOT EXISTS role_logs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action      TEXT NOT NULL,
  target_id   INTEGER,
  metadata    TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS owners (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  added_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  added_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS owner_logs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  action      TEXT NOT NULL,
  actor_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  target_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  details     TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS guild_logs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id    TEXT,
  action      TEXT NOT NULL,
  actor_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  details     TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS announcements (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  title       TEXT NOT NULL,
  body        TEXT NOT NULL,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  description TEXT,
  event_date  TEXT,
  reminder_minutes_before INTEGER,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS members (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  discord_id  TEXT UNIQUE NOT NULL,
  username    TEXT NOT NULL,
  avatar      TEXT,
  joined_at   TEXT,
  notes_count INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS member_notes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id   INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  author_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  note        TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS warnings (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id   INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  moderator_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reason      TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS bans (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id   INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  moderator_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reason      TEXT NOT NULL,
  active      INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS timeouts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id   INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  moderator_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reason      TEXT NOT NULL,
  expires_at  TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS bot_settings (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  nickname    TEXT DEFAULT 'HyperCity Bot',
  avatar_url  TEXT,
  status      TEXT DEFAULT 'online',
  presence_text TEXT DEFAULT 'Watching over the city',
  modules_json TEXT DEFAULT '{}',
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action      TEXT NOT NULL,
  target_type TEXT,
  target_id   TEXT,
  details     TEXT,
  ip_address  TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS console_logs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  level       TEXT NOT NULL,
  message     TEXT NOT NULL,
  meta        TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS api_logs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  method      TEXT NOT NULL,
  path        TEXT NOT NULL,
  status_code INTEGER,
  duration_ms INTEGER,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  ip_address  TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS translations (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  key         TEXT UNIQUE NOT NULL,
  en          TEXT,
  hi          TEXT,
  gu          TEXT,
  ta          TEXT,
  te          TEXT,
  ru          TEXT,
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS server_settings (
  id              INTEGER PRIMARY KEY CHECK (id = 1),
  maintenance_mode INTEGER NOT NULL DEFAULT 0,
  maintenance_message TEXT DEFAULT 'HyperCity is undergoing scheduled maintenance. Please check back soon.',
  settings_json   TEXT DEFAULT '{}',
  updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS failed_logins (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  discord_id  TEXT,
  reason      TEXT,
  ip_address  TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS system_logs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  category    TEXT NOT NULL,
  payload     TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS badges (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT UNIQUE NOT NULL,
  icon        TEXT,
  color       TEXT DEFAULT '#4fd1ff'
);

CREATE TABLE IF NOT EXISTS user_badges (
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  badge_id INTEGER NOT NULL REFERENCES badges(id) ON DELETE CASCADE,
  awarded_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, badge_id)
);

CREATE TABLE IF NOT EXISTS user_preferences (
  user_id      INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  widgets_json TEXT DEFAULT '["stats","announcements","activity"]',
  theme_json   TEXT DEFAULT '{}',
  updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS scheduled_tasks (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  type        TEXT NOT NULL,
  payload_json TEXT DEFAULT '{}',
  cron_expr   TEXT NOT NULL,
  enabled     INTEGER NOT NULL DEFAULT 1,
  last_run_at TEXT,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS backups (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  filename    TEXT NOT NULL,
  size_bytes  INTEGER,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ============================================================
-- WARBOARD TABLES
-- ============================================================

CREATE TABLE IF NOT EXISTS warboard_buildings (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  capacity    INTEGER NOT NULL DEFAULT 5,
  max_shields INTEGER,
  created_at  TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS warboard_garrison (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  building_id       TEXT NOT NULL REFERENCES warboard_buildings(id) ON DELETE CASCADE,
  user_id           INTEGER REFERENCES users(id) ON DELETE CASCADE,
  external_player_id INTEGER REFERENCES warboard_external_players(id) ON DELETE CASCADE,
  position          INTEGER NOT NULL,
  created_at        TEXT DEFAULT (datetime('now')),
  UNIQUE(building_id, position)
);

-- ===== IMPORTANT: warboard_external_players includes 'might' column =====
CREATE TABLE IF NOT EXISTS warboard_external_players (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  player_name TEXT NOT NULL,
  discord_id  TEXT UNIQUE,
  might       TEXT,            -- <-- external player might stored here
  created_at  TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS warboard_audit (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  building_id TEXT,
  action      TEXT NOT NULL,
  target_id   TEXT,
  details     TEXT,
  created_at  TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS player_stats (
  user_id     INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  might       TEXT,
  updated_at  TEXT DEFAULT (datetime('now'))
);

-- ============================================================
-- PLAYER HERO IMAGES – supports both Discord & external
-- ============================================================
-- DROP TABLE IF EXISTS player_hero_images;
-- 2. Create the table with all columns
CREATE TABLE IF NOT EXISTS player_hero_images (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  player_type       TEXT NOT NULL CHECK (player_type IN ('discord', 'external')),
  user_id           INTEGER REFERENCES users(id) ON DELETE CASCADE,
  external_player_id INTEGER REFERENCES warboard_external_players(id) ON DELETE CASCADE,
  image_path        TEXT NOT NULL,
  display_order     INTEGER DEFAULT 0,
  created_at        TEXT DEFAULT (datetime('now')),
  updated_at        TEXT DEFAULT (datetime('now')),
  uploaded_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  upload_source     TEXT DEFAULT 'web',
    file_hash TEXT,
    
  CHECK (
    (player_type = 'discord' AND user_id IS NOT NULL AND external_player_id IS NULL) OR
    (player_type = 'external' AND external_player_id IS NOT NULL AND user_id IS NULL)
  )
);

-- 3. Recreate indexes
CREATE INDEX IF NOT EXISTS idx_hero_images_discord ON player_hero_images (player_type, user_id);
CREATE INDEX IF NOT EXISTS idx_hero_images_external ON player_hero_images (player_type, external_player_id);
CREATE INDEX IF NOT EXISTS idx_hero_images_uploaded_by ON player_hero_images (uploaded_by);
CREATE INDEX IF NOT EXISTS idx_player_hero_hash ON player_hero_images(uploaded_by, file_hash);

-- ============================================================
-- ATTACK PLANS
-- ============================================================
CREATE TABLE IF NOT EXISTS attack_plans (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  building_id     TEXT NOT NULL REFERENCES warboard_buildings(id) ON DELETE CASCADE,
  position        INTEGER NOT NULL,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  our_might       TEXT,
  opponent_might  TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (building_id, position)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_attack_plans_building_user
  ON attack_plans (building_id, user_id);

CREATE INDEX IF NOT EXISTS idx_attack_plans_building
  ON attack_plans (building_id);

CREATE TABLE IF NOT EXISTS attack_plan_backups (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  building_id    TEXT NOT NULL REFERENCES warboard_buildings(id) ON DELETE CASCADE,
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  display_order  INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (building_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_attack_plan_backups_building
  ON attack_plan_backups (building_id, display_order);
  
  
 
-- ============================================================
-- FLAG CALLS
-- ============================================================
-- Enable foreign key enforcement
PRAGMA foreign_keys = ON;

-- Global settings
CREATE TABLE IF NOT EXISTS warboard_flag_settings (
    id                   INTEGER PRIMARY KEY CHECK (id = 1),
    default_channel_id   TEXT,
    default_channel_name TEXT,
    updated_by           INTEGER REFERENCES users(id) ON DELETE SET NULL,
    updated_at           TEXT DEFAULT (datetime('now'))
);

-- User configuration (versioned, optimistic locking)
CREATE TABLE IF NOT EXISTS warboard_flag_messages (
    id             TEXT PRIMARY KEY,
    title          TEXT DEFAULT 'Flag Call',
    description    TEXT DEFAULT '',
    footer         TEXT DEFAULT 'Click a button to vote',
    embed_color    TEXT DEFAULT '#2ecc71',
    channel_id     TEXT,                          -- override default channel
    guild_id       TEXT,
    locked         INTEGER NOT NULL DEFAULT 0 CHECK (locked IN (0, 1)),
    display_order  INTEGER NOT NULL DEFAULT 0 CHECK (display_order >= 0),
    created_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at     TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at     TEXT NOT NULL DEFAULT (datetime('now')),
    deleted        INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0, 1)),
    version        INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1)
);

-- Runtime state (no versioning, updated frequently)
CREATE TABLE IF NOT EXISTS warboard_flag_runtime (
    message_id          TEXT PRIMARY KEY REFERENCES warboard_flag_messages(id) ON DELETE CASCADE,
    discord_message_id  TEXT,
    last_sync           TEXT DEFAULT (datetime('now')),
    last_error          TEXT,
    sync_status         TEXT DEFAULT 'ok' CHECK (sync_status IN ('ok', 'error', 'pending')),
    last_discord_edit   TEXT DEFAULT (datetime('now'))
);

-- Buttons (configuration, soft-deletable)
CREATE TABLE IF NOT EXISTS warboard_flag_buttons (
    id             TEXT PRIMARY KEY,
    message_id     TEXT NOT NULL REFERENCES warboard_flag_messages(id) ON DELETE CASCADE,
    label          TEXT NOT NULL,
    emoji          TEXT,
    style          INTEGER NOT NULL DEFAULT 1 CHECK (style BETWEEN 1 AND 4),
    value          INTEGER,
    custom_id      TEXT NOT NULL UNIQUE,
    display_order  INTEGER NOT NULL DEFAULT 0 CHECK (display_order >= 0),
    archived       INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    archived_by_deletion INTEGER NOT NULL DEFAULT 0 CHECK (archived_by_deletion IN (0, 1)),
    deleted        INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0, 1)),
    created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Votes
CREATE TABLE IF NOT EXISTS warboard_flag_votes (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    message_id     TEXT NOT NULL REFERENCES warboard_flag_messages(id) ON DELETE CASCADE,
    button_id      TEXT NOT NULL REFERENCES warboard_flag_buttons(id) ON DELETE CASCADE,
    discord_id     TEXT NOT NULL,
    username       TEXT NOT NULL,
    avatar         TEXT,
    submitted_at   TEXT NOT NULL DEFAULT (datetime('now')),
    edited_by      TEXT,
    edited_at      TEXT,
    deleted        INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0, 1))
);

-- Unique constraints (only for non‑deleted, non‑archived buttons)
CREATE UNIQUE INDEX IF NOT EXISTS idx_flag_buttons_label_unique
    ON warboard_flag_buttons(message_id, label)
    WHERE deleted = 0 AND archived = 0;

CREATE UNIQUE INDEX IF NOT EXISTS idx_flag_buttons_value_unique
    ON warboard_flag_buttons(message_id, value)
    WHERE value IS NOT NULL AND deleted = 0 AND archived = 0;

CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_vote
    ON warboard_flag_votes(message_id, discord_id)
    WHERE deleted = 0;

-- Performance indexes
CREATE INDEX IF NOT EXISTS idx_flag_votes_message ON warboard_flag_votes(message_id);
CREATE INDEX IF NOT EXISTS idx_flag_votes_button ON warboard_flag_votes(button_id);
CREATE INDEX IF NOT EXISTS idx_flag_votes_discord ON warboard_flag_votes(discord_id);
CREATE INDEX IF NOT EXISTS idx_flag_votes_user_message ON warboard_flag_votes(discord_id, message_id);
CREATE INDEX IF NOT EXISTS idx_flag_votes_button_deleted ON warboard_flag_votes(button_id, deleted);
CREATE INDEX IF NOT EXISTS idx_flag_messages_deleted ON warboard_flag_messages(deleted, display_order);
CREATE INDEX IF NOT EXISTS idx_flag_buttons_order ON warboard_flag_buttons(message_id, display_order);


CREATE TABLE IF NOT EXISTS db_meta (
  key   TEXT PRIMARY KEY,
  value TEXT
);

  -- ============================================================
-- WARBOARD LOGS & UNDO (for activity history and undo)
-- ============================================================

CREATE TABLE IF NOT EXISTS warboard_logs (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  building_id    TEXT,
  action         TEXT NOT NULL,
  actor_id       TEXT,
  actor_name     TEXT,
  actor_avatar   TEXT,
  target_id      TEXT,
  target_name    TEXT,
  details        TEXT,
  created_at     TEXT DEFAULT (datetime('now')),
  is_undo        INTEGER DEFAULT 0,
  undoable       INTEGER DEFAULT 1,
  undo_parent_id INTEGER,
  extra_data     TEXT
);

CREATE TABLE IF NOT EXISTS warboard_log_undo (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  log_id         INTEGER NOT NULL,
  undo_log_id    INTEGER NOT NULL,
  created_at     TEXT DEFAULT (datetime('now'))
);


-- ============================================================
-- DISCORD DM HISTORY (for storing sent messages and deletion)
-- ============================================================
CREATE TABLE IF NOT EXISTS warboard_dm_history (
    id                   INTEGER PRIMARY KEY AUTOINCREMENT,
    discord_user_id      TEXT NOT NULL,
    dm_channel_id        TEXT NOT NULL,
    discord_message_id   TEXT NOT NULL,
    template_id          INTEGER,
    message_content      TEXT,
    sent_by              INTEGER REFERENCES users(id) ON DELETE SET NULL,
    sent_at              TEXT DEFAULT (datetime('now')),
    deleted_at           TEXT,
    delete_status        TEXT DEFAULT 'active'
);

CREATE INDEX IF NOT EXISTS idx_dm_user ON warboard_dm_history(discord_user_id);
CREATE INDEX IF NOT EXISTS idx_dm_message ON warboard_dm_history(discord_message_id);
CREATE INDEX IF NOT EXISTS idx_dm_channel ON warboard_dm_history(dm_channel_id);

CREATE TABLE IF NOT EXISTS bot_commands (
    command_name TEXT PRIMARY KEY,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
);


-- Add ungarrisoned table
CREATE TABLE IF NOT EXISTS warboard_ungarrisoned (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    player_type TEXT NOT NULL CHECK (player_type IN ('discord', 'external')),
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    external_player_id INTEGER REFERENCES warboard_external_players(id) ON DELETE CASCADE,
    added_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    added_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now')),
    CHECK (
        (player_type = 'discord' AND user_id IS NOT NULL AND external_player_id IS NULL) OR
        (player_type = 'external' AND external_player_id IS NOT NULL AND user_id IS NULL)
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ungarrisoned_user
ON warboard_ungarrisoned(user_id)
WHERE user_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_ungarrisoned_external
ON warboard_ungarrisoned(external_player_id)
WHERE external_player_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_ungarrisoned_added_at
ON warboard_ungarrisoned(added_at);





CREATE TABLE IF NOT EXISTS warboard_dm_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,

    name TEXT NOT NULL,
    content TEXT NOT NULL,

    is_default INTEGER NOT NULL DEFAULT 0,

    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_dm_templates_user
ON warboard_dm_templates(user_id);

CREATE INDEX IF NOT EXISTS idx_dm_templates_default
ON warboard_dm_templates(user_id, is_default);
