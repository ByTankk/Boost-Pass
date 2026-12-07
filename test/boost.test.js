import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { PermissionFlagsBits, PermissionsBitField, RESTJSONErrorCodes, Routes } from 'discord.js';
import { createBoostHandlers } from '../src/boost.js';
import { openStore } from '../src/store.js';

const config = { channelId: '100000000000000001', roleId: '100000000000000002', embedTitle: 'Boost activated' };
const guildId = '100000000000000003';
const userId = '100000000000000004';
const targetId = '100000000000000005';
const roleRoute = Routes.guildMemberRole(guildId, userId, config.roleId);
const targetRoleRoute = Routes.guildMemberRole(guildId, targetId, config.roleId);

function setup(t, { hasRole = false, recipientId = userId } = {}) {
  let time = 1_800_000_000_000;
  let additions = 0;
  const deletionRoutes = [];
  const messages = [];
  const fetchedMembers = [];
  const directory = mkdtempSync(join(tmpdir(), 'discord-boost-test-'));
  const path = join(directory, 'test.sqlite');

  const client = {
    rest: {
      async delete(route) {
        deletionRoutes.push(route);
        if (route === Routes.guildMemberRole(guildId, recipientId, config.roleId)) hasRole = false;
      },
    },
  };
  const role = { id: config.roleId, editable: true };
  const member = {
    roles: {
      cache: { has: () => hasRole },
      async add() {
        additions += 1;
        hasRole = true;
      },
    },
  };
  const message = {
    author: { id: userId, bot: false },
    member: { permissions: new PermissionsBitField() },
    content: '-boost',
    channelId: config.channelId,
    guild: {
      id: guildId,
      roles: { fetch: async () => role },
      members: {
        async fetch({ user }) {
          fetchedMembers.push(user);
          return member;
        },
      },
    },
    channel: {
      async send(payload) {
        messages.push(payload);
        return { channelId: config.channelId, id: String(messages.length) };
      },
    },
  };

  let store = openStore(path);
  const handlers = () => createBoostHandlers(client, config, store, () => time);
  t.after(() => {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });

  return {
    client, message, messages, deletionRoutes, fetchedMembers,
    startTime: time,
    advance: (ms) => { time += ms; },
    get additions() { return additions; },
    get hasRole() { return hasRole; },
    ...handlers(),
    restart() {
      store.close();
      store = openStore(path);
      return handlers();
    },
  };
}

test('only the configured channel accepts the command and each expiry runs on time', async (t) => {
  const bot = setup(t);
  await bot.handleMessage({ ...bot.message, channelId: 'other' });
  await bot.handleMessage({ ...bot.message, content: ',boost' });
  await bot.handleMessage({ ...bot.message, content: '-boost extra' });
  await bot.handleMessage({ ...bot.message, author: { bot: true } });
  assert.equal(bot.additions, 0);

  await Promise.all([bot.handleMessage(bot.message), bot.handleMessage(bot.message)]);
  assert.equal(bot.additions, 1);
  assert.equal(bot.messages.length, 1);
  assert.equal(bot.messages[0].embeds[0].toJSON().color, 0x3498db);
  assert.equal(bot.messages[0].embeds[0].toJSON().title, 'Boost activated');

  bot.advance(59_999);
  await bot.sweep();
  assert.deepEqual(bot.deletionRoutes, []);

  bot.advance(1);
  await bot.sweep();
  assert.deepEqual(bot.deletionRoutes, [Routes.channelMessage(config.channelId, '1')]);
  assert.equal(bot.hasRole, true);

  bot.advance(839_999);
  await bot.sweep();
  assert.equal(bot.hasRole, true);

  bot.advance(1);
  await bot.sweep();
  assert.equal(bot.hasRole, false);
  assert.equal(bot.deletionRoutes.at(-1), roleRoute);
});

