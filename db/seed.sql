-- ============================================================
-- One-Time Initial Seed Data (runs only on fresh database)
-- ============================================================

-- Roles
INSERT OR IGNORE INTO roles (name, description, color, icon, priority, enabled, protected) VALUES
  ('owner', 'Full control of the dashboard and bot', '#ff5fae', 'bi-award', 100, 1, 1),
  ('developer', 'Access to console, API health and dev tools', '#4fd1ff', 'bi-code-square', 90, 1, 0),
  ('administrator', 'Manage users, roles, and server settings', '#ffb454', 'bi-shield-fill', 80, 1, 1),
  ('moderator', 'Manage members and moderation actions', '#7a8dff', 'bi-shield', 70, 1, 0),
  ('support', 'View-only access to help members', '#6bd98a', 'bi-headset', 60, 1, 0),
  ('member', 'Standard authenticated user', '#8b8fa3', 'bi-person', 50, 1, 1),
  ('guest', 'Limited read-only access', '#5b6178', 'bi-person-badge', 10, 1, 0);

-- Permissions
INSERT OR IGNORE INTO permissions (name, description) VALUES
  ('view_dashboard', 'View the main dashboard'),
  ('manage_users', 'View and manage other users'),
  ('manage_roles', 'Create, edit and delete roles'),
  ('manage_permissions', 'Assign permissions to roles'),
  ('view_analytics', 'View analytics and charts'),
  ('manage_bot', 'Manage bot settings and commands'),
  ('manage_events', 'Create and edit events'),
  ('moderate_members', 'Warn, timeout, and ban members'),
  ('console_access', 'Access the admin console'),
  ('owner_panel', 'Access the owner panel'),
  ('ban_users', 'Ban and unban users'),
  ('manage_user_roles', 'Assign or remove roles from users'),
  ('manage_sessions', 'Revoke user sessions'),
  ('bypass_maintenance', 'Bypass maintenance mode and access the dashboard during downtime'),
  ('manage_translations', 'Manage dashboard languages and translations'),
  ('view_warboard', 'View the clan warboard map'),
  ('manage_warboard', 'Manage warboard garrison assignments'),
  ('view_attack_plans', 'View the attack planning board'),
  ('manage_attack_plans', 'Create and edit attack plans'),
  ('view_flag_calls', 'View the Flag Call system'),
  ('manage_flag_calls', 'Manage Flag Call system (lock, restart, change votes, send Discord)'),
  ('view_my_hero_images', 'View and manage personal hero images'),
  ('view_user_location', 'View user IP address, ISP, geolocation and interactive map');

-- Grant all permissions to 'owner'
INSERT OR IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r, permissions p WHERE r.name = 'owner';

-- Developer permissions
INSERT OR IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r, permissions p
WHERE r.name = 'developer'
  AND p.name IN ('view_dashboard', 'console_access', 'view_analytics');

-- Administrator permissions
INSERT OR IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r, permissions p
WHERE r.name = 'administrator'
  AND p.name IN ('view_dashboard', 'manage_users', 'manage_events', 'moderate_members', 'view_analytics',
                 'manage_roles', 'ban_users', 'manage_user_roles', 'manage_sessions', 'manage_translations',
                 'view_warboard', 'manage_warboard', 'view_attack_plans', 'manage_attack_plans',
                 'view_flag_calls', 'manage_flag_calls', 'view_my_hero_images');

-- Moderator permissions
INSERT OR IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r, permissions p
WHERE r.name = 'moderator'
  AND p.name IN ('view_dashboard', 'moderate_members', 'view_warboard', 'view_attack_plans', 'view_flag_calls');

-- Support permissions
INSERT OR IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r, permissions p
WHERE r.name = 'support'
  AND p.name IN ('view_dashboard', 'view_warboard');

-- Member permissions
INSERT OR IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r, permissions p
WHERE r.name = 'member'
  AND p.name IN ('view_dashboard', 'view_my_hero_images');

-- Server settings
INSERT OR IGNORE INTO server_settings (id, maintenance_mode) VALUES (1, 0);

-- Bot settings
INSERT OR IGNORE INTO bot_settings (id, nickname, presence_text) VALUES (1, 'Castle Hunt Bot', 'Watching over the castle');

-- Translations
INSERT OR IGNORE INTO translations (key, en, hi, gu, ta, te, ru) VALUES
  ('nav.dashboard', 'Dashboard', 'डैशबोर्ड', 'ડેશબોર્ડ', 'டாஷ்போர்டு', 'డాష్‌బోర్డ్', 'Панель управления'),
  ('nav.members', 'Members', 'सदस्य', 'સભ્યો', 'உறுப்பினர்கள்', 'సభ్యులు', 'Участники'),
  ('nav.analytics', 'Analytics', 'विश्लेषण', 'વિશ્લેષણ', 'பகுப்பாய்வு', 'విశ్લેషణ', 'Аналитика'),
  ('nav.bot', 'Bot Manager', 'बॉट प्रबंधक', 'બોટ મેનેજર', 'பாட் மேலாளர்', 'బాట్ మేనేజర్', 'Менеджер бота'),
  ('nav.moderation', 'Moderation', 'मॉडरेशन', 'મોડરેશન', 'நடுநிலையாக்கம்', 'మోడరేషన్', 'Модерация'),
  ('nav.events', 'Events', 'कार्यक्रम', 'ઇવેન્ટ્સ', 'நிகழ்வுகள்', 'ఈవెంట్స్', 'События'),
  ('nav.settings', 'Settings', 'सेटिंग्स', 'સેટિંગ્સ', 'அமைப்புகள்', 'సెట్టింగ్స్', 'Настройки'),
  ('nav.owner', 'Owner Panel', 'ओनर पैनल', 'ઓનર પેનલ', 'உரிமையாளர் குழு', 'యజమాని ప్యానెల్', 'Панель владельца'),
  ('common.save', 'Save changes', 'सहेजें', 'સાચવો', 'சேமிக்கவும்', 'సేవ్ చేయండి', 'Сохранить'),
  ('common.logout', 'Log out', 'लॉग आउट', 'લોગ આઉટ', 'வெளியேறு', 'లాగ్ అవుట్', 'Выйти');

-- Warboard buildings
INSERT OR IGNORE INTO warboard_buildings (id, name, capacity, max_shields) VALUES
  ('boathouse', 'Boathouse', 2, 2),
  ('docks', 'Docks', 2, 2),
  ('eastern_bridge', 'Eastern Bridge', 3, 3),
  ('central_bridge', 'Central Bridge', 3, 3),
  ('western_bridge', 'Western Bridge', 3, 3),
  ('main_gate', 'Main Gate', 6, 6),
  ('scriptorium', 'Scriptorium', 3, 3),
  ('laboratory', 'Laboratory', 3, 3),
  ('tower_of_elements', 'Tower of Elements', 3, 3),
  ('tower_of_foresight', 'Tower of Foresight', 3, 3),
  ('citadel', 'Citadel', 9, 9);
