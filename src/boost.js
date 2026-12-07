import { EmbedBuilder, PermissionFlagsBits, RESTJSONErrorCodes, Routes } from 'discord.js';

const ROLE_DURATION = 15 * 60_000;
const EMBED_DURATION = 60_000;
const RETRY_DELAY = 30_000;
const EMBED_BLUE = 0x3498db;
const BOOST_COMMAND = /^-boost(?:\s+<@!?(\d{17,20})>)?$/i;

const missingGrant = new Set([
  RESTJSONErrorCodes.UnknownGuild,
  RESTJSONErrorCodes.UnknownMember,
  RESTJSONErrorCodes.UnknownRole,
]);
const missingReply = new Set([
  RESTJSONErrorCodes.UnknownChannel,
  RESTJSONErrorCodes.UnknownMessage,
]);

export function createBoostHandlers(client, config, store, now = Date.now) {
  const membersInProgress = new Set();
  let sweeping = false;

  async function removeGrant(grant) {
    try {
      await client.rest.delete(Routes.guildMemberRole(grant.guildId, grant.userId, grant.roleId), {
        reason: 'Temporary boost expired',
      });
    } catch (error) {
      if (!missingGrant.has(error.code)) throw error;
    }
    store.deleteGrant(grant);
  }

  async function sendEmbed(message, title, description, image) {
    const embed = new EmbedBuilder().setColor(EMBED_BLUE).setTitle(title).setDescription(description);
    if (image) embed.setImage(image);
    const reply = await message.channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
    store.saveReply(reply.channelId, reply.id, now() + EMBED_DURATION);
  }

  async function grantBoost(message, grant) {
    const role = await message.guild.roles.fetch(grant.roleId);
    if (!role?.editable) {
      throw new Error('Check BOOST_ROLE_ID, the bot’s Manage Roles permission, and role order.');
    }

    const previous = store.getGrant(grant);
    const member = await message.guild.members.fetch({ user: grant.userId, force: true });
    if (member.roles.cache.has(role.id)) {
      if (!previous || previous.expiresAt > now()) return previous?.expiresAt ?? null;
      await removeGrant(grant);
    }

    // Record the grant before calling Discord so a restart can still clean it up.
    store.saveGrant(grant, now() + ROLE_DURATION);
    try {
      await member.roles.add(role, `Temporary boost requested with -boost by ${message.author.id}`);
    } catch (error) {
      if (error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429) {
        store.deleteGrant(grant);
      }
      throw error;
    }

    const expiresAt = now() + ROLE_DURATION;
    store.saveGrant(grant, expiresAt);
    return expiresAt;
  }

  async function handleMessage(message) {
    if (
      message.author.bot || message.webhookId || !message.guild ||
      message.channelId !== config.channelId
    ) {
      return;
    }

    const command = BOOST_COMMAND.exec(message.content.trim());
    if (!command) return;

    const targetId = command[1];
    if (targetId && !message.member?.permissions.has(PermissionFlagsBits.Administrator)) {
      await sendEmbed(message, 'Administrator required', 'Use `-boost` on its own to boost yourself.');
      return;
    }

    const grant = { guildId: message.guild.id, roleId: config.roleId, userId: targetId ?? message.author.id };
    const key = memberKey(grant);
    if (membersInProgress.has(key)) return;

    membersInProgress.add(key);
    try {
      let expiresAt;
      try {
        expiresAt = await grantBoost(message, grant);
      } catch (error) {
        if (error.code === RESTJSONErrorCodes.UnknownMember) {
          await sendEmbed(message, 'Member unavailable', 'Choose a current member of this server.');
          return;
        }
        console.error('Could not grant boost role:', error.message);
        await sendEmbed(message, 'Boost unavailable', 'Please ask a server admin to check the bot setup.');
        return;
      }

      if (expiresAt === null) {
        await sendEmbed(
          message,
          'Boost role already assigned',
          `<@${grant.userId}> already has <@&${grant.roleId}>.`,
        );
        return;
      }

      const expiry = `<t:${Math.floor(expiresAt / 1_000)}:R>`;
      await sendEmbed(
        message,
        config.embedTitle,
        `<@${grant.userId}>, your <@&${grant.roleId}> role expires ${expiry}.`,
        config.embedImage,
      );
    } finally {
      membersInProgress.delete(key);
    }
  }

  async function expireGrant(grant) {
    const key = memberKey(grant);
    if (membersInProgress.has(key)) return;

    membersInProgress.add(key);
    try {
      await removeGrant(grant);
    } catch (error) {
      console.error('Could not remove expired role:', error.message);
      store.retryGrant(grant, now() + RETRY_DELAY);
    } finally {
      membersInProgress.delete(key);
    }
  }

  async function expireReply({ channelId, messageId }) {
    try {
      await client.rest.delete(Routes.channelMessage(channelId, messageId));
    } catch (error) {
      if (!missingReply.has(error.code)) {
        console.error('Could not delete expired embed:', error.message);
        store.retryReply(messageId, now() + RETRY_DELAY);
        return;
      }
    }
    store.deleteReply(messageId);
  }

  async function sweep() {
    if (sweeping) return;
    sweeping = true;
    try {
      const cutoff = now();
      await Promise.all([
        ...store.dueGrants(cutoff).map(expireGrant),
        ...store.dueReplies(cutoff).map(expireReply),
      ]);
    } finally {
      sweeping = false;
    }
  }

  return { handleMessage, sweep };
}

function memberKey({ guildId, roleId, userId }) {
  return `${guildId}:${roleId}:${userId}`;
}
