const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { compress } = require('./imageCompressor');

// ─── Constants ─────────────────────────────────────────────
const MAX_QUEUE_SIZE = 20;
const MAX_ETA_HISTORY = 20;
const heroUploadDir = path.join(__dirname, '..', 'public', 'uploads', 'warboard', 'heroes');
if (!fs.existsSync(heroUploadDir)) fs.mkdirSync(heroUploadDir, { recursive: true });

const ALLOWED_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp'];
const ALLOWED_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

// ─── Helpers ──────────────────────────────────────────────
function formatSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

function getMimeFromBuffer(buffer) {
  if (buffer.length < 12) return null;
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4E && buffer[3] === 0x47) return 'image/png';
  if (buffer[0] === 0xFF && buffer[1] === 0xD8 && buffer[2] === 0xFF) return 'image/jpeg';
  if (buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46) {
    if (buffer[8] === 0x57 && buffer[9] === 0x45 && buffer[10] === 0x42 && buffer[11] === 0x50) return 'image/webp';
  }
  return null;
}

function computeHash(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function progressBar(current, total, isComplete = false) {
  const ratio = Math.min(current / total, 1);
  const displayRatio = isComplete ? 1 : Math.min(ratio, 0.9);
  const filled = Math.round(displayRatio * 10);
  const empty = 10 - filled;
  return '█'.repeat(filled) + '░'.repeat(empty) + ` ${Math.round(displayRatio * 100)}%`;
}

// ─── Queue Class ──────────────────────────────────────────
class UploadQueue {
  #jobs = [];
  #isProcessing = false;
  #jobIdCounter = 0;
  #etaHistory = [];
  #currentJob = null;
  #botClient = null;
  #updateInterval = null;

  setBotClient(client) {
    this.#botClient = client;
  }

  enqueue({ userId, userDbId, attachments, interaction, notifyByDM = false }) {
    if (this.#jobs.filter(j => j.status === 'waiting' || j.status === 'processing').length >= MAX_QUEUE_SIZE) {
      throw new Error('Queue full');
    }

    const job = {
      id: ++this.#jobIdCounter,
      userId,
      userDbId,
      attachments: attachments.map(a => ({ name: a.name, url: a.url })),
      notifyByDM,
      preferenceLocked: false,
      status: 'waiting',
      queuedAt: Date.now(),
      processedAt: null,
      completedAt: null,
      interactionToken: interaction.token,
      applicationId: interaction.applicationId,
      userTag: interaction.user.tag,
      results: [],
      imageTimings: [],
      currentStep: '',
    };

    this.#jobs.push(job);
    const position = this.#getPosition(job.id);
    const eta = this.#calculateETA(position);

    this.#renderJob(job);

    if (!this.#isProcessing) {
      this.#processNext();
    }

    this.#startPeriodicUpdates();

    return { jobId: job.id, position, eta };
  }

  getJob(jobId) {
    return this.#jobs.find(j => j.id === jobId) || null;
  }

  updateNotify(jobId, notifyByDM) {
    const job = this.getJob(jobId);
    if (!job) return false;
    if (job.status !== 'waiting' && job.status !== 'processing') return false;
    job.notifyByDM = notifyByDM;
    job.preferenceLocked = true;
    this.#renderJob(job);
    return true;
  }

  cancelJob(jobId) {
    const job = this.getJob(jobId);
    if (!job) return false;
    if (job.status === 'waiting') {
      job.status = 'cancelled';
      this.#jobs = this.#jobs.filter(j => j.id !== jobId);
      this.#renderJob(job);
      this.#refreshAllWaitingMessages();
      return true;
    }
    return false;
  }

  getQueueStatus() {
    const waiting = this.#jobs.filter(j => j.status === 'waiting').length;
    const processing = this.#jobs.filter(j => j.status === 'processing').length;
    const total = this.#jobs.length;
    const avgTime = this.#etaHistory.length > 0
      ? this.#etaHistory.reduce((a, b) => a + b, 0) / this.#etaHistory.length
      : 0;
    return {
      waiting,
      processing,
      total,
      averageJobTimeMs: avgTime,
      currentJob: this.#currentJob ? {
        userId: this.#currentJob.userId,
        userTag: this.#currentJob.userTag,
        progress: `${this.#currentJob.results.length}/${this.#currentJob.attachments.length}`,
      } : null,
    };
  }

  getWaitingJobs(limit = 10) {
    return this.#jobs
      .filter(j => j.status === 'waiting')
      .slice(0, limit)
      .map(j => ({
        id: j.id,
        userTag: j.userTag,
        attachments: j.attachments,
      }));
  }

  // ─── Private Methods ─────────────────────────────────────

  #getPosition(jobId) {
    const waiting = this.#jobs.filter(j => j.status === 'waiting').map(j => j.id);
    const idx = waiting.indexOf(jobId);
    return idx === -1 ? null : idx + 1;
  }

  #calculateETA(position, job = null) {
    if (!position) return 0;
    if (job && job.imageTimings.length > 0) {
      const avg = job.imageTimings.reduce((a, b) => a + b, 0) / job.imageTimings.length;
      const remaining = job.attachments.length - job.results.length;
      return Math.ceil(avg * remaining / 1000);
    }
    if (this.#etaHistory.length === 0) {
      return (position - 1) * 8 * 2;
    }
    const avg = this.#etaHistory.reduce((a, b) => a + b, 0) / this.#etaHistory.length;
    const currentRemaining = this.#currentJob ? avg * 0.5 : 0;
    return Math.ceil(((position - 1) * avg + currentRemaining) / 1000);
  }

  #startPeriodicUpdates() {
    if (this.#updateInterval) return;
    this.#updateInterval = setInterval(() => {
      const waitingJobs = this.#jobs.filter(j => j.status === 'waiting');
      for (const job of waitingJobs) {
        this.#renderJob(job);
      }
      if (this.#currentJob && this.#currentJob.status === 'processing') {
        this.#renderJob(this.#currentJob);
      }
    }, 2000);
  }

  #stopPeriodicUpdates() {
    if (this.#updateInterval) {
      clearInterval(this.#updateInterval);
      this.#updateInterval = null;
    }
  }

  // ─── Single Render Function ──────────────────────────────

  async #renderJob(job) {
    if (!job) return;

    let content = '';
    let components = [];

    // ── Cancelled ──
    if (job.status === 'cancelled') {
      content = `❌ **Upload Cancelled**\n\nYour upload has been removed from the queue.\nNo images were processed.`;
      return this.#patchMessage(job, content, components);
    }

    // ── Waiting ──
    if (job.status === 'waiting') {
      const totalWaiting = this.#jobs.filter(j => j.status === 'waiting').length;
      const position = this.#getPosition(job.id);
      const eta = this.#calculateETA(position);

      const showQueue = !(position === 1 && totalWaiting === 1);

      content = `📤 **Upload Request Received**\n\n`;
      content += `━━━━━━━━━━━━━━━━━━\n`;
      if (showQueue) {
        content += `**Status**        : 🟡 Waiting in Queue\n`;
        content += `**Queue Position** : #${position} of ${totalWaiting}\n`;
        content += `**Images**        : ${job.attachments.length}\n`;
        content += `**Estimated Wait** : ~${eta} seconds\n`;
      } else {
        content += `**Status** : ⏳ Preparing upload...\n`;
        content += `**Images** : ${job.attachments.length}\n`;
      }
      content += `━━━━━━━━━━━━━━━━━━\n\n`;

      if (job.preferenceLocked) {
        const deliveryLabel = job.notifyByDM ? 'Direct Message' : 'This Message';
        const icon = job.notifyByDM ? '📩' : '📄';
        content += `${icon} **Delivery** : ${deliveryLabel}\n\n`;
        content += `You may safely close this window.`;
        components = [];
      } else {
        const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
        const row = new ActionRowBuilder()
          .addComponents(
            new ButtonBuilder()
              .setCustomId(`upload_notify_yes_${job.id}`)
              .setLabel('📩 Deliver to DM')
              .setStyle(ButtonStyle.Primary),
            new ButtonBuilder()
              .setCustomId(`upload_notify_no_${job.id}`)
              .setLabel('📄 Deliver Here')
              .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
              .setCustomId(`upload_cancel_${job.id}`)
              .setLabel('❌ Cancel Upload')
              .setStyle(ButtonStyle.Danger)
          );
        components = [row];
      }

      return this.#patchMessage(job, content, components);
    }

    // ── Processing ──
    if (job.status === 'processing') {
      const total = job.attachments.length;
      const done = job.results.length;
      const isComplete = done === total;

      let stageIcon = '⚙️';
      let stageLabel = 'Processing';
      if (job.currentStep === 'download') { stageIcon = '🔽'; stageLabel = 'Downloading'; }
      else if (job.currentStep === 'compress') { stageIcon = '🗜'; stageLabel = 'Compressing'; }
      else if (job.currentStep === 'save') { stageIcon = '💾'; stageLabel = 'Saving'; }

      const currentImage = done < total ? job.attachments[done]?.name || '...' : '✅ Done';

      const elapsed = Math.round((Date.now() - job.queuedAt) / 1000);
      let remaining = 0;
      if (job.imageTimings.length > 0) {
        const avg = job.imageTimings.reduce((a, b) => a + b, 0) / job.imageTimings.length;
        remaining = Math.round(avg * (total - done) / 1000);
      } else {
        remaining = (total - done) * 8;
      }

      const progressBarStr = isComplete
        ? progressBar(done, total, true)
        : progressBar(done, total, false);

      content = `📤 **Uploading Heroes**\n\n`;
      content += `━━━━━━━━━━━━━━━━━━\n`;
      content += `**${stageIcon} ${stageLabel}**\n`;
      content += `**Progress** : ${done} / ${total}\n`;
      content += `${progressBarStr}\n`;
      content += `**Current**  : ${currentImage}\n`;
      content += `**Elapsed**  : ${elapsed}s\n`;
      content += `**Remaining** : ~${remaining}s\n`;
      content += `━━━━━━━━━━━━━━━━━━\n\n`;

      const deliveryLabel = job.notifyByDM ? 'Direct Message' : 'This Message';
      const icon = job.notifyByDM ? '📩' : '📄';
      content += `${icon} **Delivery** : ${deliveryLabel}`;

      components = [];
      return this.#patchMessage(job, content, components);
    }
  }

  async #patchMessage(job, content, components) {
    try {
      const { interactionToken, applicationId } = job;
      const url = `https://discord.com/api/v10/webhooks/${applicationId}/${interactionToken}/messages/@original`;
      await fetch(url, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content, components }),
      });
    } catch (err) {
      console.warn(`[UploadQueue] Render error for job ${job.id}:`, err.message);
    }
  }

  #refreshAllWaitingMessages() {
    const waitingJobs = this.#jobs.filter(j => j.status === 'waiting');
    for (const job of waitingJobs) {
      this.#renderJob(job);
    }
  }

  // ─── Process Next ────────────────────────────────────────

  async #processNext() {
    if (this.#isProcessing) return;
    const nextJob = this.#jobs.find(j => j.status === 'waiting');
    if (!nextJob) {
      this.#stopPeriodicUpdates();
      return;
    }

    this.#isProcessing = true;
    this.#currentJob = nextJob;
    nextJob.status = 'processing';
    nextJob.processedAt = Date.now();

    this.#refreshAllWaitingMessages();
    this.#renderJob(nextJob);

    try {
      await this.#processJob(nextJob);
      nextJob.status = 'completed';
      nextJob.completedAt = Date.now();
      const elapsed = nextJob.completedAt - nextJob.queuedAt;
      this.#etaHistory.push(elapsed);
      if (this.#etaHistory.length > MAX_ETA_HISTORY) this.#etaHistory.shift();

      // Edit ephemeral first
      await this.#sendResult(nextJob, false);
      // Then send DM if requested
      if (nextJob.notifyByDM) {
        await this.#sendDM(nextJob);
      }
    } catch (err) {
      console.error('[UploadQueue] Job failed:', err);
      nextJob.status = 'failed';
      await this.#sendResult(nextJob, true, err.message);
    } finally {
      this.#isProcessing = false;
      this.#currentJob = null;
      this.#jobs = this.#jobs.filter(j => j.status === 'waiting' || j.status === 'processing');
      this.#refreshAllWaitingMessages();
      if (this.#jobs.some(j => j.status === 'waiting')) {
        this.#processNext();
      } else {
        this.#stopPeriodicUpdates();
      }
    }
  }

  // ─── Process Job (per image) ────────────────────────────

  async #processJob(job) {
    const { userDbId, attachments } = job;
    const db = require('../db').db;

    for (let i = 0; i < attachments.length; i++) {
      const att = attachments[i];
      const result = { name: att.name };
      const imageStart = Date.now();

      job.currentStep = 'download';
      this.#renderJob(job);

      const ext = path.extname(att.name).toLowerCase();
      if (!ALLOWED_EXTENSIONS.includes(ext)) {
        result.status = 'fail';
        result.reason = 'Unsupported format';
        job.results.push(result);
        job.imageTimings.push(Date.now() - imageStart);
        continue;
      }

      let originalBuffer;
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 10000);
        const response = await fetch(att.url, { signal: controller.signal });
        clearTimeout(timeout);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const arrayBuffer = await response.arrayBuffer();
        originalBuffer = Buffer.from(arrayBuffer);
        const mime = getMimeFromBuffer(originalBuffer);
        if (mime && !ALLOWED_MIME_TYPES.includes(mime)) {
          result.status = 'fail';
          result.reason = 'Unsupported format (mismatch)';
          job.results.push(result);
          job.imageTimings.push(Date.now() - imageStart);
          continue;
        }
      } catch (err) {
        console.error(`[UploadQueue] Download error: ${att.name}`, err.message);
        result.status = 'fail';
        result.reason = 'Download failed';
        job.results.push(result);
        job.imageTimings.push(Date.now() - imageStart);
        continue;
      }

      job.currentStep = 'compress';
      this.#renderJob(job);

      let compressionResult;
      try {
        compressionResult = await compress(originalBuffer, {
          maxWidth: 1024,
          maxHeight: 1024,
          quality: 85,
          format: 'webp',
          preserveOriginalFormat: false,
          effort: 3,
        });
      } catch (err) {
        console.error(`[UploadQueue] Compression error: ${att.name}`, err.message);
        result.status = 'fail';
        result.reason = 'Compression failed';
        job.results.push(result);
        job.imageTimings.push(Date.now() - imageStart);
        continue;
      }

      const finalBuffer = compressionResult.buffer;
      const hash = computeHash(finalBuffer);

      let isDuplicate = false;
      try {
        const stmt = db.prepare('SELECT id FROM player_hero_images WHERE uploaded_by = ? AND file_hash = ?');
        const row = stmt.get(userDbId, hash);
        if (row) isDuplicate = true;
      } catch (err) {
        console.error('[UploadQueue] Duplicate check error:', err.message);
      }
      if (isDuplicate) {
        result.status = 'duplicate';
        result.reason = 'Duplicate';
        job.results.push(result);
        job.imageTimings.push(Date.now() - imageStart);
        continue;
      }

      job.currentStep = 'save';
      this.#renderJob(job);

      try {
        const extOut = compressionResult.format === 'png' ? '.png' : '.webp';
        const filename = `hero_${Date.now()}_${Math.round(Math.random() * 1e9)}${extOut}`;
        const filePath = path.join(heroUploadDir, filename);
        fs.writeFileSync(filePath, finalBuffer);
        const imagePath = `/uploads/warboard/heroes/${filename}`;

        const stmt = db.prepare(`
          INSERT INTO player_hero_images
            (player_type, user_id, external_player_id, image_path, display_order, uploaded_by, upload_source, file_hash)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `);
        stmt.run(
          'discord',
          userDbId,
          null,
          imagePath,
          job.results.length,
          userDbId,
          'discord',
          hash
        );

        result.status = 'success';
        result.compressed = true;
        result.originalSize = compressionResult.originalSize;
        result.compressedSize = compressionResult.compressedSize;
        result.format = compressionResult.format;
        console.log(`[UploadQueue] Saved: ${filename}`);
      } catch (err) {
        console.error(`[UploadQueue] Save error: ${att.name}`, err.message);
        result.status = 'fail';
        result.reason = 'Save failed';
      }
      job.results.push(result);
      job.imageTimings.push(Date.now() - imageStart);

      this.#renderJob(job);
    }

    // Emit socket events and log
    const successCount = job.results.filter(r => r.status === 'success').length;
    if (successCount > 0) {
      try {
        const server = require('../server');
        const io = server.io;
        if (io) {
          const garrison = db.prepare('SELECT building_id FROM warboard_garrison WHERE user_id = ?').get(userDbId);
          if (garrison) {
            io.emit('warboard:building_updated', { buildingId: garrison.building_id });
            io.emit('warboard:hero_uploaded', { userId: userDbId });
          }
        }
      } catch (_) {}
      try {
        const logStmt = db.prepare(`
          INSERT INTO warboard_logs (action, actor_id, actor_name, details, extra_data, created_at)
          VALUES (?, ?, ?, ?, ?, datetime('now'))
        `);
        logStmt.run(
          'hero_upload_discord',
          userDbId,
          job.userTag,
          `Uploaded ${successCount} hero image(s) via Discord (queued)`,
          JSON.stringify({ count: attachments.length, success: successCount, source: 'discord_queued' })
        );
      } catch (_) {}
    }
  }

  // ─── Send Result ─────────────────────────────────────────

  async #sendResult(job, isError = false, errorMsg = null) {
    const results = job.results;
    const successCount = results.filter(r => r.status === 'success').length;
    const failCount = results.filter(r => r.status === 'fail').length;
    const duplicateCount = results.filter(r => r.status === 'duplicate').length;
    const total = results.length;
    const compressedCount = results.filter(r => r.compressed).length;

    let summary = `━━━━━━━━━━━━━━━━━━━━\n**✅ Hero Upload Complete**\n\n`;
    summary += `✅ Uploaded: ${successCount}\n`;
    if (compressedCount > 0) summary += `🗜 Compressed: ${compressedCount}\n`;
    if (duplicateCount > 0) summary += `⚠ Duplicates: ${duplicateCount}\n`;
    if (failCount > 0) summary += `❌ Failed: ${failCount}\n`;
    summary += `━━━━━━━━━━━━━━━━━━━━\n\n**Details**\n`;
    for (const r of results) {
      let line = '';
      if (r.status === 'success') {
        line = `✅ ${r.name}`;
        if (r.compressed) {
          const orig = formatSize(r.originalSize);
          const comp = formatSize(r.compressedSize);
          line += ` (${orig} → ${comp})`;
        } else {
          line += ' (Uploaded)';
        }
      } else if (r.status === 'duplicate') {
        line = `⚠️ ${r.name} (Duplicate)`;
      } else {
        line = `❌ ${r.name} (${r.reason || 'Failed'})`;
      }
      summary += line + '\n';
    }
    const totalTime = ((Date.now() - job.queuedAt) / 1000).toFixed(2);
    const waitingTime = job.processedAt ? ((job.processedAt - job.queuedAt) / 1000).toFixed(1) : '0';
    const processingTime = job.processedAt ? ((Date.now() - job.processedAt) / 1000).toFixed(1) : totalTime;
    summary += `\n━━━━━━━━━━━━━━━━━━━━\n`;
    summary += `⏱️ Waiting Time: ${waitingTime} sec\n`;
    summary += `⏱️ Processing Time: ${processingTime} sec\n`;
    summary += `⏱️ Total Time: ${totalTime} sec\n`;
    if (errorMsg) summary += `\n❌ Error: ${errorMsg}\n`;

    summary += `━━━━━━━━━━━━━━━━━━━━\n`;
    if (job.notifyByDM && !isError) {
      summary += `📩 **Delivery** : A copy of this report was sent to your Direct Messages.`;
    } else {
      summary += `📄 **Delivery** : This report has been delivered here.`;
    }
    summary += `\n━━━━━━━━━━━━━━━━━━━━`;

    // Edit ephemeral
    try {
      const { interactionToken, applicationId } = job;
      const url = `https://discord.com/api/v10/webhooks/${applicationId}/${interactionToken}/messages/@original`;
      await fetch(url, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: summary, components: [] }),
      });
    } catch (err) {
      console.error('[UploadQueue] Final edit error:', err.message);
    }
  }

  // ─── Send DM ─────────────────────────────────────────────

  async #sendDM(job) {
    if (!this.#botClient) return;
    const summary = this.#buildDMContent(job);
    try {
      const user = await this.#botClient.users.fetch(job.userId);
      if (user) {
        await user.send(summary);
        console.log(`[UploadQueue] DM sent to ${job.userTag}`);
      }
    } catch (err) {
      console.warn('[UploadQueue] DM failed:', err.message);
    }
  }

  #buildDMContent(job) {
    const results = job.results;
    const successCount = results.filter(r => r.status === 'success').length;
    const failCount = results.filter(r => r.status === 'fail').length;
    const duplicateCount = results.filter(r => r.status === 'duplicate').length;
    const compressedCount = results.filter(r => r.compressed).length;

    let summary = `━━━━━━━━━━━━━━━━━━━━\n**✅ Hero Upload Complete**\n\n`;
    summary += `✅ Uploaded: ${successCount}\n`;
    if (compressedCount > 0) summary += `🗜 Compressed: ${compressedCount}\n`;
    if (duplicateCount > 0) summary += `⚠ Duplicates: ${duplicateCount}\n`;
    if (failCount > 0) summary += `❌ Failed: ${failCount}\n`;
    summary += `━━━━━━━━━━━━━━━━━━━━\n\n**Details**\n`;
    for (const r of results) {
      let line = '';
      if (r.status === 'success') {
        line = `✅ ${r.name}`;
        if (r.compressed) {
          const orig = formatSize(r.originalSize);
          const comp = formatSize(r.compressedSize);
          line += ` (${orig} → ${comp})`;
        } else {
          line += ' (Uploaded)';
        }
      } else if (r.status === 'duplicate') {
        line = `⚠️ ${r.name} (Duplicate)`;
      } else {
        line = `❌ ${r.name} (${r.reason || 'Failed'})`;
      }
      summary += line + '\n';
    }
    const totalTime = ((Date.now() - job.queuedAt) / 1000).toFixed(2);
    const waitingTime = job.processedAt ? ((job.processedAt - job.queuedAt) / 1000).toFixed(1) : '0';
    const processingTime = job.processedAt ? ((Date.now() - job.processedAt) / 1000).toFixed(1) : totalTime;
    summary += `\n━━━━━━━━━━━━━━━━━━━━\n`;
    summary += `⏱️ Waiting Time: ${waitingTime} sec\n`;
    summary += `⏱️ Processing Time: ${processingTime} sec\n`;
    summary += `⏱️ Total Time: ${totalTime} sec\n`;
    summary += `━━━━━━━━━━━━━━━━━━━━\n`;
    return summary;
  }
}

// ─── Singleton Export ─────────────────────────────────────
const queue = new UploadQueue();
module.exports = queue;