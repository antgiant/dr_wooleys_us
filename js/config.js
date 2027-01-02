/**
 * Site settings. The client ID is a public identifier, not a secret.
 * While the client ID is empty, sharing is hidden (see SETUP.md).
 */
export const CONFIG = {
  /** Shown in Settings. The same number as in sw.js. */
  version: 111,
  /** Where facilities publish their bus schedules. */
  facilitiesUrl: "data/facilities.json",
  microsoftClientId: "fe942ed5-25c3-4ca9-aad8-e5f78f4a632e",
  /** The Rx tab lists only pharmacies until this is true. Then it also has each person's prescriptions. */
  prescriptions: false,
  /** Exact name of the shortcut on the iPhone. The app runs it by this name. */
  shortcutName: "Schedule Doctor Visit",
  /** Where the iPhone gets the shortcut: a signed .shortcut file on this site, or an iCloud link. Empty = not ready yet. */
  shortcutUrl: "shortcut/Schedule%20Doctor%20Visit.shortcut",
};
