/**
 * Site settings. The client ID is a public identifier, not a secret.
 * While the client ID is empty, sharing is hidden (see SETUP.md).
 */
export const CONFIG = {
  microsoftClientId: "",
  /** Exact name of the shortcut on the iPhone. The app runs it by this name. */
  shortcutName: "Doctor Visit Calendar",
  /** Where the iPhone gets the shortcut: a signed .shortcut file on this site, or an iCloud link. Empty = not ready yet. */
  shortcutUrl: "shortcut/Doctor%20Visit%20Calendar.shortcut",
};
