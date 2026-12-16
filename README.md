# Honeycomb

A Hive.blog-style blogging community. Zero dependencies, Node 18+.

- Posts in Markdown (images, YouTube embeds, tables, code), threaded comments, tags, reblogs, mentions, RSS per blog
- Upvote/downvote with a weight slider. Voting power recharges 0→100% over 5 days; a 100% vote uses 2% of it; downvotes have their own power
- Every post and comment has a pending payout for 7 days, then 50% goes to the author (half Honey Power, half Honey Dollars, or 100% Power, or declined) and 50% to the curators
- Reputation, follow, mute, feeds: Trending, Hot, New, Payouts, My feed
- Communities: create, join, rules, moderators, pin and mute posts, mute accounts
- Wallet: HONEY, Honey Power (power up, 13-week power down), Honey Dollars (convert, savings at 15% a year, 3-day withdrawals), transfers with memo
- Notifications and search

Points only work inside Honeycomb. They are not a cryptocurrency.

## Run
```
node server.js                    # PORT=3000, DATA_DIR=./data
SEED_DEMO=1 node server.js        # adds 3 clearly-labelled demo accounts, posts and communities
```
Env: `PAYOUT_DAYS` (default 7), `RSHARE_VALUE` (default 0.004), `START_POWER` (default 50).

Tests: `node tools/api-test.js` (server on :3955 with `SEED_DEMO=1 PAYOUT_DAYS=0.0003`), `python3 tools/ui-test.py` (server on :3956 with `SEED_DEMO=1`).
