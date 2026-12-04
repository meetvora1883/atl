const { randomUUID } = require('crypto');
const repo = require('../repositories/flagCallRepository');
const { PermissionFlagsBits } = require('discord.js');

class FlagCallService {
  // ---- Field mapping ----
  mapFields(data) {
    const mapping = {
      embedColor: 'embed_color',
      channelId: 'channel_id',
      guildId: 'guild_id',
      displayOrder: 'display_order',
    };
    const mapped = {};
    for (const [key, val] of Object.entries(data)) {
      const dbKey = mapping[key] || key;
      if (key === 'locked') {
        mapped[dbKey] = val ? 1 : 0;
      } else {
        mapped[dbKey] = val;
      }
    }
    return mapped;
  }

  mapFromDb(row) {
    if (!row) return row;
    const mapped = { ...row };
    mapped.embedColor = row.embed_color;
    mapped.channelId = row.channel_id;
    mapped.guildId = row.guild_id;
    mapped.displayOrder = row.display_order;
    mapped.locked = !!row.locked;
    delete mapped.embed_color;
    delete mapped.channel_id;
    delete mapped.guild_id;
    delete mapped.display_order;
    return mapped;
  }

  // ---- Messages ----
  getMessages(includeDeleted = false) {
    return repo.getMessages(includeDeleted).map(r => this.mapFromDb(r));
  }

  getMessage(id, includeDeleted = false) {
    const row = repo.getMessage(id, includeDeleted);
    return row ? this.mapFromDb(row) : null;
  }

  createMessage(data) {
    const id = randomUUID();
    const mapped = this.mapFields(data);
    mapped.id = id;
    const created = repo.createMessage(mapped);
    return this.mapFromDb(created);
  }

  updateMessage(id, data) {
    const mapped = this.mapFields(data);
    const updated = repo.updateMessage(id, mapped);
    return updated ? this.mapFromDb(updated) : null;
  }

  deleteMessage(id, hard = false) {
    repo.deleteMessage(id, hard);
  }

  restoreMessage(id) {
    const restored = repo.restoreMessage(id);
    return restored ? this.mapFromDb(restored) : null;
  }

  reorderMessages(messageIds) {
    repo.reorderMessages(messageIds);
  }

  // ---- Runtime ----
  getRuntime(messageId) {
    return repo.getRuntime(messageId);
  }

  setRuntimeDiscordMessageId(messageId, discordMessageId) {
    repo.setRuntimeDiscordMessageId(messageId, discordMessageId);
  }

  setRuntimeError(messageId, error) {
    repo.setRuntimeError(messageId, error);
  }

  getMessageWithRuntime(id, includeDeleted = false) {
    const msg = this.getMessage(id, includeDeleted);
    if (!msg) return null;
    const runtime = this.getRuntime(id);
    return { ...msg, runtime };
  }

  // ---- Buttons ----
  getButtons(messageId, includeArchived = false, includeDeleted = false) {
    return repo.getButtons(messageId, includeArchived, includeDeleted);
  }

  getButton(id, includeArchived = false, includeDeleted = false) {
    return repo.getButton(id, includeArchived, includeDeleted);
  }

  createButton(messageId, data) {
    const id = randomUUID();
    const customId = `flagvote|${messageId}|${id}`;
    const existing = repo.getButtons(messageId, false, false);
    if (existing.length >= 25) throw new Error('Discord allows max 25 buttons');
    if (existing.some(b => b.label === data.label)) throw new Error('Duplicate button label');
    if (data.value && existing.some(b => b.value === data.value)) throw new Error('Duplicate button value');

    const btnData = {
      id,
      message_id: messageId,
      label: data.label,
      emoji: data.emoji || null,
      style: data.style || 1,
      value: data.value || null,
      custom_id: customId,
      display_order: data.displayOrder || existing.length,
    };
    repo.createButton(btnData);
    return repo.getButtons(messageId);
  }

  updateButton(id, data) {
    const old = repo.getButton(id, true, true);
    if (!old) throw new Error('Button not found');
    if (old.deleted) throw new Error('Cannot update deleted button');
    if (data.label && data.label !== old.label) {
      const existing = repo.getButtons(old.message_id, false, false);
      if (existing.some(b => b.label === data.label && b.id !== id)) {
        throw new Error('Duplicate button label');
      }
    }
    repo.updateButton(id, data);
    return repo.getButton(id, true, true);
  }

  archiveButton(id) {
    repo.archiveButton(id);
  }

  deleteButton(id) {
    repo.deleteButton(id);
  }

  reorderButtons(messageId, buttonIds) {
    repo.reorderButtons(messageId, buttonIds);
  }

  // ---- Votes ----
  getVotes(messageId, includeDeleted = false) {
    return repo.getVotes(messageId, includeDeleted);
  }

  getVoteCounts(messageId) {
    return repo.getVoteCounts(messageId);
  }

  upsertVote(messageId, buttonId, discordId, username, avatar) {
    return repo.upsertVote(messageId, buttonId, discordId, username, avatar);
  }

  deleteVote(voteId) {
    repo.deleteVote(voteId);
  }

  clearVotes(messageId, hard = false) {
    repo.clearVotes(messageId, hard);
  }

  // ---- Settings ----
  getSettings() {
    return repo.getSettings();
  }

  updateSettings(data) {
    repo.updateSettings(data);
  }

  // ---- Discord permissions ----
  async checkChannelPermissions(client, channelId) {
    try {
      const channel = await client.channels.fetch(channelId);
      if (!channel) return { ok: false, error: 'Channel not found' };
      const perms = channel.permissionsFor(client.user);
      if (!perms) return { ok: false, error: 'Unable to fetch permissions' };
      const required = [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.EmbedLinks,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.UseExternalEmojis,
      ];
      const missing = required.filter(p => !perms.has(p));
      if (missing.length) {
        return {
          ok: false,
          code: 'CHANNEL_PERMISSION_DENIED',
          missing: missing.map(p => p.toString()),
          message: `Missing permissions: ${missing.map(p => p.toString()).join(', ')}`,
        };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, code: 'CHANNEL_FETCH_ERROR', message: err.message };
    }
  }

  async getChannelsWithPermissions(client, guildId) {
    const guild = await client.guilds.fetch(guildId);
    const channels = await guild.channels.fetch();
    const textChannels = channels.filter(c => c.type === 0);
    const results = [];
    for (const [id, channel] of textChannels) {
      const perms = channel.permissionsFor(client.user);
      if (!perms) continue;
      const required = [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.EmbedLinks,
        PermissionFlagsBits.ReadMessageHistory,
      ];
      const missing = required.filter(p => !perms.has(p));
      results.push({
        id: channel.id,
        name: channel.name,
        canSend: missing.length === 0,
        missing: missing.map(p => p.toString()),
      });
    }
    return results;
  }
}

module.exports = new FlagCallService();