// utils/databaseBackup.js
const cron = require('node-cron');
const archiver = require('archiver');
const fs = require('fs').promises;
const path = require('path');
const os = require('os');
const { createWriteStream } = require('fs');
const { EmbedBuilder } = require('discord.js');
const cronstrue = require('cronstrue');
const parser = require('cron-parser');
const { db } = require('../db');

// ─── Constants ──────────────────────────────────────────────────────
const COUNTER_FILE = path.join(__dirname, '..', 'data', 'backup-counter.json');
const TIMEZONE = process.env.DATABASE_BACKUP_TIMEZONE || 'Asia/Kolkata';

// ─── Global lock ──────────────────────────────────────────────────
let backupInProgress = false;

// ─── Helper: get human-readable schedule and next run ──────────────
function getScheduleInfo(expression, timezone) {
  try {
    const human = cronstrue.toString(expression);
    const interval = parser.parseExpression(expression, { tz: timezone });
    const next = interval.next().toDate();
    const nextStr = next.toLocaleString('en-IN', {
      timeZone: timezone,
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    });
    return { human, next: nextStr };
  } catch (_) {
    return { human: expression, next: 'Unknown (invalid cron)' };
  }
}

// ─── Helper: read/write counter ──────────────────────────────────
async function getBackupCounter() {
  await fs.mkdir(path.dirname(COUNTER_FILE), { recursive: true });

  let counter = { date: null, count: 0 };
  try {
    const data = await fs.readFile(COUNTER_FILE, 'utf8');
    counter = JSON.parse(data);
  } catch (_) { /* start fresh */ }

  const now = new Date();
  const today = now.toLocaleDateString('en-CA', { timeZone: TIMEZONE }); // YYYY-MM-DD

  if (counter.date !== today) {
    counter.date = today;
    counter.count = 1;
  } else {
    counter.count += 1;
  }

  await fs.writeFile(COUNTER_FILE, JSON.stringify(counter, null, 2));
  return counter;
}

// ─── Permission helper ──────────────────────────────────────────
async function hasRequiredPermissions(channel) {
  const botMember = channel.guild.members.me;
  if (!botMember) return false;
  const perms = channel.permissionsFor(botMember);
  return perms.has(['ViewChannel', 'SendMessages', 'AttachFiles']);
}

// ─── Cleanup old backups (individual delete) ───────────────────
async function cleanupOldBackups(channel) {
  try {
    const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;
    const messages = await channel.messages.fetch({ limit: 100 });
    const toDelete = messages.filter(m =>
      m.author.id === channel.client.user.id &&
      m.attachments.size > 0 &&
      m.createdTimestamp < thirtyDaysAgo &&
      m.embeds.some(embed => embed.title === '📦 Database Backup')
    );
    if (toDelete.size === 0) return;

    console.log(`[DB Backup] Deleting ${toDelete.size} old backup message(s)...`);
    for (const message of toDelete.values()) {
      await message.delete().catch(() => {});
    }
    console.log(`[DB Backup] Deleted ${toDelete.size} old backup message(s).`);
  } catch (err) {
    console.warn('[DB Backup] Cleanup skipped:', err.message);
  }
}

