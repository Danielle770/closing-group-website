# Community lockdown: test results

Run: `node server/test/security-test.js` on 2026-12-13 against the real API (temporary database, fake group prices 2,345,678 and 3,456,789 so any leak is visible).

**Result: 40/40 checks passed.**

## Public pages

| | Check | Result |
|---|---|---|
| PASS | 72 public files (pages, scripts, sitemap, robots) contain no group price |  |
| PASS | members-only prices file is not in the public website code |  |
| PASS | robots.txt closes /api/ (member data) to every crawler |  |

## A · Scraper script

| | Check | Result |
|---|---|---|
| PASS | script client (python-requests) refused at the member area | HTTP 403 |
| PASS | curl refused | HTTP 403 |
| PASS | AI crawler (GPTBot) refused | HTTP 403 |
| PASS | empty user agent refused | HTTP 403 |
| PASS | browser-disguised script without login: 40 fast requests, zero data | 401 ×30, then 429 ×10 |
| PASS | no bulk listing endpoint | /api/member/projects → HTTP 404 |
| PASS | every API answer says noindex | noindex, nofollow, noarchive, nosnippet |
| PASS | script sign-up refused | HTTP 400 "Not available." |
| PASS | sign-up filled in instantly (bot speed) refused | "Please reload the page and try again." |
| PASS | sign-up without the form token refused | "Please reload the page and try again." |
| PASS | mass sign-up from one connection stopped at the 4th account (+ team alerted) | 200, 200, 200, 400 |

## B · Member hopping

| | Check | Result |
|---|---|---|
| PASS | no WhatsApp number, no entry | "Please enter your WhatsApp number with the country code, for example +1 212 555 0100." |
| PASS | joins Rishon LeZion Kehilla (step 1 of 2) | HTTP 200 |
| PASS | sees his own Kehilla group price | group_price 2345678 |
| PASS | cannot see another Kehilla's price (Ra'anana) | HTTP 403 "This information is only for this project's Kehilla (community) members." |
| PASS | someone typing Dan's email gets no access and moves nothing (sign-in link goes to Dan) | {"ok":true,"isNew":false,"signin":"email","whatsapp":"skipped"} |
| PASS | switches to Ra'anana by himself (step 2 of 2) | {"ok":true,"kehilla":"raanana","steps_left":0} |
| PASS | after switching, the old Kehilla is closed to him | HTTP 403 |
| PASS | third Kehilla refused with "We would like to speak with you personally…" | We would like to speak with you personally. Leave your number and we will call you. |
| PASS | team alerted: "Kehilla limit reached" |  |
| PASS | tries again: account stopped (repeated switching) | HTTP 423 |
| PASS | stopped account sees nothing, even his own Kehilla | HTTP 423 |
| PASS | he can still leave his number; team alerted |  |
| PASS | only the team reopens him; then his own Kehilla works again | unlock 200, then HTTP 200 |
| PASS | still cannot move himself after reopening (only the team moves him) | HTTP 403 |
| PASS | team moves him from our end | move 200, Rishon now HTTP 200 |
| PASS | fast sequential page loads (25 in seconds) stop the account | stopped at load #21 |

## C · Personal agent

| | Check | Result |
|---|---|---|
| PASS | Boss registers his agent (Sebastian) from his own account; key not active yet |  |
| PASS | agent refused until Boss confirms from his email | "This agent key is waiting for its person to confirm it by email." |
| PASS | confirmed agent brings Boss his own Kehilla's group price | group_price 3456789 |
| PASS | agent follows the project in his Kehilla |  |
| PASS | agent cannot make more agents |  |
| PASS | agent digging through other Kehillot: zero data, account stopped at the 3rd | rishon-lezion:403 → netanya:403 → hadera:423 (2 ms) |
| PASS | Boss and his agent both stopped until we speak with him | We would like to speak with you personally. Leave your number and we will call you. |
| PASS | team alert has Boss's WhatsApp to call him |  |

## D · Account farm

| | Check | Result |
|---|---|---|
| PASS | 4 accounts used from one IP: IP blocked from member data, team alerted | 200, 200, 200, 429 |

## Logging

| | Check | Result |
|---|---|---|
| PASS | every event is in the team security log | 48 events logged |

## Alerts the team received

In production these go to ADMIN_EMAIL (and the company WhatsApp when set up).

**SECURITY · Mass sign-up attempt from 203.0.113.13**

```
More than 3 new accounts from one IP within an hour. Further sign-ups from it are refused for now.
```

**SECURITY · Kehilla limit reached: Dan Hopper**

