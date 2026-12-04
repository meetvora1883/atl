const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const queue = require('../utils/uploadQueue');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('uploadhero')
    .setDescription('Upload 1–5 hero images to your account')
    .addAttachmentOption(opt => opt.setName('image1').setDescription('First image').setRequired(true))
    .addAttachmentOption(opt => opt.setName('image2').setDescription('Second image').setRequired(false))
    .addAttachmentOption(opt => opt.setName('image3').setDescription('Third image').setRequired(false))
    .addAttachmentOption(opt => opt.setName('image4').setDescription('Fourth image').setRequired(false))
    .addAttachmentOption(opt => opt.setName('image5').setDescription('Fifth image').setRequired(false)),

  async execute(interaction) {
    console.log(`[uploadhero] Command executed by ${interaction.user.tag} (${interaction.user.id})`);
    const startTime = Date.now();

    try {
      await interaction.deferReply({ flags: 64 }); // ephemeral
      console.log('[uploadhero] Deferred reply');

      // Load DB
      let db;
      try {
        const dbModule = require('../db');
        db = dbModule.db;
      } catch (dbError) {
        console.error('[uploadhero] DB load error:', dbError.message);
        return interaction.editReply({ content: '❌ Database error.', flags: 64 });
      }

      // Find user
      let user;
      try {
        user = db.prepare('SELECT id FROM users WHERE discord_id = ?').get(interaction.user.id);
      } catch (sqlError) {
        console.error('[uploadhero] SQL error:', sqlError.message);
        return interaction.editReply({ content: '❌ Database query failed.', flags: 64 });
      }
      if (!user) {
        return interaction.editReply({ content: '❌ You are not linked to a website account.', flags: 64 });
      }
      console.log(`[uploadhero] Found user ID: ${user.id}`);

      // Collect attachments
      const attachments = [];
      for (let i = 1; i <= 5; i++) {
        const opt = interaction.options.getAttachment(`image${i}`);
        if (opt) attachments.push(opt);
      }
      if (attachments.length === 0) {
        return interaction.editReply({ content: 'Please attach at least one image.', flags: 64 });
      }
      console.log(`[uploadhero] Processing ${attachments.length} attachment(s)`);

      // Enqueue the job
      let jobInfo;
      try {
        jobInfo = queue.enqueue({
          userId: interaction.user.id,
          userDbId: user.id,
          attachments,
          interaction,
          notifyByDM: false, // default
        });
      } catch (queueError) {
        console.error('[uploadhero] Queue error:', queueError.message);
        return interaction.editReply({
          content: '❌ Server is currently busy. Please try again in a few minutes.',
          flags: 64
        });
      }

      // Build initial status message
      const position = jobInfo.position;
      const eta = jobInfo.eta;
      let content = `📤 **Upload Request Received**\n\n`;
      content += `━━━━━━━━━━━━━━━━━━━━━━\n`;
      content += `**Images:** ${attachments.length}\n`;
      content += `**Queue Position:** #${position}\n`;
      content += `**Estimated Wait:** ~${eta} seconds\n`;
      content += `━━━━━━━━━━━━━━━━━━━━━━\n\n`;
      content += `You may safely close this window.\n\n`;
      content += `How would you like to receive the final result?`;

      // Buttons
      const row = new ActionRowBuilder()
        .addComponents(
          new ButtonBuilder()
            .setCustomId(`upload_notify_yes_${jobInfo.jobId}`)
            .setLabel('📩 Notify by DM')
            .setStyle(ButtonStyle.Primary),
          new ButtonBuilder()
            .setCustomId(`upload_notify_no_${jobInfo.jobId}`)
            .setLabel('🔕 No Notification')
            .setStyle(ButtonStyle.Secondary),
          new ButtonBuilder()
            .setCustomId(`upload_cancel_${jobInfo.jobId}`)
            .setLabel('❌ Cancel Upload')
            .setStyle(ButtonStyle.Danger)
        );

      await interaction.editReply({ content, components: [row], flags: 64 });
      console.log(`[uploadhero] Job ${jobInfo.jobId} queued at position ${position}`);

    } catch (error) {
      console.error('[uploadhero] Unhandled error:', error);
      if (interaction.deferred) {
        await interaction.editReply({ content: '❌ An unexpected error occurred.', flags: 64 });
      } else {
        await interaction.reply({ content: '❌ An unexpected error occurred.', flags: 64 });
      }
    }
  }
};