import Foundation

// MARK: - Data source fixtures (GREATER Components)
//
// Canned 13-row data source for `MOKI_FIXTURES=1` (UI work, screenshots):
// no network, no Keychain touch. Returned for ANY data source id — the
// id only selects the shape, and there is exactly one canned shape.
//
// Glance / Up next / Depends on come from `.tmp/atlas-rows.md` (Depends on
// maps the listed Order numbers to row ids); Now / Left / Source are the
// live `notion-query-data-sources` values verbatim from
// `.tmp/atlas-live.json`. `url` is `https://app.notion.com/<id without
// dashes>`. Empty Depends on reads as null, like an empty live relation.
func notionDataSourceFixtureRows() -> [NotionRow] {
    [
        NotionRow(
            id: "41e27adf-afd7-81d4-ace0-e8b8ff9e9110",
            url: "https://app.notion.com/41e27adfafd781d4ace0e8b8ff9e9110",
            properties: [
                "Component": .string("Product flows"),
                "Status": .string("Nearly ready"),
                "Owner": .string("bubbles, Aish"),
                "Order": .number(1),
                "Glance": .string("65 screens across 9 flows"),
                "Up next": .string("Draw the check-out flow"),
                "Depends on": .strings(["41e27adf-afd7-818b-b90e-dffb6fed36c2", "41e27adf-afd7-815d-b261-fcb1def55c4a"]),
                "Now": .string("About 65 screens across 9 flows in the Figma \"flows · design system\" section: onboarding, places and vouching, community support, points, redeeming, quests, adding a place, profile, beta feedback quest."),
                "Left": .string("The after-visit check-out flow (waits on the vouching call). Clayton's open Figma comments. Rename Care to Health. Listing view options for Clayton."),
                "Source": .string("Figma beta v3 (read Nov 20); Now page (Nov 19); tracker items"),
            ]),
        NotionRow(
            id: "41e27adf-afd7-818b-b90e-dffb6fed36c2",
            url: "https://app.notion.com/41e27adfafd7818bb90edffb6fed36c2",
            properties: [
                "Component": .string("Vouching and check-out"),
                "Status": .string("Waiting on decisions"),
                "Owner": .string("Team"),
                "Order": .number(2),
                "Glance": .string("No final call yet"),
                "Up next": .string("Settle vouching next week"),
                "Depends on": .null,
                "Now": .string("No final call on Nov 20. Where people landed: a one-tap prompt after a visit, a quick \"I was there, spent X, it was good\", deeper questions optional or later."),
                "Left": .string("Whether there's a plain upvote, whether rating from home earns points, how presence is verified, which questions the vouch asks. Your write-up on check-out and location for engineering."),
                "Source": .string("UI/UX Check-Out Huddle (Nov 20)"),
            ]),
        NotionRow(
            id: "41e27adf-afd7-815d-b261-fcb1def55c4a",
            url: "https://app.notion.com/41e27adfafd7815db261fcb1def55c4a",
            properties: [
                "Component": .string("Support stats"),
                "Status": .string("Waiting on decisions"),
                "Owner": .string("Team"),
                "Order": .number(3),
                "Glance": .string("Five categories decided"),
                "Up next": .string("Stats session next week"),
                "Depends on": .null,
                "Now": .string("Five categories decided; businesses can hide some stats but not all; a stat needs several ratings before it shows."),
                "Left": .string("Names and grouping, how many ratings count, how freshness works and shows, what Q+ friendly means. Session planned next week."),
                "Source": .string("Now page (Nov 19); Check-Out Huddle (Nov 20)"),
            ]),
        NotionRow(
            id: "41e27adf-afd7-8165-978e-f56aa4615237",
            url: "https://app.notion.com/41e27adfafd78165978ef56aa4615237",
            properties: [
                "Component": .string("Redemption and rewards"),
                "Status": .string("Nearly ready"),
                "Owner": .string("Engineering, Clayton"),
                "Order": .number(4),
                "Glance": .string("POS code first, PIN backup"),
                "Up next": .string("Stop codes being reused"),
                "Depends on": .strings(["41e27adf-afd7-8139-b5e3-e13701d850d3"]),
                "Now": .string("POS discount code first, store PIN as backup, 15-minute code with a timer, points spent at the Redeem tap. Clayton's rewards list can drop straight into the app."),
                "Left": .string("How to stop a code being reused (Clayton's yes depends on it). Which method each business picks."),
                "Source": .string("Now page (Nov 19)"),
            ]),
        NotionRow(
            id: "41e27adf-afd7-8152-846f-d3a20a1af371",
            url: "https://app.notion.com/41e27adfafd78152846fd3a20a1af371",
            properties: [
                "Component": .string("Visual design"),
                "Status": .string("In progress"),
                "Owner": .string("bubbles, Aish, Clayton"),
                "Order": .number(5),
                "Glance": .string("Colour wireframes on the system"),
                "Up next": .string("Visual round Fri Nov 27"),
                "Depends on": .null,
                "Now": .string("Screens are wireframes in color on the design system, so a visual change updates every screen."),
                "Left": .string("Visual language round Fri Nov 27, one revision, then done. Clayton's feedback on individual screens before it."),
                "Source": .string("Now page (Nov 19); tracker items"),
            ]),
        NotionRow(
            id: "41e27adf-afd7-8110-8614-f74cc0e04e1f",
            url: "https://app.notion.com/41e27adfafd781108614f74cc0e04e1f",
            properties: [
                "Component": .string("Engineering build"),
                "Status": .string("Waiting on decisions"),
                "Owner": .string("Engineering (Aufstin's team)"),
                "Order": .number(6),
                "Glance": .string("227 tickets, most waiting"),
                "Up next": .string("Name an engineering reviewer"),
                "Depends on": .strings(["41e27adf-afd7-81d4-ace0-e8b8ff9e9110", "41e27adf-afd7-8152-846f-d3a20a1af371", "41e27adf-afd7-81dd-98bd-c1251fb604ec", "41e27adf-afd7-81c6-85d7-d0351b048e3a"]),
                "Now": .string("The app on the demo already has Clayton's 5 agreements, a list-first directory and most Spanish text. Linear is down to 227 tickets, most waiting on decisions, backend or design."),
                "Left": .string("Full engineering review of the designs (tracker names Engineering, no person). Split the team into chunks with owners. Team prep Mon Nov 23. Build the add-a-place flow and tracking."),
                "Source": .string("Engineering lead's update (Nov 19); Now page"),
            ]),
        NotionRow(
            id: "41e27adf-afd7-81dd-98bd-c1251fb604ec",
            url: "https://app.notion.com/41e27adfafd781dd98bdc1251fb604ec",
            properties: [
                "Component": .string("Scope and date"),
                "Status": .string("Waiting on decisions"),
                "Owner": .string("Team, Clayton"),
                "Order": .number(7),
                "Glance": .string("Austin, English, one loop"),
                "Up next": .string("Pick mid-Dec or January"),
                "Depends on": .null,
                "Now": .string("Austin only, English only, one working loop: account, task, points, directory, redeem."),
                "Left": .string("Mid-December or January. Which quests and tasks are in. English only vs the Spanish already built. What the beta is testing."),
                "Source": .string("Now page; Insights (Nov 19)"),
            ]),
        NotionRow(
            id: "41e27adf-afd7-81c6-85d7-d0351b048e3a",
            url: "https://app.notion.com/41e27adfafd781c685d7d0351b048e3a",
            properties: [
                "Component": .string("Metrics and analytics"),
                "Status": .string("In progress"),
                "Owner": .string("bubbles, Aish"),
                "Order": .number(8),
                "Glance": .string("Metrics page drafted"),
                "Up next": .string("Confirm PostHog with Aufstin"),
                "Depends on": .null,
                "Now": .string("Beta metrics page drafted with the funnel, page tracking and draft success targets (30% add, 60% vouch, 25% redeem)."),
                "Left": .string("Aish's proposal next week, then to Clayton. Confirm PostHog with Aufstin (yours). Whether people can opt out of analytics."),
                "Source": .string("Beta metrics page; Check-Out Huddle (Nov 20)"),
            ]),
        NotionRow(
            id: "41e27adf-afd7-8139-b5e3-e13701d850d3",
            url: "https://app.notion.com/41e27adfafd78139b5e3e13701d850d3",
            properties: [
                "Component": .string("Partner businesses"),
                "Status": .string("Early"),
                "Owner": .string("Clayton"),
                "Order": .number(9),
                "Glance": .string("Amy's open to a POS talk"),
                "Up next": .string("Count signable partners"),
                "Depends on": .strings(["41e27adf-afd7-81dd-98bd-c1251fb604ec"]),
                "Now": .string("Amy's agreed to talk about its POS system. Number of partners signed: unknown."),
                "Left": .string("How many reward partners can sign before January. Business interviews. Which businesses seed the directory."),
                "Source": .string("Now page; tracker items"),
            ]),
        NotionRow(
            id: "41e27adf-afd7-81e2-93d9-db20ea1e5f68",
            url: "https://app.notion.com/41e27adfafd781e293d9db20ea1e5f68",
            properties: [
                "Component": .string("Beta testers"),
                "Status": .string("Early"),
                "Owner": .string("Aish"),
                "Order": .number(10),
                "Glance": .string("4 of 5–8 interviews done"),
                "Up next": .string("Draft the rollout plan"),
                "Depends on": .strings(["41e27adf-afd7-81dd-98bd-c1251fb604ec"]),
                "Now": .string("4 of 5 to 8 member interviews done, none with someone less out. Member survey nearly ready. The new site's notify-me boxes collect emails (being tested)."),
                "Left": .string("Draft the rollout plan. One sign-up intake. Clayton's recruiting sources."),
                "Source": .string("Now page; Insights"),
            ]),
        NotionRow(
            id: "41e27adf-afd7-8162-b41e-d22c400f08c6",
            url: "https://app.notion.com/41e27adfafd78162b41ed22c400f08c6",
            properties: [
                "Component": .string("Legal and privacy"),
                "Status": .string("Early"),
                "Owner": .string("Clayton, with the lawyer"),
                "Order": .number(11),
                "Glance": .string("Terms of use in progress"),
                "Up next": .string("Start the privacy policy"),
                "Depends on": .strings(["41e27adf-afd7-81dd-98bd-c1251fb604ec", "41e27adf-afd7-81c6-85d7-d0351b048e3a"]),
                "Now": .string("Terms of use in progress. Email is collected, with clear framing of what it's for."),
                "Left": .string("Privacy policy (not started in the tracker). Where the analytics disclosure goes."),
                "Source": .string("Tracker items; Now page"),
            ]),
        NotionRow(
            id: "41e27adf-afd7-81c2-8ebd-c6abbda5c3c5",
            url: "https://app.notion.com/41e27adfafd781c28ebdc6abbda5c3c5",
            properties: [
                "Component": .string("Content"),
                "Status": .string("Early"),
                "Owner": .string("Team, Clayton"),
                "Order": .number(12),
                "Glance": .string("Team writes all quests"),
                "Up next": .string("Write the beta tasks"),
                "Depends on": .strings(["41e27adf-afd7-81dd-98bd-c1251fb604ec"]),
                "Now": .string("The team writes all tasks and quests for the beta."),
                "Left": .string("Anonymity framing for sign-up. The tasks and quests themselves. A native Spanish speaker for the crisis and help text, if Spanish stays. What the beta interstitial is (Clayton, due Nov 30)."),
                "Source": .string("Tracker items; Now page"),
            ]),
        NotionRow(
            id: "41e27adf-afd7-81a1-8b50-d4a91e0b0bc1",
            url: "https://app.notion.com/41e27adfafd781a18b50d4a91e0b0bc1",
            properties: [
                "Component": .string("Launch ops"),
                "Status": .string("Not started"),
                "Owner": .string("Team"),
                "Order": .number(13),
                "Glance": .string("Nothing started"),
                "Up next": .string("Price the launch stack"),
                "Depends on": .strings(["41e27adf-afd7-8110-8614-f74cc0e04e1f"]),
                "Now": .string("Nothing started in the notes."),
                "Left": .string("Launch stack and costs (analytics, security, support). Name and hosting for the new site. Who's on standby for bugs over the holidays. Internal testing before testers."),
                "Source": .string("Tracker items; Now page; your Slack note to Aish (Nov 19)"),
            ]),
    ]
}
