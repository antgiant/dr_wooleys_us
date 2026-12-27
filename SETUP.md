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

1. The first person opens **Settings**, taps **Start a Shared List** and signs in to their OneDrive. The app makes a `Doctor Visits` folder there.
2. They enter the email of the other person's Microsoft account, tap **Invite Someone**, and text the invitation. Only that account can use it.
3. The other person taps the link in the text and follows the page: copy the invitation, add the app to the Home Screen if it isn't there, open it and tap **Join a Shared List**. If the app asks, tap **Paste Invitation**. Then they sign in.

The person who starts the list grants access to their own files (`Files.ReadWrite`). The person who joins must grant `Files.ReadWrite.All`, because Microsoft has no narrower permission for a folder someone else shared. The app only ever opens the `Doctor Visits` folder.

Microsoft ends a web app's sign-in about once a day. The app signs back in when it opens. That needs no typing if the person answered **Yes** to Microsoft's "Stay signed in?".
