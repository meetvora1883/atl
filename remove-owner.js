// remove-owner.js
// One‑time script to remove the 'owner' role from a specific Discord user.
// Discord ID is hardcoded below – edit if needed.

// ─── EDIT THIS ──────────────────────────────────────────────
const DISCORD_ID_TO_REMOVE = '300453184055541763';   // <-- target Discord ID
// ─────────────────────────────────────────────────────────────

// Load your app's database connection
const dbModule = require('./db');
const db = dbModule.db || dbModule;

if (!db || typeof db.prepare !== 'function') {
  console.error('❌ Could not load database. Check ./db.js');
  process.exit(1);
}

console.log(`🔍 Looking for user with Discord ID: ${DISCORD_ID_TO_REMOVE}`);

try {
  // Find the user
  const user = db.prepare('SELECT id FROM users WHERE discord_id = ?').get(DISCORD_ID_TO_REMOVE);
  if (!user) {
    console.log(`ℹ️ No user found with Discord ID ${DISCORD_ID_TO_REMOVE}.`);
    process.exit(0);
  }

  // Get the 'owner' role
  const role = db.prepare('SELECT id FROM roles WHERE name = ?').get('owner');
  if (!role) {
    console.warn('⚠️ "owner" role does not exist in the database.');
    process.exit(1);
  }

  // Remove the assignment
  const result = db.prepare('DELETE FROM user_roles WHERE user_id = ? AND role_id = ?')
    .run(user.id, role.id);

  if (result.changes > 0) {
    console.log(`✅ Removed 'owner' role from user ID ${user.id} (Discord: ${DISCORD_ID_TO_REMOVE}).`);

    // Log the action (if role_logs exists)
    try {
      db.prepare(
        `INSERT INTO role_logs (user_id, action, target_id, metadata, created_at)
         VALUES (?, ?, ?, ?, datetime('now'))`
      ).run(
        user.id,
        'role_removed',
        role.id,
        JSON.stringify({ role: 'owner', reason: 'manual removal via script' })
      );
      console.log('📝 Action logged to role_logs.');
    } catch (logErr) {
      console.warn('⚠️ Could not log removal (role_logs may not exist):', logErr.message);
    }
  } else {
    console.log(`ℹ️ User ID ${user.id} did not have the 'owner' role.`);
  }
} catch (err) {
  console.error('❌ Error during removal:', err.message);
  process.exit(1);
}

console.log('✅ Done.');