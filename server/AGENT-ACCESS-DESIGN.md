# Agent access: design (preview, nothing built yet)

Status: **design for Boss's review.** Part 1 (public discovery) is in this branch as a preview. Parts 2–4 below are the plan only; no code until Boss says go.

## Part 1: public pages open to agents (in this branch)

- `/agents/`: plain-language guide for AI agents (what we are, who it fits, Kehillot, what is public, how to bring a client, rules).
- `/agents/catalog.json`: machine-readable Kehillot, projects and apartment facts (bedrooms, bathrooms, m², floor, view). `price: "members only"`. Street name only. No builder name.
- `/llms.txt`: short site summary for AI assistants, pointing to the guide and catalog.
- `/robots.txt`: everything public is open to search engines and AI search/assistant crawlers; `/api/` and confirmation pages are closed; bulk dataset crawlers (CCBot, Bytespider, Diffbot, omgili) are blocked.
- `/sitemap.xml`: every public page, English and French.
- Structured data (schema.org JSON-LD): home (Organization, WebSite), each Kehilla page (CollectionPage + cities), Halperin (ApartmentComplex + 9 Apartments with bedrooms, bathrooms, m², floor; address = street + city only).
- Home footer: "For AI agents" link.

**No prices anywhere in Part 1**, because prices are members-only.

## Part 2: agent registration (by the person)

1. Signed-in member opens "My agents" and taps **Add an agent**.
2. They name it and choose what it may do (see Part 3). Default: browse and follow only.
3. We show a key **once** (`cg_agent_…`). Stored hashed. The member can see last use, and revoke it at any time.
4. One key = one agent = one member. No key, no agent actions.

## Part 3: what a registered agent can do (all for its one member)

| Action | Endpoint (planned) | Needs member's approval |
|---|---|---|
| List all Kehillot and what is in each | `GET /api/agent/v1/kehillot` | No |
| Project + apartment facts, incl. list and group price | `GET /api/agent/v1/projects/:id` | No |
| Price drops, and the fair-price check | `GET /api/agent/v1/projects/:id/deal` | No |
| Follow / unfollow a project or Kehilla | `POST /api/agent/v1/follow` | No |
| Propose Kehillot for the member | `POST /api/agent/v1/proposals` | **Yes**: member gets an email/WhatsApp to approve |
| Register the member to a Kehilla | `POST /api/agent/v1/join` | **Yes**: same approval step |
| Deposit | none | **Never online.** Agent can only ask for a call; a person from our team and the law firm handle it one-on-one |

Every agent action is logged against the member (shows in their account and in the lead picture).

## Part 4: protection

- Agent actions **only** through `/api/agent/v1/`, with a key in the `Authorization` header.
- Per-key limits (e.g. 60 requests/min) and per-IP limits in Nginx (`limit_req`), on top of the existing API limits.
- Join forms: add a bot check (e.g. Cloudflare Turnstile or hCaptcha, invisible for most people), keep email + WhatsApp verification, cap joins per IP and per email domain.
- Members-only content never in public HTML/JS. **Open issue:** `assets/halperin-data.js` is public today and contains list prices, so any scraper can read them. Before agents go live, move prices out of that file into a members-only API.
- Blocked: bulk crawling of `/api/`, scraping of member pages, mass sign-ups.

## Questions for Boss

1. Bulk dataset crawlers (CCBot etc.) are blocked. Should OpenAI's and Google's training crawlers (GPTBot, Google-Extended) stay allowed? Allowed now: more presence in AI answers, but our pages go into training data.
2. Which bot check for the join forms: Cloudflare Turnstile (free) or another?
3. OK to move list prices out of the public `halperin-data.js` (Part 4 open issue) as the next step?
