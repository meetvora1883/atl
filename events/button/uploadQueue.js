const queue = require('../../utils/uploadQueue');

module.exports = {
  customIdPrefix: 'upload_',

  async execute(interaction) {
    await interaction.deferUpdate();

    const customId = interaction.customId;

    // ── Handle Notify buttons ────────────────────────────
    if (customId.startsWith('upload_notify_')) {
      const parts = customId.split('_');
      // upload_notify_yes_<jobId> or upload_notify_no_<jobId>
      if (parts.length !== 4) {
        return interaction.editReply({ content: 'Invalid button format.', components: [] });
      }
      const subAction = parts[2]; // 'yes' or 'no'
      const jobId = parseInt(parts[3], 10);
      if (isNaN(jobId)) {
        return interaction.editReply({ content: 'Invalid job ID.', components: [] });
      }
      const job = queue.getJob(jobId);
      if (!job) {
        return interaction.editReply({ content: '❌ This upload job no longer exists.', components: [] });
      }
      const notify = subAction === 'yes';
      const updated = queue.updateNotify(jobId, notify);
      if (!updated) {
        await interaction.editReply({
          content: `⚠️ Could not update notification preference.`,
          components: [],
        });
      }
      return;
    }

    // ── Handle Cancel button ──────────────────────────────
    if (customId.startsWith('upload_cancel_')) {
      const parts = customId.split('_');
      // upload_cancel_<jobId>
      if (parts.length !== 3) {
        return interaction.editReply({ content: 'Invalid button format.', components: [] });
      }
      const jobId = parseInt(parts[2], 10);
      if (isNaN(jobId)) {
        return interaction.editReply({ content: 'Invalid job ID.', components: [] });
      }
      const job = queue.getJob(jobId);
      if (!job) {
        return interaction.editReply({ content: '❌ This upload job no longer exists.', components: [] });
      }
      if (job.status === 'waiting') {
        const cancelled = queue.cancelJob(jobId);
        if (cancelled) {
          // queue will render cancellation
        } else {
          await interaction.editReply({
            content: `❌ Could not cancel job (it may have already been processed).`,
            components: [],
          });
        }
      } else if (job.status === 'processing') {
        await interaction.editReply({
          content: `⛔ Upload already started. Compression has begun and cannot be cancelled.`,
          components: [],
        });
      } else {
        await interaction.editReply({
          content: `This job is already completed or failed.`,
          components: [],
        });
      }
      return;
    }

    // Unknown button
    await interaction.editReply({ content: 'Unknown button.', components: [] });
  }
};