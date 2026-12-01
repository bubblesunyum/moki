import type { NotionRow } from '../../../../../../../packages/protocol/src/index'

/* No-bridge fixtures: what the lens renders with no preload (plain
 * browser, captures, unit tests). Mirrors the helper's MOKI_FIXTURES=1
 * rows for the GREATER beta data source — the 13 rows from
 * .tmp/atlas-rows.md with Now/Left/Source copied verbatim from
 * .tmp/atlas-live.json. The Depends on relation carries page ids, per the
 * `notion.queryDataSource` contract (relation → related page ids).
 * Fixtures never pose as live rows: the hook only uses them with no
 * bridge, exactly like the docs lens (lenses/docs/useDocsRecents.ts). */

interface AtlasFixtureSpec {
  id: string
  order: number
  component: string
  area: string
  editedHoursAgo: number | null
  status: string
  owner: string
  glance: string
  upNext: string
  dependsOn: string[]
  now: string
  left: string
  source: string
}

function row(spec: AtlasFixtureSpec): NotionRow {
  return {
    id: spec.id,
    url: `https://app.notion.com/${spec.id.replace(/-/g, '')}`,
    lastEditedTime:
      spec.editedHoursAgo === null
        ? null
        : new Date(Date.now() - spec.editedHoursAgo * 3600 * 1000).toISOString(),
    properties: {
      Order: spec.order,
      Component: spec.component,
      Area: spec.area,
      Status: spec.status,
      Owner: spec.owner,
      Glance: spec.glance,
      'Up next': spec.upNext,
      'Depends on': spec.dependsOn,
      Now: spec.now,
      Left: spec.left,
      Source: spec.source
    }
  }
}

const VOUCHING = '41e27adf-afd7-818b-b90e-dffb6fed36c2'
const SUPPORT = '41e27adf-afd7-815d-b261-fcb1def55c4a'
const PRODUCT = '41e27adf-afd7-81d4-ace0-e8b8ff9e9110'
const REDEEM = '41e27adf-afd7-8165-978e-f56aa4615237'
const VISUAL = '41e27adf-afd7-8152-846f-d3a20a1af371'
const BUILD = '41e27adf-afd7-8110-8614-f74cc0e04e1f'
const SCOPE = '41e27adf-afd7-81dd-98bd-c1251fb604ec'
const METRICS = '41e27adf-afd7-81c6-85d7-d0351b048e3a'
const PARTNER = '41e27adf-afd7-8139-b5e3-e13701d850d3'
const TESTERS = '41e27adf-afd7-81e2-93d9-db20ea1e5f68'
const LEGAL = '41e27adf-afd7-8162-b41e-d22c400f08c6'
const CONTENT = '41e27adf-afd7-81c2-8ebd-c6abbda5c3c5'
const LAUNCH_OPS = '41e27adf-afd7-81a1-8b50-d4a91e0b0bc1'

