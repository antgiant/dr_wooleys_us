# Doctor Visits

A phone app (PWA) at https://dr.wooleys.us for scheduling doctor visits around a bus schedule.

1. Add each doctor once: specialty, name, usual office and phone, plus any other offices. **Add from a File** reads a file shared from the iPhone's Contacts app and lets you pick.
2. Tap **New Visit**, choose the specialty, and see the days and times the bus can get to that office. **Other Day or Time** takes any other appointment, and the email then asks the front desk if they are able to accommodate it. When they say yes, tap **Bus ride not confirmed** on the visit. A visit **At Home** can also be at any day and time, and stays out of that email.
3. Use **Change Office** when a visit is at a different location; the days and times follow the office.
4. Save the visit, send it to Apple Calendar with one tap, and tell the front desk.
5. The **Rx** tab keeps pharmacies and medicines: who takes each one, who prescribed it, when it can be refilled, and whether a refill is ordered, shipped or ready. Pharmacies don't let an app read this, so it is typed in, filled in from a picture of the bottle (read on the phone; the picture is not sent or kept), or added from a prepared file; a button opens the pharmacy's own website to check.

## Where the information is kept

On the device, in the browser's own storage. It can also be shared through a OneDrive folder: one person starts the list and shares the folder, the other joins with their own OneDrive account. Changes merge record by record, and an open app checks for new ones every minute. When one person has a doctor, visit or schedule open for editing, the other is told, and can ask to hear when it is free. Whoever finishes then gets a button that opens Messages with the text written. There is no server and nothing personal is in this repository.

## Rules it follows

- Each area has its own days and hours. The hours are read as the earliest and latest appointment times.
- Rides need notice (24 hours to begin with), so sooner times are not offered.
- Riders are ready an hour before the appointment.
- The app warns about holidays, because printed schedules do not mention them.

Schedules are edited in the app, under **Settings > Change Bus Schedule**: change the hours, enter special or new hours ahead of time, or add a schedule for another place and switch to it. They are kept and shared with everything else. The one the app starts with (effective 7/30/2026) is in [`js/schedule.js`](js/schedule.js).

## Working on it

Plain HTML, CSS and JavaScript with no build step. `npm test` runs the tests. To try it: `npx serve .`

Setting up the site, the calendar shortcut and the backups is in [SETUP.md](SETUP.md).
