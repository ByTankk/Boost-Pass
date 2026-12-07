import { resolve } from 'node:path';

export function readConfig(env) {
  const token = env.DISCORD_TOKEN?.trim();
  if (!token) throw new Error('Set DISCORD_TOKEN to the Discord bot token.');

  for (const key of ['BOOST_CHANNEL_ID', 'BOOST_ROLE_ID']) {
    if (!/^\d{17,20}$/.test(env[key]?.trim() ?? '')) {
      throw new Error(`Set ${key} to its Discord ID. Enable Developer Mode in Discord to copy IDs.`);
    }
  }

  const embedTitle = env.BOOST_EMBED_TITLE?.trim() || 'Boost activated';
  if (embedTitle.length > 256) throw new Error('BOOST_EMBED_TITLE must be 256 characters or fewer.');

  const embedImage = env.BOOST_EMBED_IMAGE_URL?.trim() || undefined;
  if (embedImage && !['https:', 'http:'].includes(URL.parse(embedImage)?.protocol)) {
    throw new Error('BOOST_EMBED_IMAGE_URL must be an HTTP or HTTPS image URL.');
  }

  const dataDir = resolve(env.RAILWAY_VOLUME_MOUNT_PATH || 'data');
  return {
    token,
    channelId: env.BOOST_CHANNEL_ID.trim(),
    roleId: env.BOOST_ROLE_ID.trim(),
    embedTitle,
    embedImage,
    dataDir,
  };
}
