require('dotenv').config();

const { Client, GatewayIntentBits } = require('discord.js');

const client = new Client({
  intents: [GatewayIntentBits.Guilds]
});

client.once('ready', () => {
  console.log('READY:', client.user.tag);
});

client.on('debug', console.log);
client.on('error', console.error);

client.login(process.env.DISCORD_BOT_TOKEN);