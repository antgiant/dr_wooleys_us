/**
 * Site settings. The client ID is a public identifier, not a secret.
 * While the client ID is empty, sharing is hidden (see SETUP.md).
 */
export const CONFIG = {
  /** Shown in Settings. The same number as in sw.js. */
  version: 50,
  microsoftClientId: "fe942ed5-25c3-4ca9-aad8-e5f78f4a632e",
  /** Exact name of the shortcut on the iPhone. The app runs it by this name. */
  shortcutName: "Schedule Doctor Visit",
  /** Where the iPhone gets the shortcut: a signed .shortcut file on this site, or an iCloud link. Empty = not ready yet. */
  shortcutUrl: "shortcut/Schedule%20Doctor%20Visit.shortcut",
};
