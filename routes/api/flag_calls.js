const express = require('express');
const router = express.Router();
const service = require('../../services/flagCallService');
const { validate, messageCreateSchema, messageUpdateSchema, buttonCreateSchema, buttonUpdateSchema } = require('../../middleware/flagValidation');
const { errorCodes } = require('../../utils/errorCodes');
const { requirePermission } = require('../../middleware/roles');
const { auditLog } = require('../../db');

// ---- Permission wrapper ----
function withPermission(perm) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ ok: false, code: 'UNAUTHORIZED', message: 'Not authenticated' });
    }
    if (!req.user.permissions || !req.user.permissions.includes(perm)) {
      return res.status(403).json({ ok: false, code: 'FORBIDDEN', message: `Missing permission: ${perm}` });
    }
    next();
  };
}

// ============================================================
// MESSAGES
// ============================================================

router.get('/messages', withPermission('view_flag_calls'), async (req, res) => {
  try {
    const includeDeleted = req.query.includeDeleted === 'true';
    const messages = service.getMessages(includeDeleted);
    const result = messages.map(msg => {
      const runtime = service.getRuntime(msg.id);
      const { counts, total } = service.getVoteCounts(msg.id);
      return {
        ...msg,
        runtime: runtime || {},
        voteCounts: counts,
        totalVotes: total,
        buttons: service.getButtons(msg.id),
      };
    });
    res.json({ ok: true, messages: result });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', message: err.message });
  }
});

router.post('/messages', withPermission('manage_flag_calls'), validate(messageCreateSchema), async (req, res) => {
  try {
    const data = req.validatedBody;
    const message = service.createMessage(data);
    auditLog(req.user.id, 'flag_message_created', 'flag_call', message.id, { by: req.user.username });
    res.json({ ok: true, message });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', message: err.message });
  }
});

router.put('/messages/:id', withPermission('manage_flag_calls'), validate(messageUpdateSchema), async (req, res) => {
  try {
    const { id } = req.params;
    const data = req.validatedBody;
    const updated = service.updateMessage(id, data);
    if (!updated) {
      return res.status(404).json({ ok: false, code: errorCodes.MESSAGE_NOT_FOUND, message: 'Message not found' });
    }
    auditLog(req.user.id, 'flag_message_updated', 'flag_call', id, { by: req.user.username, changes: data });
    res.json({ ok: true, message: updated });
  } catch (err) {
    if (err.message === 'Optimistic lock failed') {
      return res.status(409).json({ ok: false, code: errorCodes.OPTIMISTIC_LOCK_FAILED, message: 'Message was modified by another user' });
    }
    console.error(err);
    res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', message: err.message });
  }
});

router.delete('/messages/:id', withPermission('manage_flag_calls'), async (req, res) => {
  try {
    const { id } = req.params;
    const hard = req.query.hard === 'true';
    service.deleteMessage(id, hard);
    auditLog(req.user.id, hard ? 'flag_message_hard_deleted' : 'flag_message_deleted', 'flag_call', id, { by: req.user.username });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', message: err.message });
  }
});

router.post('/messages/:id/restore', withPermission('manage_flag_calls'), async (req, res) => {
  try {
    const { id } = req.params;
    const restored = service.restoreMessage(id);
    if (!restored) {
      return res.status(404).json({ ok: false, code: errorCodes.MESSAGE_NOT_FOUND, message: 'Message not found' });
    }
    auditLog(req.user.id, 'flag_message_restored', 'flag_call', id, { by: req.user.username });
    res.json({ ok: true, message: restored });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', message: err.message });
  }
});

router.post('/messages/reorder', withPermission('manage_flag_calls'), async (req, res) => {
  try {
    const { messageIds } = req.body;
    if (!Array.isArray(messageIds)) {
      return res.status(400).json({ ok: false, code: 'INVALID_DATA', message: 'messageIds array required' });
    }
    service.reorderMessages(messageIds);
    auditLog(req.user.id, 'flag_messages_reordered', 'flag_call', null, { by: req.user.username });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', message: err.message });
  }
});

// ============================================================
// BUTTONS
// ============================================================

router.get('/messages/:messageId/buttons', withPermission('view_flag_calls'), async (req, res) => {
  try {
    const includeArchived = req.query.includeArchived === 'true';
    const buttons = service.getButtons(req.params.messageId, includeArchived);
    res.json({ ok: true, buttons });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', message: err.message });
  }
});

