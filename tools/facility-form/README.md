# The facility form

A web page where a facility keeps its own bus schedule up to date. It is a Google Apps Script, so it costs nothing and needs no server.
It can only change one public file, which the app reads. It never sees anything about a family.

## Set it up once

1. On GitHub, make a **public** repository for the schedules, for example `bus-schedules`, and put a copy of `data/facilities.json` in it as `facilities.json`.
2. On GitHub, go to Settings > Developer settings > Fine-grained tokens. Make a token for **only that repository**, with **Contents: Read and write** and nothing else.
3. In Google Drive, make a new spreadsheet. Open Extensions > Apps Script. Add the three files from this folder: `Code.gs`, `Checks.gs` and `Form.html`.
4. In Apps Script, open Project Settings > Script Properties and add `GITHUB_TOKEN` (the token) and `REPO` (for example `antgiant/bus-schedules`).
5. Choose the function `setUp` and tap Run. Allow what it asks.
6. Tap Deploy > New deployment > Web app. Run as **Me**, access **Anyone**. The address it gives is the form.
7. In `js/config.js`, set `facilitiesUrl` to `https://raw.githubusercontent.com/<owner>/<repository>/main/facilities.json`.

## For each facility

Call the number on the facility's own website and ask which work email may confirm changes. Put it in the sheet's Facilities tab with the facility's id.
Write `yes` under Paused to stop a facility's changes.

## What happens to a change

It is checked (`Checks.gs`), and the facility's work address gets an email with a Confirm button. Until the script property `REVIEW_ALL` is `no`,
each confirmed change also waits for the owner. After that only unusual ones do. Every published change can be taken back for 7 days from a link in the email.
A new facility is added to `facilities.json` by hand.