// ─── Core backup function ───────────────────────────────────────
async function performBackup(botClient, isRetry = false) {
  if (backupInProgress) {
    console.warn('[DB Backup] Backup already in progress. Skipping.');
    return;
  }
  backupInProgress = true;

  const channelId = process.env.DATABASE_BACKUP_CHANNEL_ID;
  if (!channelId) {
    throw new Error('DATABASE_BACKUP_CHANNEL_ID is not set');
  }

  const logPrefix = isRetry ? '[DB Backup Retry]' : '[DB Backup]';
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'db-backup-'));
  const zipPath = path.join(tempDir, `backup-${Date.now()}.zip`);

  try {
    // ── Start log ──
    const now = new Date();
    const dateStr = now.toLocaleDateString('en-IN', { timeZone: TIMEZONE, day: 'numeric', month: 'short', year: 'numeric' });
    const timeStr = now.toLocaleTimeString('en-IN', { timeZone: TIMEZONE, hour12: false });
    const counter = await getBackupCounter();
    const backupNumber = String(counter.count).padStart(3, '0');

    console.log(`
═══════════════════════════════════════════════
📦 Database Backup Started
═══════════════════════════════════════════════
Backup #    : ${backupNumber}
Date        : ${dateStr}
Time        : ${timeStr} IST
${isRetry ? '⚠️  Retry attempt' : ''}
═══════════════════════════════════════════════
`);

    // 1. Checkpoint WAL
    db.pragma('wal_checkpoint(FULL)');
    console.log('[1/5] SQLite checkpoint completed.');

    // 2. Determine files to back up
    const dbDir = path.join(__dirname, '..', 'db');
    const baseFiles = ['hypercity.sqlite', 'sessions.sqlite'];
    const filesToBackup = [];
    for (const base of baseFiles) {
      filesToBackup.push(base);
      for (const ext of ['-wal', '-shm']) {
        const candidate = base + ext;
        try {
          await fs.access(path.join(dbDir, candidate));
          filesToBackup.push(candidate);
        } catch (_) { /* skip */ }
      }
    }

    // 3. Copy files to temp and collect sizes
    const fileSizes = {};
    for (const file of filesToBackup) {
      const src = path.join(dbDir, file);
      const dest = path.join(tempDir, file);
      await fs.copyFile(src, dest);
      const stat = await fs.stat(src);
      fileSizes[file] = stat.size;
    }
    console.log(`[2/5] Copied ${filesToBackup.length} database files.`);

    // 4. Create ZIP
    await new Promise((resolve, reject) => {
      const output = createWriteStream(zipPath);
      const archive = archiver('zip', { zlib: { level: 9 } });
      output.on('close', () => {
        const sizeMB = (archive.pointer() / (1024 * 1024)).toFixed(2);
        console.log(`[3/5] ZIP archive created (${sizeMB} MB).`);
        resolve();
      });
      archive.on('error', reject);
      archive.pipe(output);
      for (const file of filesToBackup) {
        archive.file(path.join(tempDir, file), { name: file });
      }
      archive.finalize();
    });

    // 5. Get ZIP size
    const stats = await fs.stat(zipPath);
    const zipSizeMB = (stats.size / (1024 * 1024)).toFixed(2);

    // 6. Prepare database sizes summary
    const dbSizeLines = [];
    for (const file of ['hypercity.sqlite', 'sessions.sqlite']) {
      if (fileSizes[file] !== undefined) {
        const sizeMB = (fileSizes[file] / (1024 * 1024)).toFixed(2);
        dbSizeLines.push(`${file} : ${sizeMB} MB`);
      }
    }
    const dbSizeSummary = dbSizeLines.join('\n') || 'N/A';

    // 7. Filename
    const zipFileName = `backup-${counter.date}-${backupNumber}.zip`;

    // 8. Prepare embed
    const embed = new EmbedBuilder()
      .setTitle('📦 Database Backup')
      .setColor(0x2ECC71)
      .setThumbnail(botClient.user.displayAvatarURL())
      .addFields(
        { name: '📅 Date', value: dateStr, inline: true },
        { name: '🕒 Time', value: `${timeStr} IST`, inline: true },
        { name: '🔢 Backup #', value: `#${backupNumber}`, inline: true },
        {
          name: '📁 Database Files',
          value: filesToBackup.map(f => `• ${f}`).join('\n'),
          inline: false
        },
        {
          name: '🗂 Backup File',
          value: `\`${zipFileName}\``,
          inline: false
        },
        {
          name: '💾 Database Sizes',
          value: dbSizeSummary,
          inline: false
        },
        {
          name: '📦 ZIP Size',
          value: `${zipSizeMB} MB`,
          inline: true
        }
      )
      .setTimestamp()
      .setFooter({ text: 'HyperCity Dashboard • Automatic Backup' });

    // 9. Fetch channel, verify it's text-based
    const channel = await botClient.channels.fetch(channelId);
    if (!channel) throw new Error(`Channel ${channelId} not found`);
    if (!channel.isTextBased()) {
      throw new Error('Backup channel is not text-based.');
    }
    if (!(await hasRequiredPermissions(channel))) {
      throw new Error('Bot lacks ViewChannel, SendMessages, or AttachFiles permissions.');
    }

    // 10. Send embed + file
    await channel.send({
      embeds: [embed],
      files: [{
        attachment: zipPath,
        name: zipFileName
      }]
    });

    console.log(`[4/5] Uploaded to Discord (#${channel.name}).`);

    // 11. Cleanup old backups (non‑critical)
    await cleanupOldBackups(channel);

    // 12. Remove temp files
    await fs.rm(tempDir, { recursive: true, force: true });
    console.log('[5/5] Temporary files cleaned.');

    // ── Success log ──
    console.log(`
═══════════════════════════════════════════════
✅ Database Backup Completed
═══════════════════════════════════════════════
File        : ${zipFileName}
ZIP Size    : ${zipSizeMB} MB
Databases   : ${filesToBackup.length}
Uploaded to : #${channel.name}
═══════════════════════════════════════════════
`);

  } catch (err) {
    // Clean up temp directory on error
    try { await fs.rm(tempDir, { recursive: true, force: true }); } catch (_) {}

    // ── Failure log ──
    console.error(`
═══════════════════════════════════════════════
❌ Database Backup Failed
═══════════════════════════════════════════════
Reason : ${err.message}
${!isRetry ? '\nRetrying in 60 seconds...' : 'Retry also failed.'}
═══════════════════════════════════════════════
`);

    if (!isRetry) {
      console.log('[DB Backup] Retrying in 60 seconds...');
      await new Promise(resolve => setTimeout(resolve, 60000));
      backupInProgress = false;
      await performBackup(botClient, true);
    } else {
      throw err;
    }
  } finally {
    backupInProgress = false;
  }
}