router.post('/messages/:messageId/buttons', withPermission('manage_flag_calls'), validate(buttonCreateSchema), async (req, res) => {
  try {
    const { messageId } = req.params;
    const data = req.validatedBody;
    const buttons = service.createButton(messageId, data);
    auditLog(req.user.id, 'flag_button_created', 'flag_call', messageId, { by: req.user.username, button: data });
    res.json({ ok: true, buttons });
  } catch (err) {
    if (err.message.includes('max 25')) {
      return res.status(400).json({ ok: false, code: errorCodes.BUTTON_LIMIT_EXCEEDED, message: err.message });
    }
    if (err.message.includes('Duplicate')) {
      return res.status(400).json({ ok: false, code: errorCodes.DUPLICATE_BUTTON_LABEL, message: err.message });
    }
    console.error(err);
    res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', message: err.message });
  }
});

router.put('/buttons/:id', withPermission('manage_flag_calls'), validate(buttonUpdateSchema), async (req, res) => {
  try {
    const { id } = req.params;
    const data = req.validatedBody;
    const updated = service.updateButton(id, data);
    if (!updated) {
      return res.status(404).json({ ok: false, code: errorCodes.BUTTON_NOT_FOUND, message: 'Button not found' });
    }
    auditLog(req.user.id, 'flag_button_updated', 'flag_call', id, { by: req.user.username, updates: data });
    res.json({ ok: true, button: updated });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', message: err.message });
  }
});

router.delete('/buttons/:id', withPermission('manage_flag_calls'), async (req, res) => {
  try {
    const { id } = req.params;
    const force = req.query.force === 'true';
    if (force) {
      service.deleteButton(id);
      auditLog(req.user.id, 'flag_button_hard_deleted', 'flag_call', id, { by: req.user.username });
    } else {
      service.archiveButton(id);
      auditLog(req.user.id, 'flag_button_archived', 'flag_call', id, { by: req.user.username });
    }
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', message: err.message });
  }
});

router.post('/buttons/reorder', withPermission('manage_flag_calls'), async (req, res) => {
  try {
    const { messageId, buttonIds } = req.body;
    if (!messageId || !Array.isArray(buttonIds)) {
      return res.status(400).json({ ok: false, code: 'INVALID_DATA', message: 'messageId and buttonIds array required' });
    }
    service.reorderButtons(messageId, buttonIds);
    auditLog(req.user.id, 'flag_buttons_reordered', 'flag_call', messageId, { by: req.user.username });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', message: err.message });
  }
});

// ============================================================
// VOTES
// ============================================================

router.get('/messages/:id/votes', withPermission('view_flag_calls'), async (req, res) => {
  try {
    const includeDeleted = req.query.includeDeleted === 'true';
    const votes = service.getVotes(req.params.id, includeDeleted);
    res.json({ ok: true, votes });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', message: err.message });
  }
});

router.delete('/votes/:voteId', withPermission('manage_flag_calls'), async (req, res) => {
  try {
    const { voteId } = req.params;
    service.deleteVote(voteId);
    auditLog(req.user.id, 'flag_vote_deleted', 'flag_call', voteId, { by: req.user.username });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', message: err.message });
  }
});

router.delete('/messages/:id/votes', withPermission('manage_flag_calls'), async (req, res) => {
  try {
    const { id } = req.params;
    const hard = req.query.hard === 'true';
    service.clearVotes(id, hard);
    auditLog(req.user.id, 'flag_votes_cleared', 'flag_call', id, { by: req.user.username });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', message: err.message });
  }
});

// ============================================================
// SEND / UPDATE DISCORD
// ============================================================

router.post('/messages/:id/send', withPermission('manage_flag_calls'), async (req, res) => {
  try {
    const { id } = req.params;
    const { mode } = req.body;
    const client = req.app.get('discordClient');
    if (!client) {
      return res.status(503).json({ ok: false, code: errorCodes.DISCORD_CLIENT_UNAVAILABLE, message: 'Discord client not available' });
    }
    const msg = service.getMessage(id);
    if (!msg) {
      return res.status(404).json({ ok: false, code: errorCodes.MESSAGE_NOT_FOUND, message: 'Message not found' });
    }
    const channelId = msg.channelId || service.getSettings().default_channel_id;
    if (!channelId) {
      return res.status(400).json({ ok: false, code: 'MISSING_CHANNEL', message: 'No channel configured' });
    }
    const permCheck = await service.checkChannelPermissions(client, channelId);
    if (!permCheck.ok) {
      return res.status(403).json({
        ok: false,
        code: errorCodes.CHANNEL_PERMISSION_DENIED,
        message: 'Bot cannot send in this channel',
        missingPermissions: permCheck.missing || [],
      });
    }
    const result = await sendOrUpdateMessage(client, msg, req.user.username, mode || 'update');
    auditLog(req.user.id, 'flag_message_sent', 'flag_call', id, { by: req.user.username, mode, resultId: result?.id });
    res.json({ ok: true, messageId: result?.id });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', message: err.message });
  }
});

