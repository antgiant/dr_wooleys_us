# One-time setup

## The website

1. Repository **Settings > Pages**: deploy from the `main` branch, folder `/ (root)`. The custom domain comes from the `CNAME` file.
2. At the DNS provider for `wooleys.us`, add a `CNAME` record: name `dr`, value `antgiant.github.io`.
3. When GitHub shows the certificate is ready, turn on **Enforce HTTPS**.

## The calendar shortcut

The app runs a shortcut named exactly **Add Doctor Visit**. iPhones only accept shortcut files signed on a Mac:

```bash
python3 tools/build_shortcut.py "/tmp/Add Doctor Visit.shortcut"
shortcuts sign --mode anyone --input "/tmp/Add Doctor Visit.shortcut" --output "shortcut/Add Doctor Visit.shortcut"
```

Then set `shortcutUrl` in `js/config.js` to `shortcut/Add%20Doctor%20Visit.shortcut`. On the iPhone, open the app's **Settings** and tap **Get the calendar shortcut**.

The app hands the shortcut JSON text with `title`, `start`, `end`, `alert`, `location` and `notes`.

## Sharing and backup

Sign in to the same account on every phone that should share the list. Use an account made for this, rather than one that also holds private mail.

Each choice stays hidden until its client ID is in `js/config.js`. Client IDs are not secrets.

**OneDrive**: in Entra ID, make an app registration for *any organizational directory and personal Microsoft accounts*. Add a **Single-page application** redirect URI of `https://dr.wooleys.us/` and the delegated Graph permission `Files.ReadWrite.AppFolder`. Copy the client ID to `microsoftClientId`.

**Google Drive**: in Google Cloud, enable the Drive API and make an OAuth client of type *Web application* with the JavaScript origin `https://dr.wooleys.us`. The only scope is `drive.file`. Copy the client ID to `googleClientId`. Google sign-ins last about an hour, so OneDrive suits sharing better. Microsoft's last about a day, and the app renews them when it opens.
