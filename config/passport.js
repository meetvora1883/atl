const passport = require('passport');
const { Strategy: DiscordStrategy } = require('passport-discord');
const { db, findOrCreateUser, assignDefaultRole, assignRoleByName, addOwner, ensureDefaultSettings } = require('../db');

function getOwnerIds() {
  const raw = [process.env.OWNER_DISCORD_IDS, process.env.OWNER_DISCORD_ID].filter(Boolean).join(',');
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function grantFullOwnerAccess(userId, discordId) {
  const metaKey = `owner_synced_${discordId}`;
  const alreadySynced = db.prepare('SELECT value FROM db_meta WHERE key = ?').get(metaKey);
  if (alreadySynced) return;
  assignRoleByName.run(userId, null, 'owner');
  addOwner.run(userId, null);
  db.prepare('INSERT OR REPLACE INTO db_meta (key, value) VALUES (?, ?)').run(metaKey, '1');
}

passport.use(
  new DiscordStrategy(
    {
      clientID: process.env.DISCORD_CLIENT_ID,
      clientSecret: process.env.DISCORD_CLIENT_SECRET,
      callbackURL: process.env.DISCORD_CALLBACK_URL,
      scope: ['identify', 'email'],
    },
    (accessToken, refreshToken, profile, done) => {
      try {
        const avatarUrl = profile.avatar
          ? `https://cdn.discordapp.com/avatars/${profile.id}/${profile.avatar}.png`
          : null;

        const user = findOrCreateUser({
          discord_id: profile.id,
          username: profile.username,
          discriminator: profile.discriminator || null,
          avatar: avatarUrl,
          banner: null,
          email: profile.email || null,
        });

        assignDefaultRole.run(user.id, null);
        ensureDefaultSettings(user.id);

        if (getOwnerIds().includes(String(profile.id))) {
          grantFullOwnerAccess(user.id, profile.id);
        }

        return done(null, user);
      } catch (err) {
        return done(err, null);
      }
    }
  )
);

module.exports = passport;
module.exports.grantFullOwnerAccess = grantFullOwnerAccess;
