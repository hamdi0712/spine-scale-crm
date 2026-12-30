import PageActions from "@/components/PageActions";
import Link from "next/link";
import { Suspense } from "react";
import { prisma } from "@/lib/prisma";
import { OPEN_LEADS_WHERE } from "@/lib/liveLeadWhere";
import {
  LEAD_STAGE_LABELS,
  LEAD_STAGE_SHORT_LABELS,
  LeadStage,
  CONTACTED_STAGES,
  OPEN_STAGES,
} from "@/lib/constants";
import { HEALTH_WINDOW_WEEKS, computeHealth } from "@/lib/health";
import { buildFocus, splitFocus, summariseFocus } from "@/lib/focus";
import { OPEN_TASK_STATUSES } from "@/lib/tasks";
import {
  REPLY_RATE_WINDOW_DAYS,
  MESSAGES_SHORT_SUBTITLE,
  MESSAGES_SUBTITLE,
  daysAgo,
  discoveryBooked,
  discoverySubtitle,
  qualifiedLeads,
  qualifiedSubtitle,
  replyRate,
  replyRateSubtitle,
  replyRateValue,
  qualifiedShortSubtitle,
  replyRateShortSubtitle,
  BOUNCE_WARN_PERCENT,
  bounceRate,
  callsBookedSubtitle,
  emailReplyRate,
  emailReplySubtitle,
  emailsSentSubtitle,
} from "@/lib/funnel";
import { cookies } from "next/headers";
import ChannelToggle from "@/components/ChannelToggle";
import CopilotPage from "@/components/CopilotPage";
import { listCopilotConversations } from "@/lib/actions/copilotChat";
import { DASHBOARD_CHANNEL_COOKIE, LINKEDIN_ENGAGED_STAGES, readPipelineChannel } from "@/lib/emailChannel";
import { loadInboxes, sentTodayByInbox } from "@/lib/emailInboxes";
import ActivityFeed from "@/components/ActivityFeed";
import { connectorUndoIds } from "@/lib/mcpWrites";
import BusinessHoursPanel, {
  BusinessHoursStrip,
  NextOpenLine,
  BusinessHoursChip,
} from "@/components/BusinessHoursPanel";
import ClientHealthList, { HealthRow } from "@/components/ClientHealthList";
import { greetingFor } from "@/lib/greeting";
import Greeting from "@/components/Greeting";
import Icon from "@/components/Icons";
import KpiCard, { Kpi, KpiTone } from "@/components/KpiCard";
import MotivationalLine, {
  MotivationalLineFallback,
} from "@/components/MotivationalLine";
import NowRows, { type NowRow } from "@/components/NowRows";
import { loadEmailView } from "@/lib/emailWorkflowRead";
import { emailPipelineIds } from "@/lib/emailBucketsRead";
import PipelineDonut from "@/components/PipelineDonut";
import TodaysFocus from "@/components/TodaysFocus";
import UsNightMap from "@/components/UsNightMap";

export const dynamic = "force-dynamic";

// How many rows the two feed cards carry before they defer to their full page.
// Both are deliberately short: the cards are a glance at the newest thing that
// happened and the newest clients on the books, not a place to read either
// list from.
const ACTIVITY_ROWS = 3;
const HEALTH_ROWS = 2;

// One hue per KPI card, in the order the row runs: qualified leads,
// messages, replies, calls. Positional rather than keyed off the label,
// because the labels are composed below and the row's order is what the reader
// actually sees. The order itself is unchanged from when the row counted
// clients and revenue — same four hues, same sequence.
const KPI_TONES: KpiTone[] = ["blue", "teal", "purple", "pink"];

