#!/usr/bin/env node

/**
 * scrape-hitlist.js
 *
 * Internal CLI tool for Clinchd (clinchd.io).
 * Scrapes Instagram hashtags to build a qualified outreach hit list
 * of coaches with 5K–100K followers who are actively doing DM-based lead gen.
 *
 * Usage:
 *   npm run scrape -- --hashtags "highticketcoaching,instagramcoach" --count 100
 *
 * Output:
 *   A CSV file (hitlist-YYYY-MM-DD.csv) ready to import into the outreach tracker.
 */

const fs = require("fs");
const path = require("path");
const { program } = require("commander");
const { createObjectCsvWriter } = require("csv-writer");
const instatouch = require("instatouch");

// ─── Constants ──────────────────────────────────────────────────────────────────

const CONFIG_PATH = path.resolve(__dirname, "..", ".scraper-config.json");
const MIN_FOLLOWERS = 5_000;
const MAX_FOLLOWERS = 100_000;
const RATE_LIMIT_WAIT_MS = 60_000; // 60 seconds wait on rate limit
const MIN_DELAY_MS = 3_000; // minimum delay between hashtag scrapes
const MAX_DELAY_MS = 5_000; // maximum delay between hashtag scrapes

// ─── CLI Setup ──────────────────────────────────────────────────────────────────

program
  .name("scrape-hitlist")
  .description("Scrape Instagram hashtags to build a qualified coach outreach list")
  .requiredOption(
    "--hashtags <tags>",
    "Comma-separated list of hashtags to scrape (no # symbol)"
  )
  .option("--count <number>", "Number of posts to scrape per hashtag", "100")
  .option(
    "--output <filename>",
    "Output CSV filename",
    `hitlist-${new Date().toISOString().slice(0, 10)}.csv`
  )
  .parse(process.argv);

const opts = program.opts();

// ─── Session Cookie Management ──────────────────────────────────────────────────

/**
 * Prints step-by-step instructions for obtaining the Instagram session cookie
 * from Chrome DevTools. Only shown on first run when no config exists.
 */
function printCookieInstructions() {
  console.log(`
╔══════════════════════════════════════════════════════════════════╗
║           Instagram Session Cookie Setup (One-Time)             ║
╠══════════════════════════════════════════════════════════════════╣
║                                                                  ║
║  1. Open Chrome and go to https://www.instagram.com              ║
║  2. Log in to your Instagram account                             ║
║  3. Open DevTools: Right-click > Inspect (or Ctrl+Shift+I)      ║
║  4. Go to the "Application" tab (you may need to click >>)      ║
║  5. In the left sidebar, expand "Cookies"                        ║
║  6. Click on "https://www.instagram.com"                         ║
║  7. Find the cookie named "sessionid"                            ║
║  8. Double-click the Value column to select it                   ║
║  9. Copy the value (Ctrl+C)                                     ║
║                                                                  ║
║  Then run this script again with:                                ║
║    npm run scrape -- --hashtags "your,tags" --cookie "PASTE_IT"  ║
║                                                                  ║
║  Or create .scraper-config.json at the project root with:        ║
║    { "sessionid": "YOUR_SESSION_ID_HERE" }                       ║
║                                                                  ║
╚══════════════════════════════════════════════════════════════════╝
`);
}

/**
 * Loads the Instagram session cookie from .scraper-config.json.
 * If the file doesn't exist, prints setup instructions and exits.
 * Accepts an optional --cookie CLI override for first-time setup.
 */
function loadSessionCookie() {
  // Check for --cookie arg (first-time setup shortcut)
  const cookieArgIndex = process.argv.indexOf("--cookie");
  if (cookieArgIndex !== -1 && process.argv[cookieArgIndex + 1]) {
    const sessionid = process.argv[cookieArgIndex + 1];
    // Save it for future runs
    fs.writeFileSync(CONFIG_PATH, JSON.stringify({ sessionid }, null, 2));
    console.log("[OK] Session cookie saved to .scraper-config.json for future runs.\n");
    return sessionid;
  }

  // Try loading from config file
  if (!fs.existsSync(CONFIG_PATH)) {
    printCookieInstructions();
    process.exit(1);
  }

  try {
    const config = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf-8"));
    if (!config.sessionid) {
      console.error('[ERROR] .scraper-config.json exists but has no "sessionid" field.');
      printCookieInstructions();
      process.exit(1);
    }
    console.log("[OK] Session cookie loaded from .scraper-config.json\n");
    return config.sessionid;
  } catch (err) {
    console.error("[ERROR] Could not parse .scraper-config.json:", err.message);
    process.exit(1);
  }
}

