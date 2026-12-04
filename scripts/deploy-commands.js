const { REST, Routes } = require('discord.js');
const fs = require('fs');
const path = require('path');

/**
 * Deploy all slash commands from the commands folder.
 * If CLEAR_GLOBAL_COMMANDS=true, it will delete all global commands first.
 */
async function deployCommands(token, clientId, guildId = null, commandsPath = path.join(__dirname, '..', 'commands')) {
  if (!token || !clientId) {
    throw new Error('Missing Discord token or client ID.');
  }

  const rest = new REST({ version: '10' }).setToken(token);

  // --- Clear global commands if requested ---
  if (process.env.CLEAR_GLOBAL_COMMANDS === 'true') {
    console.log('[Deploy] Clearing all global commands...');
    try {
      await rest.put(Routes.applicationCommands(clientId), { body: [] });
      console.log('[Deploy] ✅ Global commands cleared.');
    } catch (err) {
      console.error('[Deploy] Failed to clear global commands:', err);
      throw err;
    }
  }

  // --- Load command files ---
  const commands = [];
  const commandFiles = fs.readdirSync(commandsPath).filter(file => file.endsWith('.js'));

  for (const file of commandFiles) {
    const filePath = path.join(commandsPath, file);
    const command = require(filePath);
    if (command.data && command.execute) {
      commands.push(command.data.toJSON());
    } else {
      console.warn(`[Deploy] Command file ${file} missing data or execute. Skipping.`);
    }
  }

  if (commands.length === 0) {
    console.warn('[Deploy] No valid commands found to deploy.');
    return;
  }

  try {
    console.log(`[Deploy] Starting deployment of ${commands.length} commands...`);

    if (guildId) {
      // Deploy guild commands
      await rest.put(
        Routes.applicationGuildCommands(clientId, guildId),
        { body: commands }
      );
      console.log(`[Deploy] ✅ Successfully deployed ${commands.length} guild commands to guild ${guildId}.`);
    } else {
      // Deploy global commands
      await rest.put(
        Routes.applicationCommands(clientId),
        { body: commands }
      );
      console.log(`[Deploy] ✅ Successfully deployed ${commands.length} global commands.`);
    }
  } catch (error) {
    console.error('[Deploy] Error deploying commands:', error);
    throw error;
  }
}

module.exports = deployCommands;