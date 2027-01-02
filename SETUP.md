# One-time setup

## The website

1. Repository **Settings > Pages**: deploy from the `main` branch, folder `/ (root)`. The custom domain comes from the `CNAME` file.
2. At the DNS provider for `wooleys.us`, add a `CNAME` record: name `dr`, value `antgiant.github.io`.
3. When GitHub shows the certificate is ready, turn on **Enforce HTTPS**.

After each change, raise the number in both `sw.js` and `js/config.js`. Open apps then move to the new version by themselves, and Settings shows the number at the bottom.

## The calendar shortcut

The app runs a shortcut named exactly **Schedule Doctor Visit**. iPhones only accept shortcut files signed on a Mac:

```bash
python3 tools/build_shortcut.py "/tmp/Schedule Doctor Visit.shortcut"
shortcuts sign --mode anyone --input "/tmp/Schedule Doctor Visit.shortcut" --output "shortcut/Schedule Doctor Visit.shortcut"
```

Then set `shortcutUrl` in `js/config.js` to `shortcut/Schedule%20Doctor%20Visit.shortcut`. Also change the link in `get.html`, the page that downloads it in Safari. An iCloud link to the shortcut works too and is easier to add: put it in `shortcutUrl` instead.

Adding the shortcut asks which calendar visits go to. To change it later, or to get a newer shortcut, use **Update Shortcut** under **Apple Calendar** in **Settings**: delete the old one and add it again.

On the iPhone, open the app's **Settings** and tap **Get the Calendar Shortcut**.

The app hands the shortcut JSON text; `tools/build_shortcut.py` describes it. The shortcut removes the event that has the visit's code in its notes, then adds the new one unless the visit was cancelled. After adding, it shows a note and opens the email to the front desk. If the shortcut's behaviour changes, give it a new name in `js/config.js` as well, so that a phone still holding the old one does not run it by mistake.

## Sharing and backup

Sharing stays hidden until `microsoftClientId` is set in `js/config.js`. The client ID is not a secret.

1. In the [Microsoft Entra admin center](https://entra.microsoft.com/), open **App registrations** and choose **New registration**. Name it `Doctor Visits`.
2. For supported account types, choose *any organizational directory and personal Microsoft accounts*.
3. Add a redirect URI of type **Single-page application**: `https://dr.wooleys.us/`
4. Under **API permissions**, add the delegated Microsoft Graph permissions `Files.ReadWrite` and `Files.ReadWrite.All`.
5. Copy the **Application (client) ID** into `microsoftClientId`.

Then, in the app:

1. The first person taps **Sign In** (on the first page, or in **Settings**). The app makes a `Doctor Visits` folder in their OneDrive.
2. In **Settings > See Who and Invite** they enter the email of the other person's Microsoft account, choose whether they can change things or only look, and text the invitation. Only that account can use it.
3. The other person taps the link and then **Sign In**. To have the app on the Home Screen, they add it there and tap **Sign In** once more. There is nothing to paste.

On a new phone, **Sign In** is all it takes: a small note in the person's own OneDrive (`Doctor Visits Settings/my-lists.json`) says which lists they use.

To share one person with people who shouldn't see the rest, open **Settings**, tap the person, then **Share Only**. Their visits move to a folder of their own. The family keeps access, and whoever is invited there can open nothing else, because OneDrive decides that and not the app.

The person who starts the list grants access to their own files (`Files.ReadWrite`). The person who joins must grant `Files.ReadWrite.All`, because Microsoft has no narrower permission for a folder someone else shared. Someone who may only look grants `Files.Read.All` and `Files.ReadWrite` instead. The app only ever opens the `Doctor Visits` folders.

Microsoft ends a web app's sign-in about once a day. The app signs back in when it opens. That needs no typing if the person answered **Yes** to Microsoft's "Stay signed in?".

## Provider list and facilities

`.github/workflows/providers.yml` refreshes `data/providers` from the federal registry (NPPES) on the 16th of each month. It can also be started by hand under **Actions**. `data/zips-fl.json` has the middle of each Florida ZIP code.

`data/facilities.json` has the bus schedules that facilities publish. To let facilities update their own, see [`tools/facility-form`](tools/facility-form/README.md).

## Tests

`npm test` checks the rules. `node tests/browser.mjs <path to puppeteer-core>` runs the whole app in Chrome with made-up people and a pretend OneDrive.
