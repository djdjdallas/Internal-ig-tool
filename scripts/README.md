# Instagram Hashtag Scraper — Clinchd Outreach Tool

Internal CLI tool to scrape Instagram hashtags and build a qualified outreach hit list of coaches with 5K–100K followers.

## Setup

### 1. Install Dependencies

```bash
npm install
```

### 2. Get Your Instagram Session Cookie

You need a session cookie from a logged-in Instagram account. Here's how:

1. Open **Chrome** and go to [instagram.com](https://www.instagram.com)
2. **Log in** to your Instagram account
3. **Right-click** anywhere on the page and select **Inspect** (or press `Ctrl+Shift+I` / `Cmd+Option+I`)
4. Click the **Application** tab in DevTools (you might need to click `>>` to find it)
5. In the left sidebar, expand **Cookies** → click **https://www.instagram.com**
6. Find the row where the **Name** column says `sessionid`
7. **Double-click** the **Value** cell to select the cookie value
8. **Copy** it (`Ctrl+C` / `Cmd+C`)

### 3. Save the Cookie

**Option A** — Pass it on first run:
```bash
npm run scrape -- --hashtags "highticketcoaching" --cookie "YOUR_SESSION_ID"
```
This saves it to `.scraper-config.json` automatically.

**Option B** — Create the config file manually:
```json
// .scraper-config.json (project root — already gitignored)
{
  "sessionid": "YOUR_SESSION_ID_HERE"
}
```

## Usage

### Basic usage
```bash
npm run scrape -- --hashtags "highticketcoaching,instagramcoach,coachingbusiness"
```

### All options
```bash
npm run scrape -- \
  --hashtags "highticketcoaching,instagramcoach,coachingbusiness,onlinecoachingbusiness,highticketcloser" \
  --count 100 \
  --output hitlist-custom-name.csv
```

| Flag | Description | Default |
|------|-------------|---------|
| `--hashtags` | Comma-separated hashtags (no # symbol) | **Required** |
| `--count` | Posts to scrape per hashtag | `100` |
| `--output` | Output CSV filename | `hitlist-YYYY-MM-DD.csv` |
| `--cookie` | Session cookie (first run only) | Read from config |

## Output CSV Columns

| Column | Description |
|--------|-------------|
| `name` | Display name of the Instagram account |
| `handle` | Instagram @handle |
| `followers` | Follower count (or "N/A" if unavailable) |
| `painSignal` | Auto-detected signal (see below) |
| `status` | Set to "Not Sent" — update in your outreach tracker |
| `sentDate` | Empty — fill in when you send the DM |
| `notes` | Empty — add your notes during outreach |
| `hashtag_source` | Which hashtag(s) this account was found in |

### Pain Signals

The script auto-detects these patterns from account bios and post captions:

| Signal | What It Means |
|--------|---------------|
| Uses "comment X" CTA | They use "comment [WORD]" style calls-to-action |
| Posts "check your DMs" | Bio mentions DMs or "check your DM" |
| Uses ManyChat | Bio mentions ManyChat or automation tools |
| Bio says "DM me [word]" | Bio has "DM me" followed by a keyword |
| High view count | Post had >10K likes/views |
| Other | No specific signal detected (still a valid lead) |

## Rate Limiting Advice

Instagram is aggressive about rate limiting scrapers. Follow these rules:

- **Run 2–3 hashtags at a time**, not 10+
- **Don't run more than once per day** from the same account
- **Keep --count at 100 or less** per hashtag
- If you get rate limited, the script waits 60s and retries once
- If your cookie expires, you'll get a clear error — just refresh it

### If you're rate limited

Wait at least 1 hour before running again. If it persists, wait 24 hours. Instagram sometimes temporarily restricts accounts that scrape too aggressively.

## Importing Into the Outreach Tracker

1. Run the scrape and locate the output CSV (path printed at the end)
2. Open your outreach tracker spreadsheet
3. Import the CSV (File → Import → Upload)
4. The columns match the tracker format — no manual mapping needed
5. Start working through the list, updating `status`, `sentDate`, and `notes` as you go

## Troubleshooting

| Problem | Solution |
|---------|----------|
| "Session cookie not found" | Follow the cookie setup steps above |
| "Session cookie expired" | Get a fresh cookie from Chrome DevTools |
| 0 results for a hashtag | Hashtag might be too niche or restricted by Instagram |
| Rate limited | Wait 1+ hours, reduce --count, use fewer hashtags |
| Script hangs | Instagram might be throttling — kill with Ctrl+C and retry later |