export default async function DashboardPage() {
  // Which channel the headline cards count: Email unless this browser last
  // chose LinkedIn (src/components/ChannelToggle.tsx). Everything below the
  // cards is shared and does not change with it.
  const channel = readPipelineChannel(cookies().get(DASHBOARD_CHANNEL_COOKIE)?.value);
  const now = new Date();
  const dayEnd = new Date(now);
  dayEnd.setHours(23, 59, 59, 999);
  // Task due dates are date-only columns stored at midnight UTC, so the
  // "today or earlier" bound for them is the end of today read in UTC — the
  // same reading buildFocus and fmtDate give them.
  const utcDayEnd = new Date(
    Date.UTC(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999),
  );
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  // Exclusive upper bound for "this month", which rolls the year over on its
  // own when the month is December.
  const nextMonthStart = new Date(now.getFullYear(), now.getMonth() + 1, 1);

  const [
    activeClients,
    openLeads,
    focusCalls,
    focusClients,
    focusTasks,
    activity,
    outreachLeads,
    discoveryCalls,
  ] = await Promise.all([
    prisma.client.findMany({
      where: { status: "ACTIVE" },
      orderBy: { clinicName: "asc" },
      include: {
        reports: { orderBy: { weekStart: "desc" }, take: HEALTH_WINDOW_WEEKS },
      },
    }),
    prisma.lead.findMany({
      where: OPEN_LEADS_WHERE,
    }),
    // No lower bound: anything still marked Scheduled whose time has passed
    // is overdue, not gone. Archived leads have been closed out, so their
    // calls stop nagging.
    prisma.call.findMany({
      where: {
        status: "SCHEDULED",
        scheduledAt: { lte: dayEnd },
        OR: [{ leadId: null }, { lead: { archived: false, scoringRejectedAt: null } }],
      },
      orderBy: { scheduledAt: "asc" },
      include: { lead: true, client: true },
    }),
    prisma.client.findMany({
      where: { status: { not: "CHURNED" } },
      include: { checklist: { orderBy: { sortOrder: "asc" } } },
    }),
    // Open tasks off the Activities board that are due today or have already
    // slipped. Completed ones are excluded here rather than filtered later —
    // a finished task is never a thing to do today.
    prisma.task.findMany({
      where: {
        status: { in: OPEN_TASK_STATUSES },
        dueDate: { not: null, lte: utcDayEnd },
        // A task on a lead flagged by new scoring is hidden with the lead.
        OR: [{ leadId: null }, { lead: { scoringRejectedAt: null } }],
      },
      orderBy: { dueDate: "asc" },
      include: {
        lead: { select: { clinicName: true } },
        client: { select: { clinicName: true } },
      },
    }),
    prisma.activityLog.findMany({
      orderBy: { createdAt: "desc" },
      take: ACTIVITY_ROWS,
    }),
    // Outreach activity, for the reply-rate card. Archived
    // leads are included: a request that went out three weeks ago went out
    // whatever happened to the lead since, and leaving them out would make a
    // week look quieter than it was. Bounded by the longer of the two windows.
    prisma.lead.findMany({
      where: {
        channel: "linkedin",
        connectionRequestSentAt: { gte: daysAgo(now, REPLY_RATE_WINDOW_DAYS) },
      },
      select: { connectionRequestSentAt: true, repliedAt: true },
    }),
    // The discovery calls on this month's calendar. Counted off the call log
    // rather than off a lead's stage: a stage cannot be un-set when a call is
    // cancelled or deleted, and a booking that no longer exists should not go
    // on being reported. Cancelled calls are not bookings that stand.
    prisma.call.findMany({
      where: {
        type: "DISCOVERY",
        status: { not: "CANCELLED" },
        scheduledAt: { gte: monthStart, lt: nextMonthStart },
        lead: { channel: "linkedin" },
      },
      select: { status: true },
    }),
  ]);
  const email = channel === "email" ? await loadEmailCards(now, monthStart, nextMonthStart) : null;
  const undoIds = await connectorUndoIds(activity.map((a) => a.id));
  // The saved chats, for the mini Ask Iman's history menu on a big monitor.
  const conversations = await listCopilotConversations();

  // ─── Headline numbers ────────────────────────────────────────────────────
  //
  // Funnel activity rather than clients and revenue — see src/lib/funnel.ts for
  // why. The donut below still reads pipeline value; it is a chart of what is
  // in the pipeline, which is a different question from what got done today.

  const pipelineValue = openLeads.reduce((s, l) => s + (l.estValue ?? 0), 0);

  // The cards count the chosen channel's leads only.
  const qualified = qualifiedLeads(openLeads.filter((l) => l.channel === channel));
  // Open leads per US time zone, on the chosen channel: the big monitor's
  // business-hours tiles say how many are reachable in each.
  const zoneLeadCounts: Record<string, number> = {};
  for (const l of openLeads) {
    if (l.channel === channel && l.timeZone) zoneLeadCounts[l.timeZone] = (zoneLeadCounts[l.timeZone] ?? 0) + 1;
  }
  // Qualified leads (A or B) at Contacted or beyond — the same group as the
  // Qualified card's "in play", so the two cards agree.
  const messages = qualified.contacted;
  const replies = replyRate(outreachLeads, now);
  const discovery = discoveryBooked(discoveryCalls);

  const linkedinKpis: Kpi[] = [
    {
      label: "Qualified leads",
      shortLabel: "Qualified",
      value: String(qualified.total),
      icon: "qualified",
      delta: qualifiedSubtitle(qualified),
      shortDelta: qualifiedShortSubtitle(qualified),
      // Green only where there is something to act on. A row of encouraging
      // green on four zeroes is the thing this whole row was rewritten to stop.
      tone: qualified.untouched > 0 ? "up" : "flat",
    },
    {
      label: "Messages sent",
      shortLabel: "Messages",
      value: String(messages),
      icon: "messages",
      delta: MESSAGES_SUBTITLE,
      // The window the count covers, the way Calls booked says "This month".
      shortDelta: MESSAGES_SHORT_SUBTITLE,
      // An all-time total has nothing behind it to compare against, so the up
      // arrow only marks that there is something there at all.
      tone: messages > 0 ? "up" : "flat",
    },
    {
      label: `Reply rate (${REPLY_RATE_WINDOW_DAYS}d)`,
      value: replyRateValue(replies),
      shortLabel: "Reply rate",
      icon: "replies",
      delta: replyRateSubtitle(replies),
      shortDelta: replyRateShortSubtitle(replies),
      tone: replies.replied > 0 ? "up" : "flat",
    },
    {
      label: "Discovery calls booked",
      shortLabel: "Calls booked",
      value: String(discovery.total),
      icon: "calls",
      delta: discoverySubtitle(discovery),
      // The window the count covers. The upcoming/held split is left to the
      // desktop line: at double digits it does not fit a phone's half-width card.
      shortDelta: "This month",
      tone: discovery.total > 0 ? "up" : "flat",
    },
  ];

  const kpis: Kpi[] = email
    ? [
        {
          label: "Qualified leads",
          shortLabel: "Qualified",
          value: String(qualified.total),
          icon: "qualified",
          delta: qualifiedSubtitle(qualified),
          shortDelta: qualifiedShortSubtitle(qualified),
          tone: qualified.untouched > 0 ? "up" : "flat",
          href: "/pipeline?channel=email&tab=all",
        },
        {
          label: "Emails sent",
          shortLabel: "Emails sent",
          // Every email ever sent; today's count against the limit under it.
          value: String(email.sentAllTime),
          icon: "messages",
          delta: email.inboxes === 0 ? "No sending inbox yet" : `${email.sent.sent} today · ${emailsSentSubtitle(email.sent, email.inboxes)}`,
          shortDelta: email.inboxes === 0 ? "No inbox yet" : `${email.sent.sent} today`,
          tone: email.sent.sent > email.sent.limit ? "alert" : email.sent.sent > 0 ? "up" : "flat",
          href: "/pipeline?channel=email&tab=sequence",
        },
        {
          label: `Reply rate (${REPLY_RATE_WINDOW_DAYS}d)`,
          shortLabel: "Reply rate",
          value: replyRateValue(email.replies),
          icon: "replies",
          delta: emailReplySubtitle(email.replies),
          shortDelta: replyRateShortSubtitle(email.replies),
          tone: email.replies.replied > 0 ? "up" : "flat",
          href: "/pipeline?channel=email&tab=done",
        },
        {
          label: "Calls booked",
          shortLabel: "Calls booked",
          value: String(email.callsBooked),
          icon: "calls",
          delta: callsBookedSubtitle(email.callsBooked),
          shortDelta: "This month",
          tone: email.callsBooked > 0 ? "up" : "flat",
          href: "/pipeline?channel=email&tab=all",
        },
      ]
    : linkedinKpis;
  const bounce = email?.bounce;
  const bounceWarning = bounce && bounce.percent !== null && bounce.percent > BOUNCE_WARN_PERCENT ? bounce : null;

  // ─── Today's focus ───────────────────────────────────────────────────────

  const focus = buildFocus({
    now,
    calls: focusCalls,
    leads: openLeads,
    tasks: focusTasks,
    clients: focusClients,
  });
  const { visible, hidden } = splitFocus(focus);
  const summary = summariseFocus(focus);

  // ─── Client health ───────────────────────────────────────────────────────

  // Newest clients first: at two rows the card is a "who has just come on
  // board" glance, and the clients page is where the whole book is read. A
  // client with no activeSince recorded sorts last rather than to the top.
  const healthRows: HealthRow[] = [...activeClients]
    .sort(
      (a, b) =>
        (b.activeSince?.getTime() ?? -Infinity) -
          (a.activeSince?.getTime() ?? -Infinity) ||
        a.clinicName.localeCompare(b.clinicName),
    )
    .slice(0, HEALTH_ROWS)
    .map((client) => ({
      id: client.id,
      clinicName: client.clinicName,
      detail: ["Active", client.packageName ?? "No package set"].join(" · "),
      health: computeHealth(client, client.reports),
    }));

  // ─── Pipeline snapshot ───────────────────────────────────────────────────

  const slices = OPEN_STAGES.map((stage) => ({
    stage,
    label: LEAD_STAGE_SHORT_LABELS[stage],
    value: openLeads
      .filter((l) => l.stage === stage)
      .reduce((s, l) => s + (l.estValue ?? 0), 0),
  }));


  return (
    <div className="dash-compact max-md:pt-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        {/* min-w-0 so the quote below can wrap: a flex item's automatic minimum
            size is its content, so without this a long motivational line sets
            this column's width and runs the header off the side of the page
            rather than breaking. The basis is the width the column asks for
            before it gives up the row — narrower than that and the actions
            beside it wrap to their own line instead of squeezing the quote into
            a column three words wide — and max-w keeps a wrapped quote to a
            readable measure on a wide screen rather than one very long line. */}
        <div className="min-w-0 flex-1 basis-80 sm:max-w-2xl">
          {/* Rolled here, on the server, on every request — the page is
              force-dynamic, so this is a new greeting on every load and
              refresh. The browser only overrides it if the server's clock put
              it in the wrong part of the day. */}
          <Greeting
            serverGreeting={greetingFor(now.getHours(), now.getDay())}
          />
          {/* Suspended on its own, because the first load of a new day pays
              for a model call and the rest of the dashboard should not wait
              behind a quotation. Every load after it reads the cached row and
              resolves immediately. */}
          <Suspense fallback={<MotivationalLineFallback />}>
            <MotivationalLine />
          </Suspense>
        </div>
        <PageActions className="flex items-center gap-3">
          {/* On a big monitor the toggle sits up here with the other
              controls; below that it has a row of its own under the title. */}
          <div className="hidden wide:block">
            <ChannelToggle channel={channel} cookie={DASHBOARD_CHANNEL_COOKIE} label="Dashboard channel" />
          </div>
          <BusinessHoursChip />
          <Link href="/clients/new" className="btn-primary">
            <Icon name="plus" className="h-4 w-4" />
            New client
          </Link>
        </PageActions>
      </div>

      {/* Which channel the four cards count, remembered per browser. The rest
          of the page is the same on every channel. */}
      <div className={`mt-6 flex flex-wrap items-center justify-between gap-3 max-md:mt-8 ${bounceWarning ? "wide:justify-end" : "wide:hidden"}`}>
        <div className="wide:hidden">
          <ChannelToggle channel={channel} cookie={DASHBOARD_CHANNEL_COOKIE} label="Dashboard channel" />
        </div>
        {bounceWarning && (
          <Link
            href="/pipeline?channel=email&tab=all"
            className="inline-flex items-center gap-1.5 rounded-full border border-bad/30 bg-bad-soft px-3 py-1 text-xs font-medium text-bad"
            title={`${bounceWarning.bounced} of ${bounceWarning.sent} first emails bounced in the last ${REPLY_RATE_WINDOW_DAYS} days`}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-bad" aria-hidden />
            Bounce rate {bounceWarning.percent!.toFixed(1)}% in {REPLY_RATE_WINDOW_DAYS} days — above {BOUNCE_WARN_PERCENT}%, check your addresses
          </Link>
        )}
      </div>

      {/* On a phone all four cards sit in a 2×2 grid, each drawn compact
          (KpiCard) so the four read at once without scrolling. */}
      <div className="mt-4 grid grid-cols-2 gap-6 max-md:gap-3 lg:grid-cols-4 wide:mt-5 wide:gap-4">
        {kpis.map((kpi, i) => (
          <KpiCard key={`${channel}-${kpi.label}`} kpi={kpi} tone={KPI_TONES[i]} />
        ))}
      </div>

      {/* The two cards match heights while Now is collapsed, and the row is as
          tall as whichever is naturally taller — either can be: business hours
          is always four rows, Now varies with its banner. So the default
          stretch applies to both and neither one leads.

          Expanded, Now is showing a list it was never sized for and business
          hours should not be dragged along with it, so items-start hands both
          cards back their natural heights. Now keeps self-stretch through
          that, which is what still lifts a short expanded list — one hidden
          row, say — up to the height of business hours beside it.

          The flag comes off the data attribute TodaysFocus sets from the state
          behind its own "View all" toggle. */}
      <div className="mt-5 grid items-stretch gap-6 max-md:mt-7 max-md:gap-7 has-[[data-focus-expanded]]:items-start lg:grid-cols-2 max-md:grid-cols-1 wide:mt-4 wide:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] wide:gap-4">
        <section className="card self-stretch p-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="display text-xl font-semibold">Now</h2>
            {/* Nothing wrong is stated quietly: a muted pill whose only colour
                is the dot. Something overdue keeps the red — an understated
                alert is not an alert — but takes the same pill, so the two
                states are one object in two tones rather than two objects. */}
            <span
              className={`inline-flex h-[24px] items-center gap-1.5 rounded-full px-2.5 text-[12px] font-medium ${
                summary.overdue > 0
                  ? "bg-bad-soft text-bad"
                  : "bg-wash text-muted"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  summary.overdue > 0 ? "bg-bad" : "bg-ok"
                }`}
                aria-hidden
              />
              {summary.overdue > 0
                ? `${summary.overdue} overdue`
                : "Nothing overdue"}
            </span>
          </div>

          {/* The banner is the one lit surface inside a white card: a shallow
              blue gradient with a pale edge, so the headline sits on glass
              rather than on a flat tint.

              On a phone the banner and the list below give way to three rows
              of the same glass (NowRows). */}
          <div className="mt-4 md:hidden">
            <Suspense fallback={<NowRowsFallback />}>
              <PhoneNow summary={summary} total={focus.length} />
            </Suspense>
          </div>
          <div className="max-md:hidden">
          <div className="glass-panel mt-4 max-md:mt-5 flex items-center gap-4 !rounded-[18px] p-4">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--glass-chip-strong)] text-accent shadow-[0_1px_2px_rgba(28,27,39,0.07)]">
              <Icon name="bell" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold">
                {summary.headline}
              </span>
              <span className="mt-0.5 block truncate text-xs text-muted">
                {summary.detail}
              </span>
            </span>
            {summary.cta && (
              <Link
                href={summary.cta.href}
                className="btn h-[34px] shrink-0 px-3.5 text-xs"
              >
                {summary.cta.label}
                <Icon name="chevronRight" className="h-3.5 w-3.5" />
              </Link>
            )}
          </div>

          <h3 className="mb-2 mt-5 max-md:mb-3 max-md:mt-6 text-sm font-semibold">Today&rsquo;s focus</h3>
          <TodaysFocus visible={visible} hidden={hidden} />
          </div>
        </section>

        {/* The one dark surface on the dashboard, and it earns it by being
            about somewhere else: every other card counts this agency's own
            records, and this one is four clocks in other people's daylight.
            Text goes to white and its supporting tiers to white at reduced
            opacity — .text-muted is a grey mixed for paper. */}
        <section className="hero-navy flex flex-col p-5">
          {/* Layer 1 of 3. The map is the bottom of the stack and the only
              thing in the section that is absolutely positioned — it spans the
              whole field, is cut by the container's radius, and fades on every
              edge so it is embedded in the glass rather than pasted onto it. */}
          <UsNightMap />

          {/* Layers 2 and 3 — header, then tiles — share one relative wrapper,
              which is what lifts them clear of the map without either needing a
              z-index of its own.

              It is a column with the tiles pushed to the bottom, so whatever
              height this panel is handed by the card beside it becomes open
              space between the header and the tiles — and that space is where
              the country shows. Without it the tiles sit straight under the
              header and the spare room piles up under them instead, over the
              one part of the picture worth seeing.

              The section is the flex parent and this is flex-1, rather than
              this being h-full: a percentage height has to resolve against a
              parent that has one, and a grid item stretched to its row does
              not reliably hand its children that. Flex sizing does not care. */}
          <div className="relative md:hidden">
            <h2 className="sr-only">US business hours</h2>
            <BusinessHoursStrip />
          </div>
          <div className="relative flex flex-1 flex-col max-md:hidden">
            <div className="flex items-center justify-between gap-3">
              <h2 className="display flex items-center gap-3 text-xl font-semibold text-white">
                <span
                  className="glass-mark-dark h-9 w-9"
                  style={
                    {
                      "--mark-tint": "rgba(126, 176, 245, 0.5)",
                      "--mark-tint-soft": "rgba(126, 176, 245, 0.12)",
                    } as React.CSSProperties
                  }
                >
                  <Icon
                    name="clock"
                    className="h-[18px] w-[18px] text-hero-ink"
                  />
                </span>
                US business hours
              </h2>
              <span className="text-xs text-white/60 wide:hidden">Mon–Fri · 9–5 local</span>
              <span className="hidden wide:inline">
                <NextOpenLine leadCounts={zoneLeadCounts} />
              </span>
            </div>
            <div className="mt-auto pt-4">
              <BusinessHoursPanel leadCounts={zoneLeadCounts} />
            </div>
          </div>
        </section>
      </div>

      {/* These three always stand level, in every state — an empty feed, a
          single client row and the donut all end up the same height as the
          tallest of them, which is the pipeline card now that it carries a
          strip of counts under its chart. None of them expands in place, so
          there is nothing to make it conditional on: all three "View all"
          links leave for a page of their own.

          The stretch reaches the bordered card directly because each section
          carries .card itself and is the grid item — no wrapper in between to
          stretch instead and leave the visible card floating short inside it. */}
      {/* Below the wide breakpoint: the three cards side by side, as they
          always were. From it up: Client health, Pipeline snapshot and Recent
          activity under Now — the first two side by side, activity across
          beneath them — and a mini Ask Iman down the right, under US business
          hours — placed by grid position, so the
          narrower layout's order is untouched. */}
      <div className="mt-5 grid items-stretch gap-6 lg:grid-cols-3 max-md:grid-cols-1 wide:mt-4 wide:grid-cols-[minmax(0,2.5fr)_minmax(0,2.5fr)_minmax(0,7fr)] wide:gap-4">
        <section className="card p-6 wide:px-6 wide:py-5 wide:col-span-2 wide:col-start-1 wide:row-start-2">
          <div className="mb-1 flex items-center justify-between gap-3">
            <h2 className="display text-xl font-semibold">Recent activity</h2>
            <Link href="/activity" className="text-xs font-medium text-accent hover:underline">
              View all
            </Link>
          </div>
          <ActivityFeed
            entries={activity.map((a) => ({
              id: a.id,
              kind: a.kind,
              summary: a.summary,
              createdAt: a.createdAt,
              undoChangeId: undoIds.get(a.id) ?? null,
              href: a.clientId
                ? `/clients/${a.clientId}`
                : a.leadId
                  ? `/pipeline/${a.leadId}`
                  : null,
            }))}
            now={now}
            illustrateEmpty
          />
        </section>

        <section className="card p-6 wide:px-6 wide:py-5 wide:col-start-1 wide:row-start-1">
          <div className="mb-1 flex items-center justify-between gap-3">
            <h2 className="display text-xl font-semibold">Client health</h2>
            <Link href="/clients" className="text-xs font-medium text-accent hover:underline">
              View all
            </Link>
          </div>
          <ClientHealthList rows={healthRows} />
        </section>

        <section className="card p-6 wide:px-6 wide:py-5 wide:col-start-2 wide:row-start-1">
          <div className="mb-5 flex items-center justify-between gap-3">
            <h2 className="display text-xl font-semibold">Pipeline snapshot</h2>
            <Link href="/pipeline" className="text-xs font-medium text-accent hover:underline">
              View pipeline
            </Link>
          </div>
          <PipelineDonut slices={slices} total={pipelineValue} />
        </section>

        {/* The mini Ask Iman: only on a big monitor. Its card is as tall as
            the stack beside it and never taller — the chat scrolls inside. */}
        <section aria-label="Ask Iman" className="card relative hidden min-h-[420px] overflow-visible wide:col-start-3 wide:row-span-2 wide:row-start-1 wide:block">
          <div className="absolute inset-0 flex flex-col px-5 pb-4 pt-5">
            <CopilotPage initialConversations={conversations} compact />
          </div>
        </section>
      </div>
    </div>
  );
}

