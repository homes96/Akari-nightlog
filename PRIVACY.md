# Akari: Nightlog Privacy Policy

**Effective date:** December 14, 2026

**Publisher:** Akari

**Contact:** [akari.moonlight.apps@outlook.com](mailto:akari.moonlight.apps@outlook.com)

This policy describes how the Akari: Nightlog Windows desktop app handles information.

## Information stored on your device

Journal entries, calendar events, tasks, templates, and app settings are stored on your Windows computer in a JSON data file in the app's local user-data folder (by default, `%APPDATA%\journal-calendar-tasks\data.json`). The app also keeps sync configuration, including the server address and owner token, in its local app profile. No Akari account is required.

The app does not encrypt these files itself. Anyone with access to your Windows account or files may be able to read them. Keep your device and any copies of the files secure.

## Optional self-hosted sync

Sync is not available until you enter a server address and owner token. After setup, you can sync manually. Auto-sync is on by default and sends updates when you save; you can turn it off in Sync settings. When sync runs, the app sends your app data—including journal entries, events, tasks, templates, and settings—to the server address you configured.

Akari does not operate a hosted sync service and does not receive your synced data. The bundled server stores journal entries, events, tasks, and settings in a JSON file on the computer where you run it; its current data format does not preserve local templates. The bundled server listens on the local computer by default and does not provide transport encryption itself. If you make it reachable from other devices, you are responsible for securing the server and connection; do not expose it directly to the public internet.

## Optional AI assistant access through your sync server

The self-hosted sync server supports a separate AI token for an assistant you choose to connect. With that token, the assistant can read and add tasks and calendar events. Access to the journal is disabled by default; the person operating the server can enable it in the server configuration. If enabled, the assistant can access journal entries through the server.

When you connect an assistant, information it requests or receives is shared with that assistant and any service it uses. Those services' own privacy terms apply. Akari does not operate or control those services.

## Backups

An exported backup is a JSON file saved to a location you choose on your computer. It can contain your journal entries, events, tasks, templates, and settings. The app does not send the backup file to Akari. Protect the file as you would the original data.

## Automatic updates and third-party services

The packaged app checks GitHub Releases for updates and can download an available update automatically; installation occurs when the app is closed. GitHub may receive technical information associated with these network requests, such as your IP address and request details. See [GitHub's Privacy Statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement).

The app has no advertising and does not use an analytics service. The optional sync server and AI assistant described above are chosen and configured by you. This policy page is hosted by GitHub Pages; GitHub may process technical information when you visit it under its own privacy statement.

## Contact

For questions about this policy, contact [akari.moonlight.apps@outlook.com](mailto:akari.moonlight.apps@outlook.com).

## Changes

If this policy changes, the revised version will be posted at the same address with an updated effective date.
