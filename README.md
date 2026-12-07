# Discord Boost Bot

Type `-boost` in the configured Discord channel to get the boost role for **15 minutes**. Members with Discord’s **Administrator** permission can type `-boost @person` in that channel to give the role to one other member.

The bot posts a **blue embed** and deletes it after **one minute**. A repeat command shows the current expiry. If the recipient already had the role before the boost, the bot leaves it assigned.

## Set up Discord

1. Create an application in the [Discord Developer Portal](https://discord.com/developers/applications). Under **Bot**, enable **Message Content Intent** and copy the bot token.
2. Under **Installation**, configure **Guild Install** with the `bot` scope. Give the bot **Manage Roles**, **View Channel**, **Send Messages**, and **Embed Links**. Use the install link to add it to your server.
3. In **Server Settings → Roles**, create a dedicated boost role and place the bot’s highest role above it. Give the boost role access to whatever members should be able to use during the 15 minutes.
4. Enable **Developer Mode** under **User Settings → Advanced**. Copy the channel ID and boost role ID from their context menus.

## Deploy from GitHub to Railway

1. Put the project files, including the dotfiles, in the root of a GitHub repository. GitHub Actions runs the tests on pushes and pull requests.
2. In Railway, create a service with **Deploy from GitHub repo**. Select your repository. Railway uses the included Dockerfile and `railway.json`.
3. Add a persistent volume to the bot service and set its mount path to `/data`. The bot reads the volume path from Railway and stores its timers there. Serve the bot with one replica.
4. In the service’s **Variables** tab, add these values and deploy.

| Variable | Value |
| --- | --- |
| `DISCORD_TOKEN` | Bot token from the Developer Portal |
| `BOOST_CHANNEL_ID` | ID of the channel that accepts `-boost` |
| `BOOST_ROLE_ID` | ID of the temporary role |
| `BOOST_EMBED_TITLE` | Optional. Defaults to `Boost activated`. |
| `BOOST_EMBED_IMAGE_URL` | Optional. A public HTTP(S) image URL for the embed banner. |

Once the logs show the bot is ready, type `-boost` in the configured channel. The bot connects to Discord as a background service and requires no Railway public domain. If the bot is offline when a timer expires, it completes the overdue cleanup when it reconnects.

## Run locally

Use Node.js 24. Create `.env` from `.env.example` and fill in the three required values.

```sh
npm ci
node --env-file=.env src/index.js
```

Run `npm test` to check the command, expiry, and restart behavior without a Discord connection.
