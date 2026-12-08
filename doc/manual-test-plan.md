# Manual test plan

What the automated tests can't cover: the real Scryfall and GitHub APIs, the production CSP, and how
the pages actually look. Run it before a release, or after a batch of merges that touched one of the
areas below.

**Keep this file current.** A change that adds or alters something a user can see or do updates the
matching section here in the same PR. The "Last change" line of each section says what it was last
updated for, so a stale section is easy to spot.

Mark a step ✅ / ❌ as you go; for a ❌, note what you saw and open an issue.

## 0. Setup

Before clicking through anything, run the automated end-to-end tests (`pnpm run e2e` in `scryfix/`,
see [`e2e-tests.md`](e2e-tests.md)): they cover the main flows against fake APIs in seconds. This
plan is for what they cannot tell — that the **real** GitHub and Scryfall behave as expected.

You need:

- A GitHub account. The live site signs you in by code ("Device Flow sign-in" in section 4), so no
  token is needed there.
- For the token steps of section 4 only: a local build made without `VITE_CORS_RELAY_URL`, and a
  **classic** personal access token with the `public_repo` scope. A fine-grained token only works on
  repositories you own: fine for the repo owner, but it is not what an outside contributor can use.
- A few test files (anything will do, these are only examples):
  - `good.png` and `good.jpg` — ordinary card images, under 10 MB.
  - `IMG_0001.JPG` — a JPEG with an upper-case extension.
  - `big.png` — an image over 10 MB.
  - `fake.png` — a text file renamed to `.png`.
  - `photo.heic` or `drawing.svg` — an unsupported format.

Two places to test, and they are not equivalent:

| Where | How | Use it for |
|---|---|---|
| Local dev | `cd scryfix && pnpm install && pnpm dev` | Quick checks. **No CSP** — a blocked image or request won't show up here. |
| Production build | `pnpm run build && pnpm run preview`, or the deployed GitHub Pages site | Everything in this plan at least once. The CSP only applies here. |

On the production build, the console must show **no** "Refused to load…" CSP message on any page —
the policy allows only this site, `api.scryfall.com`, `api.github.com`, `raw.githubusercontent.com`
and Scryfall's image CDN (`embed.scryfall.com` was removed in #20).

Keep the browser console open throughout: a CSP violation or an uncaught error there is a ❌ even if
the page looks fine.

Every submission in section 4 opens a **real pull request** on `acatoire/scryfix`. Close each test PR
and delete its branch on your fork when you are done (section 7).

## 1. Card lookup