// The phone's Now rows. The two email counts are the Pipeline's own — the same
// rows, so a number here is the number of cards its button opens on.
async function PhoneNow({ summary, total }: { summary: ReturnType<typeof summariseFocus>; total: number }) {
  const [view, inPipeline] = await Promise.all([loadEmailView(), emailPipelineIds()]);
  const live = view.rows.filter((r) => inPipeline.has(r.id) && r.stage !== "LOST");
  const due = live.filter((r) => r.followUpDueToday);
  const ready = live.filter((r) => r.status === "ready");
  const rows: NowRow[] = [
    {
      key: "due",
      n: due.length,
      label: due.length === 1 ? "Follow-up due" : "Follow-ups due",
      detail: due[0] ? `Next up: ${due[0].shortName}` : "",
      empty: "No follow-ups due",
      href: "/pipeline?channel=email&tab=due",
      hue: "var(--c-accent)",
    },
    {
      key: "ready",
      n: ready.length,
      label: ready.length === 1 ? "Email ready to send" : "Emails ready to send",
      detail: ready[0] ? `Next up: ${ready[0].shortName}` : "",
      empty: "No new emails ready",
      href: "/pipeline?channel=email&tab=ready",
      hue: "var(--c-teal)",
    },
    {
      key: "tasks",
      n: summary.overdue || total,
      label: summary.overdue > 0 ? (summary.overdue === 1 ? "Item overdue" : "Items overdue") : "On today\u2019s list",
      detail: summary.detail.replace(/\.$/, ""),
      empty: "Nothing else due today",
      href: summary.cta?.href ?? "/activities",
      hue: summary.overdue > 0 ? "var(--c-bad)" : "var(--c-warn)",
    },
  ];
  return <NowRows rows={rows} />;
}

