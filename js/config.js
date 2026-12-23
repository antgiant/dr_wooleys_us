/**
 * Site settings. Client IDs are public identifiers, not secrets.
 * An empty client ID hides that storage choice (see SETUP.md).
 */
export const CONFIG = {
  microsoftClientId: "",
  googleClientId: "",
  /** Exact name of the shortcut on the iPhone. The app runs it by this name. */
  shortcutName: "Add Doctor Visit",
  /** Where the iPhone gets the shortcut: a signed .shortcut file on this site, or an iCloud link. Empty = not ready yet. */
  shortcutUrl: "shortcut/Add%20Doctor%20Visit.shortcut",
};