_Last change: collector numbers with special characters; clearer Scryfall error messages (#19)._

1. Open the app. The page shows "Look up a card to start reporting a data error on Scryfall." and a
   search box.
2. Search a card by name (e.g. `Lightning Bolt`). A list of matching cards appears; pick one. Its
   preview is shown.
3. Paste a Scryfall URL of an English printing (e.g. `https://scryfall.com/card/war/184/ajani-the-greathearted`).
   That exact printing is shown, no result list.
4. Paste a Scryfall URL with a language segment (e.g. `.../card/war/184/fr/...`). The French printing
   is shown.
5. Search for gibberish (`zzzzqqqq`). "No matching cards found." — no error, nothing in the console.
6. Search a very common word (`dragon`). The list is preceded by "Showing the first 175 of {N}
   matching cards — refine your search if yours isn't listed."
7. Look up a basic land (`Forest`) and pick any printing. After a few seconds the set-version
   dropdown holds several hundred printings, newest first, including sets from the 1990s (before
   this change it stopped at 175). Nothing in the console, no 429 in the network tab.
8. Click "Look up a different card". The search box is back.
9. Paste the URL of a printing whose collector number has a special character (e.g.
   `https://scryfall.com/card/10e/2★/angel-of-mercy`). The card is shown, and its language dropdown
   fills in (before #19 the language lookup for such a card silently found nothing).
10. Paste a Scryfall URL with a broken escape (`https://scryfall.com/card/afc/18%ZZ/x`). It is treated
    as a plain search (no match or an error message), and the console shows no uncaught exception.
11. In dev tools, block requests to `api.scryfall.com` and look up a card: "Could not reach Scryfall.
    Please try again." Unblock afterwards.
12. Click "Report an issue with this printing". The "Known reports for this card" screen opens
    (section 1b) and names the card, set and collector number at the top.

## 1b. Known reports and choice of wizard

_Last change: four more wizards in the choice — rules text, mana cost, rarity/price, duplicate entry._

1. For a card with no report: "Checking existing reports…" then "No existing reports for this card."
2. For a card that has an **open** report PR (use one of the open ones, or one you opened in
   section 4): it is listed as "Open PR", with its title, a working link and its type in brackets.
3. A report PR opened **today** (after the last daily snapshot) is listed too.
4. In the network tab, this screen makes at most: one `contents/reports/…` request, one `/pulls`
   request, and one `/pulls/{n}/files` per PR opened since the last snapshot — not one per open PR.
5. Block `api.github.com` in dev tools and look the card up again: open reports from the snapshot
   are still listed (or "Could not check existing reports — you can still continue." if the
   snapshot is unreachable too). "Start report" works either way.
6. "What kind of problem is it?" shows the eight wizards as radio cards, each with a title and a
   short explanation: Missing language version, Image shown in the wrong language, Printing missing
   from Scryfall, Wrong rules text, Wrong mana cost or color identity, Wrong rarity or price,
   Duplicate entry, Other data error (always last). The first is selected; tapping anywhere on a card selects it
   and highlights it. Check it on a phone-width window too: the cards stack and the text wraps.
7. "Back" returns to the card lookup. "Start report" opens the chosen wizard.
8. Tick "Also search this card on Mythic Tools": a link "Search {card} on Mythic Tools" appears. It
   opens `mythic.tools/cards/search` in a new tab with the card name already searched. Try a card
   whose name has special characters (Fire // Ice). Unticking removes the link.
9. On an open report, click "👍 Still present". Not connected: the GitHub connect form shows; once
   connected, a comment box and "Send confirmation" replace it. "Cancel" closes it again.
10. Send with an empty comment: the row turns to "thanks for confirming!", and the PR on GitHub has
    your 👍 reaction and **no** new comment. Do it again on another report with a comment: the PR
    gets the 👍 and exactly one comment — also when you double-click "Send confirmation" (the button
    reads "Sending…" and is disabled meanwhile).
11. With two open reports listed: type a comment under the first, then click "👍 Still present" on
    the second — its comment box is empty.
12. Expired token: in dev tools, replace the `scryfix.github.pat` session-storage value with junk,
    then send a confirmation. You get "GitHub no longer accepts this token…" and the connect form
    comes back; after connecting again, the comment you typed is still there and sending works.
13. Merged reports show no "👍 Still present" button.



## 2. Wizard steps

_Last change: every choice in a wizard is a radio button — the languages as a grid of short buttons._

Wizard: "Missing language version", 5 steps.

1. **Language** — the languages are radio buttons laid out as a grid (several per row, fewer on a
   phone), none selected and "Next" disabled until one is picked. Pick one. A preview of that language's printing appears next to the form
   (or "No image found on Scryfall for this language…"). "Next" works.
2. **Fix files (required)** — with nothing added, "Next" is disabled.
3. The hint under the upload row reads "PNG, JPEG, GIF, WebP or AVIF, up to 10.0 MB each."
4. Upload `good.png`. It appears in the list with a thumbnail and its name. "Next" is enabled.
5. Upload `big.png`. It is **not** added; a red message names the file, its size and the 10 MB limit.
6. Upload `fake.png`. Not added; the message says it is not a supported image.
7. Upload the HEIC or SVG file (you may need to switch the file picker to "All files"). Not added,
   same message.
8. Select `good.jpg` and `fake.png` together in one go. `good.jpg` is added, `fake.png` is listed as
   rejected.
9. Upload a valid file again. The rejection messages from the previous attempt are gone.
10. Paste an `https://` link in the URL field and click "Add link" (or press Enter). It appears in
    the list as a link.
11. Type `see the forum`, then `example.com/page`, then `javascript:alert(1)` and click "Add link"
    each time. None is added; "Enter a full link, starting with https:// or http://." is shown, your
    text stays in the field, and the message goes away as soon as you edit it.
12. Add the same valid link a second time. The list still shows it once.
13. "Remove" on an item removes it.
14. Remove everything. The box "I don't have this yet — submit as incomplete…" is visible; tick it:
    "Next" is enabled. Now add `good.png`: the box **disappears**. Remove the file: the box is back
    and **unticked**, "Next" is disabled. Add `good.png` and `IMG_0001.JPG` again before going on.
15. **Evidence (optional)** — "Next" is enabled with nothing added. Add one image.
16. **External references** — add two links, remove one. Invalid text and duplicates behave as in
    steps 11–12.
17. **Description** — type a few words. The last step's button reads "Review".
18. "Back" from any step returns to the previous one with its answers intact. "Cancel" on step 1
    returns to the card lookup.

## 2a. Taking a photo (on a phone)

_Last change: first version — a photo page with shooting tips, a card outline, a spirit level, and
cropping from four adjustable corners with perspective correction._

Needs a real phone on the live site: the camera and the motion sensor only work over HTTPS, and a
desktop has no level. Do it once on Android (Chrome) and once on iPhone (Safari) — they take the
photo by two different means. Have a real card and its sleeve at hand.

1. On an image step (fix files or evidence), tap "Take a photo". A dark full-screen page opens with
   five tips (bare card on a plain background, light without flash, phone flat, fill the frame,
   stand or rig) and two buttons: "Open the camera" and "Use my camera app instead".
2. Tap "Open the camera". iPhone asks for "Motion & Orientation" access, then both phones ask for
   the camera: allow both. The **rear** camera's picture appears with a dashed card-shaped outline.
3. Tilt the phone: the bubble moves away from the centre and the text reads "Tilt the phone until it
   is flat", in orange. Hold it flat above the card: the bubble centres and it turns green, "Flat —
   hold still". It does not block the shot — it only tells.
4. Fill the outline with the card and tap "Take the photo". The corner editor opens on the photo.
5. **Automatic proposal** — on a plain table that contrasts with the card: "The card was found…",
   and the four circles sit on the card's four corners. Repeat with the card on a surface of its own
   border colour, or on a patterned cloth: either the corners are still right, or the message reads
   "The card could not be found automatically…" with a card-shaped rectangle in the middle. A
   proposal that is confidently *wrong* (corners on something else) is worth an issue, with the photo.
6. **Dragging** — drag a circle with a finger: it follows, the outline follows, the page does not
   scroll or zoom, and the circle cannot leave the photo. The dragged corner becomes the selected one
   (purple), and the magnified view next to the arrows shows what is under it.
7. **Arrows** — pick a corner in the "Corner" list (or tap its circle). Tap an arrow: the corner
   moves by a hair, visible in the magnified view; hold the arrow: it keeps moving, and stops the
   moment you let go. Put each corner exactly on the card's corner using the crosshair.
8. Shoot the card on purpose from an angle (phone tipped ~20°), set the corners, tap "Crop and
   straighten" ("Straightening…" shows for a moment). The result is the card alone, upright and
   rectangular, with its text as sharp as in the original photo. "Adjust the corners" returns to the
   editor with the same photo; "Retake" to the live picture.
9. Cross two corners over (drag top-left past top-right) and tap "Crop and straighten": a message
   asks for a simple four-sided shape, nothing else happens.
10. "Keep the whole photo" skips the crop and shows the photo as shot.
11. "Use this photo": back in the wizard, the photo is in the list (`photo-YYYYMMDD-HHMMSS-cropped.jpg`,
    or without `-cropped` when kept whole) with its thumbnail, no rejection message, and the camera
    indicator of the phone is off.
12. Resolution — submit or download the zip and check the file's dimensions. Kept whole on
    Android/Chrome: the sensor's full still size (e.g. 4000×3000 or more); on iPhone: the video size
    (typically 1920×1080 or 3840×2160). Cropped: about the card's size in the photo, never more than
    4096 px on the long side. Under 10 MB in every case.
13. Refuse the camera when asked (or revoke it in the site settings and retry): a message says the
    browser was not allowed, and "Use my camera app instead" still works — it opens the phone's
    camera, and the photo taken there opens in the same corner editor ("Retake" then returns to the
    tips).
14. Refuse the motion sensor (iPhone): the camera still opens, with "No level on this device — keep
    the phone parallel to the card." instead of the bubble.
15. "Close" (top right) at any stage returns to the wizard with nothing added, and the camera
    indicator goes off.
16. Rotate the phone to landscape during the live view and in the corner editor: both stay usable.
17. On a desktop with a webcam, "Take a photo" also works (no level; corners move with the mouse and
    with the keyboard arrows when a circle has focus). On a browser without camera access the button
    is not shown at all.

## 2b. The other wizards

_Last change: items 8–11, the rules text, mana cost, rarity/price and duplicate-entry wizards; every
choice is a list of radio buttons, no dropdowns left in the wizards._

Section 2 covers "Missing language version". Run each of the others once, up to the
review screen, and check `report.json` there.

1. **Image shown in the wrong language** — two language questions, then the same upload, evidence,
   links and description steps as section 2. In `report.json`, `details` holds `shown_as_language`
   and `should_be_language`.
2. **Other data error** — pick a category (Type line, Card name, Artist, Legality, Other — the
   kinds that have their own wizard are no longer listed), and the description is **required**
   ("Next" disabled while it is empty). `details.category_hint` holds the category.
3. **Printing missing from Scryfall**, set code step:
   - type `zzzzz` and click "Verify set": "Scryfall has no set with code "zzzzz"." and "Next" stays
     disabled;
   - block `api.scryfall.com` in dev tools and verify `woe`: the message says Scryfall could not be
     reached — **not** that the set doesn't exist. Unblock;
   - verify ` WOE `: "Found set: Wilds of Eldraine", "Next" enabled;
   - edit the code after verifying: "Next" is disabled again until you re-verify.
4. Same wizard, collector number `#0287/350`, a language, a photo. On the review screen:
   `unlisted.is_unlisted` is `true`, `unlisted.set_code` is `woe`, `unlisted.collector_number_hash`
   is 8 hex digits, and `details.collector_number` is what you typed, trimmed.
5. Redo step 4 for the same card and language with the number written `287`. The
   `collector_number_hash` is **identical** — both reports would land in the same folder.
6. Submit one of them (section 4). The PR's files are under
   `reports/_unlisted/woe/{that hash}/`, and the `validate` check is green.
7. Start the same wizard again for the same set: after "Verify set", the open PR from step 6 is
   listed under "Existing unlisted reports for this set".
8. **Wrong rules text** — pick which text (Oracle, printed, flavor). "What does Scryfall show?" and
   "What should it say?" are both **required** ("Next" disabled while empty); evidence, links and
   description are optional, and there is **no** upload of a fix image. In `report.json`, `details`
   holds `text_field`, `shown_text` and `correct_text`, trimmed, and `fix_files` is empty. Submit
   it (section 4): the PR holds only the `.json` (plus any evidence image), and `validate` is green.
9. **Wrong mana cost or color identity** — pick what is wrong; the two value fields show
   `{2}{U}`-style examples and are both required. `details` holds `field`, `shown_value`,
   `correct_value`.
10. **Wrong rarity or price** — the explanation says prices come from the stores; same shape as
    item 9 (`field` is Rarity, a price, or Store link).
11. **Duplicate entry** — "The other entry…" is **required**; paste a Scryfall link or `AFC #183`.
    Then "Which entry is the right one?". `details` holds `duplicate_of` and `entry_to_keep`.

## 3. Review screen and zip download

_Last change: the full-size preview is a proper dialog — Escape, Close button, focus (#20)._

1. The review screen lists every step with its answer. Uploaded images show as thumbnails; clicking
   one opens it full size. Close it three ways, reopening in between: click anywhere, press Escape,
   and the "Close" button. With the keyboard only: Tab to a thumbnail, Enter opens it, Escape closes
   it, and focus is back on that thumbnail.
2. A pasted link in "Fix files" or "Evidence" is shown as a clickable **link**, not as a broken image.
3. Open "View report.json". In `fix_files`, the uploaded files are named `{report_id}_fix_1.png`,
   `{report_id}_fix_2.jpg` — lower-case, and `.jpg` for `IMG_0001.JPG`.
4. Click "Download report (.zip)". The zip contains `report.json` and each uploaded image under the
   names listed in the json. The images open.
5. Go through the wizard once more ticking "submit as incomplete" on the fix step. The review screen
   shows the "Incomplete report" banner and "Not provided — marked incomplete"; `report.json` has
   `"incomplete": true` and `"missing": ["fix_files"]`.

## 4. Submitting to GitHub

_Last change: the live site now signs in by code — steps 1–3 and 7 (token form) only apply to a local
build without the relay; on the live site, connect through "Device Flow sign-in" below instead._

1. On the review screen, paste a wrong token and click "Connect GitHub". An error is shown, nothing
   is submitted.
2. The hint under the field asks for a **classic** token with the `public_repo` scope.
   Paste your real token with a space before and after it. "Connected as {your login}." appears,
   and so does "Submit as GitHub PR".
   - Click "Disconnect": the token field is back and "Submit as GitHub PR" is gone. Connect again.
   - Session restore can't be seen here (a reload restarts the wizard), but check it doesn't break
     anything: reload the page, redo the wizard up to the review screen in the **same tab** — you
     are connected automatically, without pasting the token. In a new tab, the field is shown.
3. Click "Submit as GitHub PR" for a report with at least two uploaded images. After a few seconds:
   "Submitted! View the pull request."
4. Open the pull request. Check:
   - title: `[missing_image_language] {Card name} ({SET} #{number})`;
   - body: card line, Scryfall link, description, evidence/fix links, external references, report id;
   - **exactly one commit**, "Add report {id} for {card name}";
   - files: `reports/{set}/{number}/{report_id}.json` plus one file per uploaded image, in that same
     folder, and nothing else;
   - the images render in GitHub's diff view.
5. On your fork, the branch is named after the report id.
6. Submit an **incomplete** report (no fix file). The PR body carries the "⚠️ Incomplete report" line.
7. Under-scoped token: connect with a token that cannot write (e.g. a classic token with no scope
   ticked). "Submit as GitHub PR" fails **within a second or
   two** with GitHub's error message — not after a five-second wait.
8. First-time fork: from an account that has never forked the repo, submit a report. It should
   succeed without a manual retry (the app waits for the fork to be ready).
9. Retry after a failure: start a submit, cut the network (browser dev tools → offline) before it
   finishes, wait for the error, go back online and click "Submit as GitHub PR" again. It succeeds,
   and the PR still has exactly one commit. "Error details" under the error never shows your token.

### Device Flow sign-in

_Last change: the button says what connecting is for, and a box under it explains what the access
covers (step 1)._

This is what the live site shows. A local build only does the same when made with
`VITE_CORS_RELAY_URL` (see `relay/README.md`) — and the relay only answers the live site's origin,
so test this subsection on the live site.

1. The review screen shows a large "Connect GitHub to publish this report" button instead of the
   token field, and under it a box explaining what the access covers (sign-in on github.com, kept in
   this tab only, public repositories only, link to withdraw it). The "Settings → Applications" link
   opens GitHub's list of authorized apps. On a card's known report, "👍 I have this problem too"
   shows the same box with the button "Connect GitHub to confirm this report". Click the button: a
   code (`XXXX-XXXX`) and a link to `https://github.com/login/device` appear.
2. Open the link, enter the code, authorize the app. Back on Scryfix, within a few seconds:
   "Connected as {you}". The authorization page on GitHub named **Scryfix's** OAuth App and asked
   for access to public repositories only.
3. Reload the page and come back to a review screen: still connected, no new code asked.
4. Start a sign-in and click "Cancel": the code disappears, no error is shown, and in the network
   tab the requests to the relay stop.
5. Start a sign-in, then click "Start a new report": requests to the relay stop too.
6. Start a sign-in, go offline for ~10 seconds, go back online, then authorize on GitHub: the
   sign-in still completes.
7. Start a sign-in and click "Cancel" on GitHub's authorization page: "Sign-in was denied on
   GitHub." and the button is back.
8. In the production build's console: no CSP violation when the relay is called.
9. Relay, from a terminal — each must be refused and none may reach GitHub with your values:
   a POST to `/login/device/code` without an `Origin` header (403); with the right `Origin` and a
   body `client_id=other&scope=repo` (answers, but GitHub's authorization page for the returned
   code still shows Scryfix's app and public-repository access); a POST to any other path (404).
10. Relay rate limit, from a terminal: send 40 POSTs to `/login/device/code` with the right `Origin`
    within a few seconds — the last ones answer 429 (`rate_limited`). A minute later a sign-in on the
    site works again.

### Multi-card reports

_Last change: first version — several cards in one pull request (PR #9)._

Use two or three cards with the same problem (e.g. the same card missing its image in several sets).

1. Finish the wizard for the first card. On the review screen, click "Add another card to this
   report": you are back on the card lookup, under "Multi-card report: 1 card queued…".
2. Look up the second card. Its known reports are checked like for any card, but the kind of
   problem is not asked again ("Same kind of problem as the other cards of this report: …",
   button "Continue"). "Back" returns to the lookup and the first card is still queued.
3. In the wizard, the description and the external links are already filled with the first card's;
   the language, fix files and evidence are empty.
4. The review screen says "Multi-card report: 1 other card queued (…) — all submitted together in
   one pull request." Add a third card the same way, or submit.
5. Submit. One PR is opened: its title is "[type] N cards: name, name…", its body has one section
   per card, it has **one commit**, and its files sit in one `reports/{set}/{number}/` folder per
   card. The `validate` check is green.
6. While the submission is running, "Add another card to this report" is disabled.
7. Look any of the cards up again — including the second or third, right away and again after the
   next daily snapshot: the PR is listed as "Open PR" for each of them.
8. On the stats dashboard the PR is one row: the first card, followed by "+ N more cards".
9. Start a batch, queue one card, then "Discard queued cards": the page is back to a plain lookup,
   and the next card asks for the kind of problem again.
10. "Download report (.zip)" on a batch only contains the card on screen — known limitation.

### Anti-spam gates

_Last change: first version — minimum wizard duration, minimum delay between two reports (PR #5)._

10. Go through the wizard as fast as you can (under a minute from "Report an issue with this
    printing") and submit. "That was quick! … you can submit in {N}s." is shown, with no "Error
    details" under it, and no PR is opened. Wait out the time and submit again: it goes through.
11. Right after that successful submit, click "Start a new report", take more than a minute over the
    wizard, and submit within five minutes of the first. "You've just submitted a report — please
    wait {N}m before sending another." No PR is opened. The wait shown is never more than 5m.
12. Same as step 11 but in another browser (or after clearing site data), signed in with the same
    account: still blocked — the delay is also read from your PRs on GitHub.
13. Open an ordinary code PR on the repo with the same account, then submit a report: **not**
    blocked — only report PRs count.

## 5. Report-PR validation and other workflows (CI)

_Last change: workflow triggers narrowed (#21)._

On each PR opened in section 4, the "Validate report PR" workflow runs (job `validate`).

1. A normal report PR from the app: the `validate` check is green.
2. An incomplete report PR from the app: green.
3. A PR that touches no file under `reports/` (any code PR): the check passes quickly without
   validating anything.
4. Break a report on purpose — on one of your test branches, edit through GitHub's web UI and push
   one change at a time; each one must turn the check **red**, with an annotation naming the file:
   - rename an image so it no longer matches a `value` in the json;
   - add an extra file to the report folder that the json doesn't list;
   - replace an image with a text file of the same name;
   - change `card.set` in the json so it no longer matches the folder;
   - delete a required field from the json (e.g. `created_at`) — keep this one broken for
     section 6, step 3;
   - add a file outside `reports/` (e.g. edit `README.md`) in the same PR.
5. Undo the change: the check goes back to green.

6. Workflow triggers (#21) — in the Actions tab:
   - a PR from a branch of this repo runs "Tests" **once**, not twice;
   - merging a PR that only touches `reports/`, `stats/` or `doc/` does **not** start "Deploy to GitHub
     Pages"; merging one that touches `scryfix/` does.

Full list of rules: [`report-pr-validation.md`](report-pr-validation.md).

## 6. Stats dashboard and report view

_Last change: snapshot data moved to the `stats` branch (#21)._

With at least one complete and one incomplete test PR open from section 4:

1. Open "Stats dashboard". "Open reports" lists the report PRs — and **only** those: ordinary code
   PRs open on the repo are not in the table.
2. The complete report shows the "Ready for review" status, the incomplete one "Needs completion".
3. The PR whose `report.json` lost a required field in section 5 shows "Unreadable report"
   instead of a card name, and the page does not crash.
4. Each row's three links work: the PR on GitHub, the report in the app, the report folder on the
   contributor's branch.
5. "View in app" on a report from a **fork** (any PR from section 4) loads the report: card details,
   description, fix images, evidence, external references. Images are displayed, not broken — check
   this one on the production build.
6. In the report view URL, change the `path` parameter to a file that is not a report (e.g. a
   `package.json`). "This file is not a valid Scryfix report." is shown, nothing else is rendered.
7. Open `#/report` with no parameters. "Missing report location — this link is malformed."
8. "History" shows the charts (open PRs, images stored, repo size) with one point per day.
9. Open the browser's network tab and reload the dashboard. Count the requests to `api.github.com`:
   **one** (`/pulls`), plus one `/pulls/{n}/files` per PR opened since the last daily snapshot — a
   test PR opened today counts, the older ones don't. `open-reports.json` is fetched from
   `raw.githubusercontent.com`.
10. Run the "Stats Snapshot" workflow by hand (Actions → Stats Snapshot → Run workflow). When it has
    pushed, `open-reports.json` on the **`stats` branch** lists your test PRs with their `report_path` and `report_paths` (every report of a multi-card PR), and a
    reload of the dashboard makes exactly one `api.github.com` request.
    The run adds one commit to the `stats` branch and **none to `main`** (#21).
11. Rate-limit fallback: in dev tools, block requests to `api.github.com` (network request
    blocking) and reload. The table still shows the reports from the snapshot, under a notice
    "GitHub isn't answering live requests right now — showing the list as of {date}…". A report
    opened after the snapshot is missing, as the notice says.
12. Really exhausting the limit (60 reloads within an hour before this change, far more now) should
    give the same fallback; if the snapshot file is also unreachable, the message is "GitHub's
    hourly limit for anonymous requests has been reached from your network…".

## 7. Cleanup

1. Close every test pull request you opened (don't merge them).
2. Delete the matching branches on your fork.
3. Revoke the personal access token if it was created only for this run.