export const ATLAS_FIXTURES: NotionRow[] = [
  row({
    id: PRODUCT,
    order: 1,
    component: 'Product flows',
    area: 'Product',
    editedHoursAgo: 1,
    status: 'Nearly ready',
    owner: 'bubbles, Aish',
    glance: '65 screens across 9 flows',
    upNext: 'Draw the check-out flow',
    dependsOn: [VOUCHING, SUPPORT],
    now: 'About 65 screens across 9 flows in the Figma "flows · design system" section: onboarding, places and vouching, community support, points, redeeming, quests, adding a place, profile, beta feedback quest.',
    left: 'The after-visit check-out flow (waits on the vouching call). Clayton\'s open Figma comments. Rename Care to Health. Listing view options for Clayton.',
    source: 'Figma beta v3 (read Nov 20); Now page (Nov 19); tracker items'
  }),
  row({
    id: VOUCHING,
    order: 2,
    component: 'Vouching and check-out',
    area: 'Product',
    editedHoursAgo: 3,
    status: 'Waiting on decisions',
    owner: 'Team',
    glance: 'No final call yet',
    upNext: 'Settle vouching next week',
    dependsOn: [],
    now: 'No final call on Nov 20. Where people landed: a one-tap prompt after a visit, a quick "I was there, spent X, it was good", deeper questions optional or later.',
    left: 'Whether there\'s a plain upvote, whether rating from home earns points, how presence is verified, which questions the vouch asks. Your write-up on check-out and location for engineering.',
    source: 'UI/UX Check-Out Huddle (Nov 20)'
  }),
  row({
    id: SUPPORT,
    order: 3,
    component: 'Support stats',
    area: 'Product',
    editedHoursAgo: 48,
    status: 'Waiting on decisions',
    owner: 'Team',
    glance: 'Five categories decided',
    upNext: 'Stats session next week',
    dependsOn: [],
    now: 'Five categories decided; businesses can hide some stats but not all; a stat needs several ratings before it shows.',
    left: 'Names and grouping, how many ratings count, how freshness works and shows, what Q+ friendly means. Session planned next week.',
    source: 'Now page (Nov 19); Check-Out Huddle (Nov 20)'
  }),
  row({
    id: REDEEM,
    order: 4,
    component: 'Redemption and rewards',
    area: 'Product',
    editedHoursAgo: 250,
    status: 'Nearly ready',
    owner: 'Engineering, Clayton',
    glance: 'POS code first, PIN backup',
    upNext: 'Stop codes being reused',
    dependsOn: [PARTNER],
    now: 'POS discount code first, store PIN as backup, 15-minute code with a timer, points spent at the Redeem tap. Clayton\'s rewards list can drop straight into the app.',
    left: 'How to stop a code being reused (Clayton\'s yes depends on it). Which method each business picks.',
    source: 'Now page (Nov 19)'
  }),
  row({
    id: VISUAL,
    order: 5,
    component: 'Visual design',
    area: 'Product',
    editedHoursAgo: 96,
    status: 'In progress',
    owner: 'bubbles, Aish, Clayton',
    glance: 'Colour wireframes on the system',
    upNext: 'Visual round Fri Nov 27',
    dependsOn: [],
    now: 'Screens are wireframes in color on the design system, so a visual change updates every screen.',
    left: 'Visual language round Fri Nov 27, one revision, then done. Clayton\'s feedback on individual screens before it.',
    source: 'Now page (Nov 19); tracker items'
  }),
  row({
    id: BUILD,
    order: 6,
    component: 'Engineering build',
    area: 'Engineering',
    editedHoursAgo: 5,
    status: 'Waiting on decisions',
    owner: "Engineering (Aufstin's team)",
    glance: '227 tickets, most waiting',
    upNext: 'Name an engineering reviewer',
    dependsOn: [PRODUCT, VISUAL, SCOPE, METRICS],
    now: 'The app on the demo already has Clayton\'s 5 agreements, a list-first directory and most Spanish text. Linear is down to 227 tickets, most waiting on decisions, backend or design.',
    left: 'Full engineering review of the designs (tracker names Engineering, no person). Split the team into chunks with owners. Team prep Mon Nov 23. Build the add-a-place flow and tracking.',
    source: 'Engineering lead\'s update (Nov 19); Now page'
  }),
  row({
    id: SCOPE,
    order: 7,
    component: 'Scope and date',
    area: 'Strategy',
    editedHoursAgo: 20,
    status: 'Waiting on decisions',
    owner: 'Team, Clayton',
    glance: 'Austin, English, one loop',
    upNext: 'Pick mid-Dec or January',
    dependsOn: [],
    now: 'Austin only, English only, one working loop: account, task, points, directory, redeem.',
    left: 'Mid-December or January. Which quests and tasks are in. English only vs the Spanish already built. What the beta is testing.',
    source: 'Now page; Insights (Nov 19)'
  }),
  row({
    id: METRICS,
    order: 8,
    component: 'Metrics and analytics',
    area: 'Strategy',
    editedHoursAgo: 72,
    status: 'In progress',
    owner: 'bubbles, Aish',
    glance: 'Metrics page drafted',
    upNext: 'Confirm PostHog with Aufstin',
    dependsOn: [],
    now: 'Beta metrics page drafted with the funnel, page tracking and draft success targets (30% add, 60% vouch, 25% redeem).',
    left: 'Aish\'s proposal next week, then to Clayton. Confirm PostHog with Aufstin (yours). Whether people can opt out of analytics.',
    source: 'Beta metrics page; Check-Out Huddle (Nov 20)'
  }),
  row({
    id: PARTNER,
    order: 9,
    component: 'Partner businesses',
    area: 'Community and partners',
    editedHoursAgo: 240,
    status: 'Early',
    owner: 'Clayton',
    glance: "Amy's open to a POS talk",
    upNext: 'Count signable partners',
    dependsOn: [SCOPE],
    now: 'Amy\'s agreed to talk about its POS system. Number of partners signed: unknown.',
    left: 'How many reward partners can sign before January. Business interviews. Which businesses seed the directory.',
    source: 'Now page; tracker items'
  }),
  row({
    id: TESTERS,
    order: 10,
    component: 'Beta testers',
    area: 'Community and partners',
    editedHoursAgo: 144,
    status: 'Early',
    owner: 'Aish',
    glance: '4 of 5–8 interviews done',
    upNext: 'Draft the rollout plan',
    dependsOn: [SCOPE],
    now: '4 of 5 to 8 member interviews done, none with someone less out. Member survey nearly ready. The new site\'s notify-me boxes collect emails (being tested).',
    left: 'Draft the rollout plan. One sign-up intake. Clayton\'s recruiting sources.',
    source: 'Now page; Insights'
  }),
  row({
    id: LEGAL,
    order: 11,
    component: 'Legal and privacy',
    area: 'Legal and operations',
    editedHoursAgo: 270,
    status: 'Early',
    owner: 'Clayton, with the lawyer',
    glance: 'Terms of use in progress',
    upNext: 'Start the privacy policy',
    dependsOn: [SCOPE, METRICS],
    now: 'Terms of use in progress. Email is collected, with clear framing of what it\'s for.',
    left: 'Privacy policy (not started in the tracker). Where the analytics disclosure goes.',
    source: 'Tracker items; Now page'
  }),
  row({
    id: CONTENT,
    order: 12,
    component: 'Content',
    area: 'Product',
    editedHoursAgo: 260,
    status: 'Early',
    owner: 'Team, Clayton',
    glance: 'Team writes all quests',
    upNext: 'Write the beta tasks',
    dependsOn: [SCOPE],
    now: 'The team writes all tasks and quests for the beta.',
    left: 'Anonymity framing for sign-up. The tasks and quests themselves. A native Spanish speaker for the crisis and help text, if Spanish stays. What the beta interstitial is (Clayton, due Nov 30).',
    source: 'Tracker items; Now page'
  }),
  row({
    id: LAUNCH_OPS,
    order: 13,
    component: 'Launch ops',
    area: 'Legal and operations',
    editedHoursAgo: 280,
    status: 'Not started',
    owner: 'Team',
    glance: 'Nothing started',
    upNext: 'Price the launch stack',
    dependsOn: [BUILD],
    now: 'Nothing started in the notes.',
    left: 'Launch stack and costs (analytics, security, support). Name and hosting for the new site. Who\'s on standby for bugs over the holidays. Internal testing before testers.',
    source: 'Tracker items; Now page; your Slack note to Aish (Nov 19)'
  })
]
