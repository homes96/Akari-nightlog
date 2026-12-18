# Akari: Nightlog

A neon-noir journal, calendar and tasks app for Windows.

Designed and directed by Karlo, built with AI assistance. Part of the Akari Moonlight Studio app family.

## Download

Get the newest version from the [latest release](https://github.com/homes96/Akari-nightlog/releases/latest) and download the `Akari-Nightlog-Setup` installer (.exe) listed there. Windows may show a SmartScreen warning because the app is unsigned: click More info, then Run anyway.

A free Microsoft Store edition (Akari Nightlog Demo) is in certification and will be linked here once it is published.

## Features

- Today dashboard
- Calendar with events
- Tasks with priorities and categories
- Free-writing journal with search
- Works fully offline, data stays on your computer
- Automatic updates

## Sync (optional)

The sync server is one you set up and run yourself - Nightlog does not provide a server or cloud account.

Nightlog works fully offline, and by default your data stays on your computer. If you would like a backup, or you use Nightlog on more than one computer, you can turn on sync: this optional feature copies your journal, calendar, and tasks to a sync server you control, so your data is backed up on your own server and can be shared between your own computers.

To set it up, open the Sync tab and enter your server address and a private token. You can also enable auto-sync so Nightlog syncs on every save. If a sync ever fails, it never deletes your local data. And because the server is yours, your data never goes to a company cloud.

### Sync server setup

1. Install Node.js LTS from [nodejs.org](https://nodejs.org).
2. Download the `server` folder from this repo.
3. Open a terminal in that folder and run `node server.js`.
4. On first run, the server creates `config.json` and prints an owner token and an AI token once — save them privately.
5. In Nightlog, open the Sync tab, enter the server address `http://<your-server-address>:8787` and the owner token, click **Save settings**, then **Sync now**.
6. Keep the server running on a computer you control. For a second computer, use your LAN address or Tailscale/VPN. Never expose the server directly to the public internet.
7. The AI token is separate: give it only to an assistant you trust. Journal access is off by default. To revoke it, change `aiToken` in `config.json` and restart the server.

## AI connection (optional)

Nightlog can optionally connect to an AI assistant through your own sync server. The assistant can list and add tasks and calendar events for you. Journal access is off by default and only turns on if you enable it on your server, so your journal stays private. The AI uses its own separate key, which you can revoke at any time without affecting your own access.

## License

Akari: Nightlog is source-available under the [Akari Source-Available License](LICENSE): free for personal and noncommercial use, with commercial sale and distribution reserved to Karlo Salcedo / Akari Moonlight Studio. See [LICENSE](LICENSE) for the full terms.