// Three panes of the rows' own height, so nothing below moves as they arrive.
function NowRowsFallback() {
  return (
    <div className="space-y-1.5" aria-hidden>
      {[0, 1, 2].map((i) => (
        <div key={i} className="glass-panel h-[57px]" />
      ))}
    </div>
  );
}

// The Email view's four numbers. Only read when the Email view is showing.
async function loadEmailCards(now: Date, monthStart: Date, nextMonthStart: Date) {
  const [inboxes, sentToday, firstSends, booked, sentAllTime] = await Promise.all([
    loadInboxes(),
    sentTodayByInbox(now),
    // Email 1 in the last 30 days: the cohort the reply and bounce rates are
    // counted over.
    prisma.emailSend.findMany({
      where: { step: 0, sentAt: { gte: daysAgo(now, REPLY_RATE_WINDOW_DAYS) } },
      select: { sentAt: true, bouncedAt: true, lead: { select: { emailRepliedAt: true } } },
    }),
    // Email leads that moved to Discovery Call Booked — or past it — this
    // month, by the date their stage last changed.
    prisma.lead.count({
      where: {
        channel: "email",
        archived: false,
        stage: { in: [...LINKEDIN_ENGAGED_STAGES] },
        stageChangedAt: { gte: monthStart, lt: nextMonthStart },
      },
    }),
    prisma.emailSend.count(),
  ]);
  return {
    inboxes: inboxes.length,
    sentAllTime,
    sent: {
      sent: Object.values(sentToday).reduce((a, b) => a + b, 0),
      limit: inboxes.reduce((a, i) => a + i.dailyLimit, 0),
    },
    replies: emailReplyRate(firstSends, now),
    bounce: bounceRate(firstSends, now),
    callsBooked: booked,
  };
}