// ─── Utility Helpers ────────────────────────────────────────────────────────────

/** Returns a random integer between min and max (inclusive). */
function randomDelay(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

/** Sleep for a given number of milliseconds. */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Simple progress bar that prints inline in the terminal. */
function printProgress(current, total, label) {
  const pct = Math.round((current / total) * 100);
  const bar = "█".repeat(Math.round(pct / 5)) + "░".repeat(20 - Math.round(pct / 5));
  process.stdout.write(`\r  [${bar}] ${pct}% — ${label}`);
}

// ─── Pain Signal Detection ──────────────────────────────────────────────────────

/**
 * Analyses an account's bio text (and optionally post captions) to detect
 * which "pain signal" applies — i.e., evidence they're doing manual DM outreach
 * that Clinchd could automate.
 *
 * Returns an array of matched pain signals (could be multiple per account).
 */
function detectPainSignals(bio, postCaptions = [], likeCount = 0) {
  const signals = [];
  const bioLower = (bio || "").toLowerCase();
  const allText = [bioLower, ...postCaptions.map((c) => (c || "").toLowerCase())].join(
    " "
  );

  // "Uses 'comment X' CTA" — bio or recent post contains "comment [word]"
  if (/comment\s+\w+/i.test(allText)) {
    signals.push('Uses "comment X" CTA');
  }

  // "Posts 'check your DMs'" — bio contains "DM" or "check your dm"
  if (/check\s*(your)?\s*dm/i.test(bioLower) || /\bdm\b/i.test(bioLower)) {
    signals.push('Posts "check your DMs"');
  }

  // "Uses ManyChat" — bio contains "manychat" or "automation"
  if (/manychat/i.test(bioLower) || /automation/i.test(bioLower)) {
    signals.push("Uses ManyChat");
  }

  // "Bio says 'DM me [word]'" — bio contains "DM me" followed by a word
  if (/dm\s+me\s+\w+/i.test(bioLower)) {
    signals.push('Bio says "DM me [word]"');
  }

  // "High view count" — flag if post had >10K likes/views
  if (likeCount > 10_000) {
    signals.push("High view count");
  }

  // Fallback if nothing else matched
  if (signals.length === 0) {
    signals.push("Other");
  }

  return signals;
}

// ─── Scraping Logic ─────────────────────────────────────────────────────────────

/**
 * Scrapes posts from a single hashtag using instatouch.
 * Retries once after a 60-second wait if rate-limited.
 */
async function scrapeHashtag(hashtag, count, sessionid) {
  const options = {
    count,
    mediaType: "all",
    sessionid,
  };

  try {
    const result = await instatouch.hashtag(hashtag, options);
    return result.collector || [];
  } catch (err) {
    const errMsg = (err.message || "").toLowerCase();

    // Check for expired cookie
    if (
      errMsg.includes("login") ||
      errMsg.includes("401") ||
      errMsg.includes("checkpoint")
    ) {
      console.error(
        "\n\n[ERROR] Session cookie appears to be expired or invalid."
      );
      console.error("Please refresh your Instagram session cookie:\n");
      console.error("  1. Open Chrome and go to instagram.com");
      console.error("  2. Make sure you're logged in");
      console.error('  3. Open DevTools > Application > Cookies > sessionid');
      console.error("  4. Copy the new value");
      console.error(
        '  5. Update .scraper-config.json or run with --cookie "NEW_VALUE"\n'
      );
      process.exit(1);
    }

    // Rate limit — wait and retry once
    if (
      errMsg.includes("rate") ||
      errMsg.includes("429") ||
      errMsg.includes("throttle")
    ) {
      console.warn(
        `\n  [WARN] Rate limited on #${hashtag}. Waiting 60 seconds before retry...`
      );
      await sleep(RATE_LIMIT_WAIT_MS);
      try {
        const retryResult = await instatouch.hashtag(hashtag, options);
        return retryResult.collector || [];
      } catch (retryErr) {
        console.warn(
          `  [WARN] Retry failed for #${hashtag}: ${retryErr.message}. Skipping.`
        );
        return [];
      }
    }

    // Other errors — warn and continue
    console.warn(`\n  [WARN] Error scraping #${hashtag}: ${err.message}. Skipping.`);
    return [];
  }
}

// ─── Account Filtering ─────────────────────────────────────────────────────────

/**
 * Filters and deduplicates scraped accounts.
 * Returns { qualified, stats } where stats tracks why accounts were filtered.
 */
function filterAccounts(allPosts) {
  const stats = {
    totalScraped: allPosts.length,
    duplicatesRemoved: 0,
    noUsername: 0,
    noBio: 0,
    brandFiltered: 0,
    tooFewFollowers: 0,
    tooManyFollowers: 0,
    noFollowerData: 0,
  };

  // Group posts by account handle for deduplication
  // Each entry tracks the account info plus which hashtags they appeared in
  const accountMap = new Map();

  for (const post of allPosts) {
    const handle = post.owner_username || post.owner_id || null;
    if (!handle) {
      stats.noUsername++;
      continue;
    }

    if (accountMap.has(handle)) {
      // Already seen — just add the hashtag source
      const existing = accountMap.get(handle);
      if (post._hashtagSource && !existing.hashtags.includes(post._hashtagSource)) {
        existing.hashtags.push(post._hashtagSource);
      }
      // Keep the highest like count across posts
      existing.maxLikes = Math.max(existing.maxLikes, post.likes || 0);
      // Collect post captions for pain signal detection
      if (post.text || post.description) {
        existing.captions.push(post.text || post.description);
      }
      stats.duplicatesRemoved++;
    } else {
      accountMap.set(handle, {
        handle,
        name: post.owner_name || post.full_name || handle,
        bio: post.biography || post.owner_biography || "",
        followers: post.follower_count || post.owner_follower_count || null,
        hashtags: post._hashtagSource ? [post._hashtagSource] : [],
        maxLikes: post.likes || 0,
        captions: post.text || post.description ? [post.text || post.description] : [],
      });
    }
  }

  // Now filter the deduplicated accounts
  const qualified = [];

  for (const [, account] of accountMap) {
    const bio = (account.bio || "").trim();

    // Skip accounts with no bio (likely spam/inactive)
    if (!bio) {
      stats.noBio++;
      continue;
    }

    // Skip brand accounts
    const bioLower = bio.toLowerCase();
    if (bioLower.includes("official") || bioLower.includes("brand")) {
      stats.brandFiltered++;
      continue;
    }

    // Filter by follower count (5K–100K)
    if (account.followers === null || account.followers === undefined) {
      // If instatouch doesn't return follower data for hashtag posts,
      // we keep the account but flag it — follower count can be checked manually
      stats.noFollowerData++;
      // Still include them — better to have false positives than miss leads
    } else if (account.followers < MIN_FOLLOWERS) {
      stats.tooFewFollowers++;
      continue;
    } else if (account.followers > MAX_FOLLOWERS) {
      stats.tooManyFollowers++;
      continue;
    }

    // Detect pain signals from bio + post captions
    const painSignals = detectPainSignals(bio, account.captions, account.maxLikes);

    qualified.push({
      name: account.name,
      handle: `@${account.handle}`,
      followers: account.followers || "N/A",
      painSignal: painSignals.join("; "),
      status: "Not Sent",
      sentDate: "",
      notes: "",
      hashtag_source: account.hashtags.join(", "),
    });
  }

  return { qualified, stats };
}

// ─── CSV Output ─────────────────────────────────────────────────────────────────

/**
 * Writes the qualified accounts to a CSV file matching the outreach tracker format.
 */
async function writeCsv(accounts, outputPath) {
  const csvWriter = createObjectCsvWriter({
    path: outputPath,
    header: [
      { id: "name", title: "name" },
      { id: "handle", title: "handle" },
      { id: "followers", title: "followers" },
      { id: "painSignal", title: "painSignal" },
      { id: "status", title: "status" },
      { id: "sentDate", title: "sentDate" },
      { id: "notes", title: "notes" },
      { id: "hashtag_source", title: "hashtag_source" },
    ],
  });

  await csvWriter.writeRecords(accounts);
}

// ─── Final Summary ──────────────────────────────────────────────────────────────

/**
 * Prints a clean summary of the scrape run to the terminal.
 */
function printSummary(stats, qualified, outputPath) {
  // Count pain signal breakdown
  const painBreakdown = {};
  for (const account of qualified) {
    const signals = account.painSignal.split("; ");
    for (const signal of signals) {
      painBreakdown[signal] = (painBreakdown[signal] || 0) + 1;
    }
  }

  const totalFiltered =
    stats.noBio + stats.brandFiltered + stats.tooFewFollowers + stats.tooManyFollowers;

  console.log(`
╔══════════════════════════════════════════════════════════════════╗
║                        Scrape Summary                           ║
╠══════════════════════════════════════════════════════════════════╣

  Total posts scraped:       ${stats.totalScraped}
  Unique accounts found:     ${stats.totalScraped - stats.duplicatesRemoved - stats.noUsername}
  Duplicates removed:        ${stats.duplicatesRemoved}

  Filtered out:              ${totalFiltered}
    - No bio (spam/inactive): ${stats.noBio}
    - Brand accounts:         ${stats.brandFiltered}
    - Under 5K followers:     ${stats.tooFewFollowers}
    - Over 100K followers:    ${stats.tooManyFollowers}
${stats.noFollowerData > 0 ? `    - No follower data*:     ${stats.noFollowerData}\n` : ""}
  Final qualified accounts:  ${qualified.length}

  Pain Signal Breakdown:
${Object.entries(painBreakdown)
  .map(([signal, count]) => `    - ${signal}: ${count}`)
  .join("\n")}

  Output file: ${outputPath}
${stats.noFollowerData > 0 ? "\n  * Accounts without follower data were included — verify manually." : ""}
╚══════════════════════════════════════════════════════════════════╝
`);
}

// ─── Main Execution ─────────────────────────────────────────────────────────────

async function main() {
  console.log("\n  Clinchd Hashtag Scraper — Build Your Outreach Hit List\n");

  // Load session cookie (exits with instructions if not found)
  const sessionid = loadSessionCookie();

  // Parse CLI options
  const hashtags = opts.hashtags
    .split(",")
    .map((h) => h.trim().replace(/^#/, ""))
    .filter(Boolean);
  const count = parseInt(opts.count, 10);
  const outputPath = path.resolve(process.cwd(), opts.output);

  if (hashtags.length === 0) {
    console.error("[ERROR] No hashtags provided. Use --hashtags to specify them.");
    process.exit(1);
  }

  console.log(`  Hashtags: ${hashtags.map((h) => `#${h}`).join(", ")}`);
  console.log(`  Posts per hashtag: ${count}`);
  console.log(`  Output: ${opts.output}\n`);

  // Scrape each hashtag
  const allPosts = [];

  for (let i = 0; i < hashtags.length; i++) {
    const tag = hashtags[i];
    printProgress(i, hashtags.length, `Scraping #${tag}...`);

    const posts = await scrapeHashtag(tag, count, sessionid);

    if (posts.length === 0) {
      console.warn(`\n  [WARN] #${tag} returned 0 results. Continuing...`);
    } else {
      // Tag each post with its hashtag source for tracking
      for (const post of posts) {
        post._hashtagSource = tag;
      }
      allPosts.push(...posts);
      process.stdout.write(` (${posts.length} posts)`);
    }

    // Random delay between hashtags to avoid rate limiting (skip after last one)
    if (i < hashtags.length - 1) {
      const delay = randomDelay(MIN_DELAY_MS, MAX_DELAY_MS);
      process.stdout.write(` — waiting ${(delay / 1000).toFixed(1)}s...`);
      await sleep(delay);
    }
  }

  printProgress(hashtags.length, hashtags.length, "Done scraping!");
  console.log("\n");

  if (allPosts.length === 0) {
    console.error("[ERROR] No posts were scraped. Check your hashtags and session cookie.");
    process.exit(1);
  }

  // Filter, deduplicate, and detect pain signals
  console.log("  Filtering and deduplicating accounts...");
  const { qualified, stats } = filterAccounts(allPosts);

  if (qualified.length === 0) {
    console.warn(
      "[WARN] No accounts passed the filters. Try different hashtags or adjust criteria."
    );
    printSummary(stats, qualified, outputPath);
    process.exit(0);
  }

  // Write CSV
  await writeCsv(qualified, outputPath);

  // Print final summary
  printSummary(stats, qualified, outputPath);
}

// Run it — catch top-level errors and print friendly messages
main().catch((err) => {
  console.error(`\n[ERROR] ${err.message}`);
  console.error(
    "\nIf this keeps happening, try:\n" +
      "  1. Refresh your session cookie\n" +
      "  2. Wait an hour before running again\n" +
      "  3. Reduce --count to 50\n"
  );
  process.exit(1);
});