// ============================================================
// LOCK / UNLOCK
// ============================================================

router.post('/messages/:id/lock', withPermission('manage_flag_calls'), async (req, res) => {
  try {
    const { id } = req.params;
    const updated = service.updateMessage(id, { locked: true });
    if (!updated) {
      return res.status(404).json({ ok: false, code: errorCodes.MESSAGE_NOT_FOUND, message: 'Message not found' });
    }
    auditLog(req.user.id, 'flag_message_locked', 'flag_call', id, { by: req.user.username });
    res.json({ ok: true, locked: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', message: err.message });
  }
});

router.post('/messages/:id/unlock', withPermission('manage_flag_calls'), async (req, res) => {
  try {
    const { id } = req.params;
    const updated = service.updateMessage(id, { locked: false });
    if (!updated) {
      return res.status(404).json({ ok: false, code: errorCodes.MESSAGE_NOT_FOUND, message: 'Message not found' });
    }
    auditLog(req.user.id, 'flag_message_unlocked', 'flag_call', id, { by: req.user.username });
    res.json({ ok: true, locked: false });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', message: err.message });
  }
});

// ============================================================
// SETTINGS
// ============================================================

router.get('/settings', withPermission('manage_flag_calls'), async (req, res) => {
  try {
    const settings = service.getSettings();
    res.json({ ok: true, settings });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', message: err.message });
  }
});

router.put('/settings', withPermission('manage_flag_calls'), async (req, res) => {
  try {
    const { defaultChannelId, defaultChannelName } = req.body;
    service.updateSettings({ default_channel_id: defaultChannelId, default_channel_name: defaultChannelName });
    auditLog(req.user.id, 'flag_settings_updated', 'flag_call', null, { by: req.user.username });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', message: err.message });
  }
});

// ============================================================
// CHANNEL LIST WITH PERMISSIONS
// ============================================================

router.get('/channels', withPermission('manage_flag_calls'), async (req, res) => {
  try {
    const guildId = process.env.DISCORD_GUILD_ID;
    if (!guildId) {
      return res.status(400).json({ ok: false, code: 'MISSING_GUILD', message: 'DISCORD_GUILD_ID not set' });
    }
    const client = req.app.get('discordClient');
    if (!client) {
      return res.status(503).json({ ok: false, code: errorCodes.DISCORD_CLIENT_UNAVAILABLE, message: 'Discord client not available' });
    }
    const channels = await service.getChannelsWithPermissions(client, guildId);
    res.json({ ok: true, channels });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', message: err.message });
  }
});

// ============================================================
// STATUS (for health / sync check)
// ============================================================

router.get('/messages/:id/status', withPermission('view_flag_calls'), async (req, res) => {
  try {
    const { id } = req.params;
    const msg = service.getMessage(id);
    if (!msg) {
      return res.status(404).json({ ok: false, code: errorCodes.MESSAGE_NOT_FOUND, message: 'Message not found' });
    }
    const runtime = service.getRuntime(id);
    const client = req.app.get('discordClient');
    let messageExists = false;
    if (client && runtime?.discord_message_id && msg.channelId) {
      try {
        const channel = await client.channels.fetch(msg.channelId);
        await channel.messages.fetch(runtime.discord_message_id);
        messageExists = true;
      } catch {
        messageExists = false;
      }
    }
    res.json({
      ok: true,
      messageExists,
      runtime,
      channelId: msg.channelId,
      guildId: msg.guildId,
      buttons: service.getButtons(id).length,
      totalVotes: service.getVoteCounts(id).total,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', message: err.message });
  }
});

// ============================================================
// DISCORD EMBED WITH VOTER LIST
// ============================================================

const updateQueues = new Map();

/**
 * Build a Discord embed that shows the full voter list for each button.
 */
function buildFlagEmbed(message, votes, total, locked) {
  const color = message.embedColor ? parseInt(message.embedColor.replace('#', ''), 16) : (locked ? 0xe74c3c : 0x2ecc71);
  const buttons = service.getButtons(message.id, true, false); // include archived but not deleted

  // Group votes by button_id
  const votesByButton = {};
  for (const v of votes) {
    if (!votesByButton[v.button_id]) votesByButton[v.button_id] = [];
    votesByButton[v.button_id].push(v);
  }

  const fields = [];
  const MAX_FIELDS = 25;
  const MAX_VALUE_LENGTH = 1024;

  function addField(name, value, inline = false) {
    if (fields.length >= MAX_FIELDS) return false;
    // Truncate value if too long
    let truncated = value;
    if (truncated.length > MAX_VALUE_LENGTH) {
      truncated = truncated.slice(0, MAX_VALUE_LENGTH - 30) + '… *(truncated)*';
    }
    fields.push({
      name: name.slice(0, 256),
      value: truncated,
      inline
    });
    return true;
  }

  // Add a field for each active button (and optionally archived, but we'll skip archived for clarity)
  const activeButtons = buttons.filter(b => !b.archived);
  for (const btn of activeButtons) {
    const voterList = votesByButton[btn.id] || [];
    const count = voterList.length;
    const emoji = btn.emoji || '';
    const label = btn.label || 'Button';
    const fieldName = `${emoji} ${label} (${count})`;

    let voterMentions = voterList.map(v => `<@${v.discord_id}>`).join('\n');
    if (!voterMentions) voterMentions = 'No votes yet';

    // If the list is too long, truncate and add a note
    if (voterMentions.length > MAX_VALUE_LENGTH) {
      const lines = voterMentions.split('\n');
      let truncated = '';
      for (const line of lines) {
        if (truncated.length + line.length + 1 > MAX_VALUE_LENGTH - 30) break;
        truncated += (truncated ? '\n' : '') + line;
      }
      const remaining = lines.length - truncated.split('\n').length;
      voterMentions = truncated + (remaining > 0 ? `\n… and ${remaining} more` : '');
    }

    if (!addField(fieldName, voterMentions, false)) break;
  }

  // Add a total votes field if we have room
  if (fields.length < MAX_FIELDS) {
    addField('Total Votes', `${total}`, false);
  }

  // If there are archived buttons, we can optionally show them as a collapsed field
  const archivedButtons = buttons.filter(b => b.archived);
  if (archivedButtons.length > 0 && fields.length < MAX_FIELDS) {
    const archivedSummary = archivedButtons.map(b => {
      const count = votesByButton[b.id]?.length || 0;
      return `${b.emoji || ''} ${b.label} (${count})`;
    }).join('\n');
    if (archivedSummary.length > 0) {
      addField('Archived Buttons', archivedSummary, false);
    }
  }

  return {
    title: message.title || 'Flag Call',
    description: message.description || (locked ? '🔴 **Voting is locked**' : '🟢 **Voting is open**'),
    color: color,
    fields: fields,
    footer: { text: message.footer || 'Click a button below to vote' },
    timestamp: new Date().toISOString()
  };
}

function buildFlagComponents(message, locked) {
  const buttons = service.getButtons(message.id, false, false);
  const components = [];
  const MAX_BUTTONS_PER_ROW = 5;
  for (let i = 0; i < buttons.length; i += MAX_BUTTONS_PER_ROW) {
    const row = buttons.slice(i, i + MAX_BUTTONS_PER_ROW).map(btn => ({
      type: 2,
      style: btn.style || 1,
      label: btn.label.slice(0, 80),
      custom_id: btn.custom_id,
      emoji: btn.emoji ? { name: btn.emoji } : undefined,
      disabled: !!locked,
    }));
    components.push({ type: 1, components: row });
  }
  return components;
}

async function sendOrUpdateMessage(client, message, actor, mode) {
  const messageId = message.id;
  if (updateQueues.has(messageId)) {
    const entry = updateQueues.get(messageId);
    entry.pending = true;
    if (mode === 'create') {
      if (!entry.data || entry.data.mode !== 'create') entry.data = { client, message, actor, mode: 'create' };
    } else {
      entry.data = { client, message, actor, mode: entry.data?.mode || mode };
    }
    return null;
  }
  const entry = { running: false, pending: false, data: { client, message, actor, mode } };
  updateQueues.set(messageId, entry);
  do {
    if (!entry.data || entry.running) break;
    entry.running = true;
    entry.pending = false;
    const { client: cl, message: msg, actor: act, mode: m } = entry.data;
    try {
      await performUpdate(cl, msg, act, m);
    } catch (err) {
      console.error(`[Flag Calls] Update error for ${messageId}:`, err);
      service.setRuntimeError(messageId, err.message || 'Unknown error');
    } finally {
      entry.running = false;
    }
    const current = updateQueues.get(messageId);
    if (current !== entry) break;
    if (!entry.pending) {
      updateQueues.delete(messageId);
      break;
    }
  } while (entry.pending);
}

async function performUpdate(client, message, actor, mode) {
  const full = service.getMessageWithRuntime(message.id, true);
  if (!full) throw new Error('Message no longer exists.');
  const config = full;
  const runtime = full.runtime || { discord_message_id: null };

  let channelId = config.channelId;
  if (!channelId) {
    const settings = service.getSettings();
    if (settings.default_channel_id) channelId = settings.default_channel_id;
    else throw new Error('No channel specified');
  }

  const channel = await client.channels.fetch(channelId);
  if (!channel) throw new Error('Channel not found');

  const permCheck = await service.checkChannelPermissions(client, channelId);
  if (!permCheck.ok) throw new Error(`Missing permissions: ${permCheck.missing?.join(', ')}`);

  // --- Get all votes for this message ---
  const votes = service.getVotes(config.id, false); // only active votes
  const total = votes.length;

  const locked = !!config.locked;
  const embed = buildFlagEmbed(config, votes, total, locked);
  const components = buildFlagComponents(config, locked);

  let discordMessageId = runtime.discord_message_id;
  let newMsg = null;

  if (mode === 'create' || !discordMessageId) {
    const created = await channel.send({ embeds: [embed], components });
    discordMessageId = created.id;
    service.setRuntimeDiscordMessageId(config.id, discordMessageId);
    newMsg = created;
  } else {
    try {
      const msg = await channel.messages.fetch(discordMessageId);
      await msg.edit({ embeds: [embed], components });
      newMsg = msg;
      service.setRuntimeDiscordMessageId(config.id, discordMessageId);
    } catch (err) {
      if (err.code === 10008) {
        service.setRuntimeDiscordMessageId(config.id, null);
        const created = await channel.send({ embeds: [embed], components });
        service.setRuntimeDiscordMessageId(config.id, created.id);
        newMsg = created;
      } else {
        throw err;
      }
    }
  }
  return newMsg;
}

// ============================================================
// INTERACTION HANDLER (for Discord button clicks)
// ============================================================

function setupFlagCallInteractions(client) {
  client.on('interactionCreate', async (interaction) => {
    if (!interaction.isButton()) return;
    if (!interaction.customId.startsWith('flagvote|')) return;

    const [, messageId, buttonId] = interaction.customId.split('|');
    if (!messageId || !buttonId) {
      await interaction.reply({ content: '⚠ Invalid button configuration.', ephemeral: true });
      return;
    }

    try {
      const message = service.getMessage(messageId);
      if (!message) {
        await interaction.reply({ content: '⚠ This flag call no longer exists.', ephemeral: true });
        return;
      }
      if (message.locked) {
        await interaction.reply({ content: '🔒 Voting is locked.', ephemeral: true });
        return;
      }

      const button = service.getButton(buttonId, false, false);
      if (!button || button.message_id !== messageId) {
        await interaction.reply({ content: '⚠ Invalid vote option.', ephemeral: true });
        return;
      }

      const discordId = interaction.user.id;
      const username = interaction.user.username;
      const avatar = interaction.user.displayAvatarURL();

      service.upsertVote(messageId, buttonId, discordId, username, avatar);

      await interaction.reply({
        content: `✅ Vote recorded for **${button.label}**.`,
        ephemeral: true,
      });

      await sendOrUpdateMessage(interaction.client, message, username);
    } catch (err) {
      console.error('[Flag Calls] Interaction error:', err);
      if (!interaction.replied) {
        await interaction.reply({ content: '⚠ Something went wrong.', ephemeral: true }).catch(() => {});
      }
    }
  });
  console.log('[Flag Calls] Interaction handler registered.');
}

// ============================================================
// EXPORT
// ============================================================

module.exports = router;
module.exports.setupFlagCallInteractions = setupFlagCallInteractions;