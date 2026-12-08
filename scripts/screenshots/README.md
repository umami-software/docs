# Screenshots

The images in `public/images/docs` are captured from a local Umami instance with
Playwright. Umami runs on a database seeded with fixed demo data and the browser
clock is fixed, so the same run produces the same images every time. Each image
then changes only when the app or the shot changes.

Cloud screenshots in `public/images/cloud` are taken by hand, and so are a few
in `public/images/docs`: session replays, heatmaps, and the two-factor setup
and login steps. To see which shots are automated and why the rest aren't, run:

```bash
pnpm screenshots --list
```

## Update the screenshots

1. Start an empty Postgres database for the demo data. Don't use one you care
   about: the seed deletes and recreates its demo data, and it resets the
   `admin` password to `umami`.

   ```bash
   docker run -d --name umami-docs-db -p 5433:5432 \
     -e POSTGRES_USER=umami -e POSTGRES_PASSWORD=umami -e POSTGRES_DB=umami \
     postgres:15-alpine
   ```

2. In an [umami](https://github.com/umami-software/umami) checkout, create the
   tables and seed the demo data. The seed takes a few minutes.

   ```bash
   export DATABASE_URL=postgresql://umami:umami@localhost:5433/umami
   pnpm db:migrate
   pnpm db:seed:docs
   ```

3. Start Umami against that database. Leave `CLICKHOUSE_URL` and `REDIS_URL`
   unset, and set `TWO_FACTOR_ENCRYPTION_KEY` to any 64 hex characters so the
   two-factor settings render.

   ```bash
   TWO_FACTOR_ENCRYPTION_KEY=$(openssl rand -hex 32) APP_SECRET=docs pnpm dev -p 3000
   ```

4. In this repository, capture every automated shot, or only the ones you name.
   The first time, download the browser Playwright uses.

   ```bash
   pnpm exec playwright install chromium
   UMAMI_URL=http://localhost:3000 pnpm screenshots
   UMAMI_URL=http://localhost:3000 pnpm screenshots funnel-add funnel-steps
   ```

5. Review the changes with `git diff` or your Git client's image diff, then
   commit the images.

Notes:

- An image is rewritten only when more than 0.1% of its pixels change, so
  rendering noise doesn't show up as a change. To force a small change through,
  delete the image and capture it again.
- Set `SCREENSHOTS_DIR=/some/folder` to write the images somewhere else and
  compare them before you replace the ones in the repository.
- When a shot fails, the runner saves a screenshot of the page at the moment of
  failure to `umami-docs-screenshots` in the system temp folder and prints its
  path.
- After changing the seed, seed again before capturing. Most of the numbers on
  the images will change.

## Add or change a shot

Shots are defined in `scripts/screenshots/shots.mjs`, one entry per image, named
after the file. Each entry gives the page to open, the steps to take before
capturing, such as opening a dialog or filling a form, and what to crop. The
comment at the top of the file lists the options. The capture runner itself is
`scripts/screenshots/capture.mjs`.

Follow the conventions of the existing shots:

- Lists appear in table view.
- Forms are filled in with a realistic example rather than left empty.
- Dialogs and cards are cropped inside their rounded corners.
- Page shots end a little below the last content.
- Short, wide crops use a narrower window (`width`).
- Hover shots, like tooltips, need a window tall enough (`height`) that the crop
  doesn't scroll the element out from under the mouse.
- Settings that save as soon as they change must not change the database:
  answer the save request in the browser, as the `heatmap-edit` shot does.
