# Doctor Visits

A phone app (PWA) at https://dr.wooleys.us for scheduling doctor visits around a bus schedule.

1. Add each doctor once: specialty, name, usual office and phone, plus any other offices.
2. Tap **Schedule a visit**, choose the specialty, and see the days and times the bus can get to that office.
3. Use **Change office** when a visit is at a different location; the days and times follow the office.
4. Save the visit, send it to Apple Calendar with one tap, and tell the front desk.

## Where the information is kept

On the device, in the browser's own storage. It can also be shared through a OneDrive folder: one person starts the list and shares the folder, the other joins with their own OneDrive account. Changes merge record by record, and an open app checks for new ones every minute. There is no server and nothing personal is in this repository.

## Rules it follows

From the transportation schedule effective 7/30/2026, in [`js/schedule.js`](js/schedule.js):

- Each area has its own days and hours. The hours are read as the earliest and latest appointment times.
- Rides need 24 hours' notice, so sooner times are not offered.
- Riders wait downstairs an hour before the appointment.
- The app warns about holidays, because the printed schedule does not mention them.

When a new schedule comes out, edit `js/schedule.js` and the table in `tests/app.test.js`.

## Working on it

Plain HTML, CSS and JavaScript with no build step. `npm test` runs the tests. To try it: `npx serve .`

Setting up the site, the calendar shortcut and the backups is in [SETUP.md](SETUP.md).
