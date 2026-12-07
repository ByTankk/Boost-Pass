import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { Client, Events, GatewayIntentBits } from 'discord.js';
import { createBoostHandlers } from './boost.js';
import { readConfig } from './config.js';
import { openStore } from './store.js';

const config = readConfig(process.env);
mkdirSync(config.dataDir, { recursive: true });
const store = openStore(join(config.dataDir, 'boost.sqlite'));

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
});
const { handleMessage, sweep } = createBoostHandlers(client, config, store);

function cleanExpired() {
  sweep().catch((error) => console.error('Boost cleanup failed:', error.message));
}

client.once(Events.ClientReady, async () => {
  console.log(`Ready as ${client.user.tag}. Listening for -boost in channel ${config.channelId}.`);
  cleanExpired();
  setInterval(cleanExpired, 1_000);

  try {
    const channel = await client.channels.fetch(config.channelId);
    if (!channel?.guild || !channel.isSendable()) {
      throw new Error('BOOST_CHANNEL_ID must point to a server text channel the bot can access.');
    }
    const role = await channel.guild.roles.fetch(config.roleId);
    if (!role?.editable) {
      throw new Error('Check BOOST_ROLE_ID, the bot’s Manage Roles permission, and role order.');
    }
  } catch (error) {
    console.error('Boost configuration check failed:', error.message);
  }
});

client.on(Events.MessageCreate, (message) => {
  handleMessage(message).catch((error) => console.error('Boost command failed:', error.message));
});
client.on(Events.Error, (error) => console.error('Discord client error:', error.message));

try {
  await client.login(config.token);
} catch (error) {
  console.error('Could not connect to Discord:', error.message);
  await client.destroy();
  store.close();
  process.exitCode = 1;
}