test('Administrator permission grants and later removes the role for the mentioned member', async (t) => {
  const bot = setup(t, { recipientId: targetId });
  const admin = { ...bot.message, member: { permissions: new PermissionsBitField(PermissionFlagsBits.Administrator) } };

  await bot.handleMessage({ ...admin, channelId: 'other', content: `-boost <@${targetId}>` });
  await bot.handleMessage({ ...admin, content: `-boost <@&${config.roleId}>` });
  await bot.handleMessage({ ...admin, content: `-boost <@${targetId}> <@${userId}>` });
  assert.equal(bot.additions, 0);

  await bot.handleMessage({ ...admin, content: `-boost <@${targetId}>` });
  assert.equal(bot.additions, 1);
  assert.deepEqual(bot.fetchedMembers, [targetId]);
  assert.ok(bot.messages[0].embeds[0].toJSON().description.startsWith(`<@${targetId}>`));

  bot.advance(60_000);
  await bot.sweep();
  assert.deepEqual(bot.deletionRoutes, [Routes.channelMessage(config.channelId, '1')]);
  assert.equal(bot.hasRole, true);

  bot.advance(14 * 60_000);
  await bot.sweep();
  assert.equal(bot.hasRole, false);
  assert.equal(bot.deletionRoutes.at(-1), targetRoleRoute);
});

test('a member with Manage Roles still needs Administrator permission to target another member', async (t) => {
  const bot = setup(t);
  await bot.handleMessage({
    ...bot.message,
    member: { permissions: new PermissionsBitField(PermissionFlagsBits.ManageRoles) },
    content: `-boost <@!${targetId}>`,
  });
  assert.equal(bot.additions, 0);
  assert.deepEqual(bot.fetchedMembers, []);
  assert.equal(bot.messages[0].embeds[0].toJSON().title, 'Administrator required');
});

test('restart catches up on both timers and repeat commands preserve the original expiry', async (t) => {
  const bot = setup(t);
  await bot.handleMessage(bot.message);
  bot.advance(2 * 60_000);

  const restarted = bot.restart();
  await restarted.sweep();
  assert.deepEqual(bot.deletionRoutes, [Routes.channelMessage(config.channelId, '1')]);
  await restarted.handleMessage(bot.message);
  assert.equal(bot.additions, 1);
  const expectedExpiry = (bot.startTime + 15 * 60_000) / 1_000;
  assert.ok(bot.messages[1].embeds[0].toJSON().description.includes(`<t:${expectedExpiry}:R>`));
  bot.advance(13 * 60_000);
  await restarted.sweep();
  assert.equal(bot.hasRole, false);
  assert.deepEqual(new Set(bot.deletionRoutes), new Set([
    roleRoute, Routes.channelMessage(config.channelId, '1'), Routes.channelMessage(config.channelId, '2'),
  ]));
});

test('a role already assigned outside the bot is preserved and a manually deleted reply clears its timer', async (t) => {
  const bot = setup(t, { hasRole: true });
  await bot.handleMessage(bot.message);
  assert.equal(bot.additions, 0);
  const removeReply = t.mock.method(bot.client.rest, 'delete', async () => {
    throw Object.assign(new Error('Unknown Message'), { code: RESTJSONErrorCodes.UnknownMessage });
  });
  bot.advance(15 * 60_000);
  await bot.sweep();
  bot.advance(60_000);
  await bot.sweep();
  assert.equal(removeReply.mock.callCount(), 1);
  assert.deepEqual(removeReply.mock.calls[0].arguments, [Routes.channelMessage(config.channelId, '1')]);
  assert.equal(bot.hasRole, true);
});

test('a command can start a fresh boost before overdue cleanup runs', async (t) => {
  const bot = setup(t);
  await bot.handleMessage(bot.message);
  bot.advance(16 * 60_000);
  const restarted = bot.restart();
  await restarted.handleMessage(bot.message);
  await restarted.sweep();
  assert.equal(bot.additions, 2);
  assert.equal(bot.hasRole, true);
  assert.deepEqual(bot.deletionRoutes, [roleRoute, Routes.channelMessage(config.channelId, '1')]);
});