```
He tried to join a third Kehilla (Netanya). The site stopped him and asked for his number.

Name: Dan Hopper
Email: dan.hopper@example.com
WhatsApp: +12125550573  ·  call/write: https://wa.me/12125550573
Kehilla now: Ra'anana
Kehillot so far: Rishon LeZion (self, 2026-12-13 12:13) > Ra'anana (self, 2026-12-13 12:13)
Acting through: his own browser

Next: call him — what does he want, what is he checking, what does he prefer to see?
To move him: POST /api/admin/member/move {"email": "...", "kehilla": "..."} (admin password).
```

**SECURITY · Account stopped: Dan Hopper**

```
The account was stopped automatically. Nothing reopens until we speak with him.
Why: kept trying to switch Kehilla after the limit (wanted hadera)
IP: 198.51.100.20 · Browser/agent: Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15

Name: Dan Hopper
Email: dan.hopper@example.com
WhatsApp: +12125550573  ·  call/write: https://wa.me/12125550573
Kehilla now: Ra'anana
Kehillot so far: Rishon LeZion (self, 2026-12-13 12:13) > Ra'anana (self, 2026-12-13 12:13)
Acting through: his own browser

Last events:
- 2026-12-13 12:13:06 account_stopped: repeated_switching: wanted hadera
- 2026-12-13 12:13:06 hop_blocked: wanted hadera (step 3)
- 2026-12-13 12:13:06 hop_blocked: wanted netanya (step 3)
- 2026-12-13 12:13:06 other_kehilla: rishon-lezion
- 2026-12-13 12:13:06 kehilla_joined: rishon-lezion > raanana
- 2026-12-13 12:13:04 other_kehilla: raanana
- 2026-12-13 12:13:04 kehilla_joined: - > rishon-lezion

Next: call him on WhatsApp — what does he want, what is he checking, what does he prefer to see?
To reopen after the call: POST /api/admin/member/unlock {"email": "..."} (admin password).
```

**SECURITY · Call back: Dan Hopper**

```
He left his number after being stopped (account stopped).
Number to call: +1 212 555 0199
His note: wants to compare cities

Name: Dan Hopper
Email: dan.hopper@example.com
WhatsApp: +12125550573  ·  call/write: https://wa.me/12125550573
Kehilla now: Ra'anana
Kehillot so far: Rishon LeZion (self, 2026-12-13 12:13) > Ra'anana (self, 2026-12-13 12:13)
Acting through: his own browser
```

**SECURITY · Account stopped: Quick Reader**

```
The account was stopped automatically. Nothing reopens until we speak with him.
Why: too many member pages loaded too fast (looks like extraction) (21 loads in one minute)
IP: 198.51.100.30 · Browser/agent: Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15

Name: Quick Reader
Email: quick.reader@example.com
WhatsApp: +12125550647  ·  call/write: https://wa.me/12125550647
Kehilla now: Ra'anana
Kehillot so far: Ra'anana (self, 2026-12-13 12:13)
Acting through: his own browser

Last events:
- 2026-12-13 12:13:09 account_stopped: fast_sequential: 21 loads in one minute
- 2026-12-13 12:13:09 kehilla_joined: - > raanana

Next: call him on WhatsApp — what does he want, what is he checking, what does he prefer to see?
To reopen after the call: POST /api/admin/member/unlock {"email": "..."} (admin password).
```

**SECURITY · Account stopped: Boss Example**

```
The account was stopped automatically. Nothing reopens until we speak with him.
Why: asked for several projects outside his own Kehilla (digging through the site) (3 projects outside his Kehilla in 24h)
IP: 192.0.2.41 · Browser/agent: Sebastian/1.0 (python-requests/2.32)

Name: Boss Example
Email: boss@example.com
WhatsApp: +12125550491  ·  call/write: https://wa.me/12125550491
Kehilla now: Ra'anana
Kehillot so far: Ra'anana (self, 2026-12-13 12:13)
Acting through: his registered personal AI agent

Last events:
- 2026-12-13 12:13:12 account_stopped: probing: 3 projects outside his Kehilla in 24h
- 2026-12-13 12:13:12 unknown_project: hadera
- 2026-12-13 12:13:12 unknown_project: netanya
- 2026-12-13 12:13:12 other_kehilla: rishon-lezion
- 2026-12-13 12:13:12 agent_key_confirmed
- 2026-12-13 12:13:12 agent_key_created: Sebastian
- 2026-12-13 12:13:12 kehilla_joined: - > raanana

Next: call him on WhatsApp — what does he want, what is he checking, what does he prefer to see?
To reopen after the call: POST /api/admin/member/unlock {"email": "..."} (admin password).
```

**SECURITY · IP blocked: 198.18.9.9**

```
4 or more different member accounts used member pages from one IP within an hour.
Member data is blocked for this IP for one hour. Latest account:
Name: Test Member
Email: farmuser3@example.com
WhatsApp: +12125550402  ·  call/write: https://wa.me/12125550402
Kehilla now: Ra'anana
Kehillot so far: Ra'anana (self, 2026-12-13 12:13)
Acting through: his own browser
```
