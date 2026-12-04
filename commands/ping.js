const { SlashCommandBuilder } = require('discord.js');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ping')
    .setDescription('Replies with Pong!'),
  async execute(interaction) {
    console.log('[ping] Command executed');
    await interaction.reply({ content: 'Pong!', flags: 64 });
  }
};