// ─── Validate cron expression ──────────────────────────────────
function isValidCron(expression) {
  try {
    cron.schedule(expression, () => {}, { timezone: 'UTC' });
    return true;
  } catch (_) {
    return false;
  }
}

// ─── Public initializer ────────────────────────────────────────
function initBackupScheduler(botClient) {
  const channelId = process.env.DATABASE_BACKUP_CHANNEL_ID;
  if (!channelId) {
    console.warn('[DB Backup] DATABASE_BACKUP_CHANNEL_ID not set. Scheduler disabled.');
    return;
  }

  // Validate channel exists (non‑blocking)
  botClient.channels.fetch(channelId)
    .then(channel => {
      if (!channel) {
        console.warn(`[DB Backup] Channel ${channelId} not found. Scheduler disabled.`);
        return;
      }
      if (!channel.isTextBased()) {
        console.warn(`[DB Backup] Channel ${channelId} is not text‑based. Scheduler disabled.`);
        return;
      }

      // ── Startup banner ──
      const cronExpr = process.env.DATABASE_BACKUP_CRON || '0 3 * * *';
      const timezone = process.env.DATABASE_BACKUP_TIMEZONE || 'Asia/Kolkata';
      const dbFolder = path.join(__dirname, '..', 'db');

      const { human, next } = getScheduleInfo(cronExpr, timezone);

      console.log(`
╔══════════════════════════════════════════════════════════════╗
║              📦 HyperCity Database Backup Service           ║
╠══════════════════════════════════════════════════════════════╣
║ Status          : ✅ Enabled
║ Channel         : #${channel.name}
║ Channel ID      : ${channel.id}
║ Time Zone       : ${timezone}
║ Schedule        : ${human}
║ Next Run        : ${next}
║ Retention       : 30 Days
║ Retry Policy    : 1 Retry (60 Seconds)
║ Database Folder : ${dbFolder}
╚══════════════════════════════════════════════════════════════╝
`);
    })
    .catch(err => console.warn(`[DB Backup] Could not fetch channel: ${err.message}`));

  let cronExpression = (process.env.DATABASE_BACKUP_CRON || '0 3 * * *').trim();
  const timezone = process.env.DATABASE_BACKUP_TIMEZONE || 'Asia/Kolkata';

  if (!isValidCron(cronExpression)) {
    console.warn(`[DB Backup] Invalid cron expression: "${cronExpression}". Falling back to "0 3 * * *".`);
    cronExpression = '0 3 * * *';
  }

  // ── Schedule the job ──
  cron.schedule(cronExpression, async () => {
    // Log that the cron job triggered
    const now = new Date();
    const timeStr = now.toLocaleString('en-IN', { timeZone: timezone });
    console.log(`
╔════════════════════════════════════════════╗
║ ⏰ Scheduled Backup Triggered
╠════════════════════════════════════════════╣
║ Time : ${timeStr}
╚════════════════════════════════════════════╝
`);

    try {
      await performBackup(botClient);
    } catch (err) {
      console.error('[DB Backup] Unhandled error during scheduled backup:', err);
    }
  }, { timezone });

  console.log(`[DB Backup] Scheduler initialized with cron "${cronExpression}" (${timezone}).`);
}

module.exports = { initBackupScheduler };