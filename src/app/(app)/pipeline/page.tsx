import PageActions from "@/components/PageActions";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { PIPELINE_DEFAULT_WHERE, PIPELINE_SCORING_REJECTED_WHERE } from "@/lib/liveLeadWhere";
import { leadScore, leadTier, leadVerdictBadge } from "@/lib/leadScore";
import { FIRST_MESSAGE_MECHANISMS } from "@/lib/outreachSequence";
import { setMessageMechanism } from "@/lib/actions/outreachSequence";
import KanbanBoard, { KanbanLead } from "@/components/KanbanBoard";
import LeadTable from "@/components/LeadTable";
import { loadPipelineSettings } from "@/lib/pipelineSettingsStore";
import { stepCostPerCandidate } from "@/lib/pipelineSettings";
import MechanismPicker from "@/components/MechanismPicker";
import { cookies } from "next/headers";
import ChannelToggle from "@/components/ChannelToggle";
import EmailLeadTable, { EmailLeadRow } from "@/components/EmailLeadTable";
import { PIPELINE_CHANNEL_COOKIE, PIPELINE_EMAIL_TAB_COOKIE, PIPELINE_LINKEDIN_STAGE_COOKIE, readPipelinePageChannel } from "@/lib/emailChannel";
import { loadEmailView } from "@/lib/emailWorkflowRead";
import { JobProgressFor } from "@/components/JobProgress";
import { emailPipelineIds } from "@/lib/emailBucketsRead";
import CallList from "@/components/CallList";
import { loadCallList } from "@/lib/emailBucketsRead";
import { fmtCredits } from "@/lib/emailCheck";
import StarterCopyBanner from "@/components/StarterCopyBanner";

export const dynamic = "force-dynamic";

export default async function PipelinePage({
  searchParams,
}: {
  searchParams: { view?: string; scoring?: string; channel?: string; tab?: string; stage?: string };
}) {
  // Which channel the page shows: the one a link names (?channel=, from a
  // Dashboard card), else Email unless this browser last chose LinkedIn
  // (src/components/ChannelToggle.tsx).
  const channel = readPipelinePageChannel(searchParams.channel ?? cookies().get(PIPELINE_CHANNEL_COOKIE)?.value);
  if (channel === "email") return <EmailPipeline tab={searchParams.tab ?? cookies().get(PIPELINE_EMAIL_TAB_COOKIE)?.value} />;
  if (channel === "call") return <CallPipeline />;

  // The table is what loads. It is the view that answers the questions asked
  // most often of a pipeline — who is where, what is scored, what is due — and
  // it is the one that reads at forty rows as well as at four. The board is a
  // press away and is still where a stage gets changed by dragging.
  const view =
    searchParams.view === "board"
      ? "board"
      : searchParams.view === "untagged"
        ? "untagged"
        : "table";
  // Leads flagged "Rejected by new scoring" are out of the default view and
  // found with their own filter (see src/lib/liveLeadWhere.ts).
  const scoringRejected = searchParams.scoring === "rejected";
  const recrawlCost = stepCostPerCandidate("websiteContent", await loadPipelineSettings());
  const [leads, scoringRejectedCount] = await Promise.all([
    prisma.lead.findMany({
      where: {
        ...(scoringRejected ? PIPELINE_SCORING_REJECTED_WHERE : PIPELINE_DEFAULT_WHERE),
        channel: "linkedin",
      },
      orderBy: { updatedAt: "desc" },
    }),
    prisma.lead.count({ where: { ...PIPELINE_SCORING_REJECTED_WHERE, channel: "linkedin" } }),
  ]);

  // Every first message that has actually gone out, with the reply mark from
  // the lead it went to. Two questions come off this one read: which kind of
  // opener gets answered more often, and which sent messages never got tagged.
  const firstMessages = await prisma.outreachMessage.findMany({
    where: { step: "FIRST_MESSAGE", sentAt: { not: null } },
    orderBy: { sentAt: "desc" },
    select: {
      id: true,
      leadId: true,
      content: true,
      messageMechanism: true,
      sentAt: true,
      lead: { select: { clinicName: true, repliedAt: true } },
    },
  });

  // The backfill list: sent, and carrying nothing this build recognises. Read
  // off the same rows rather than as a second query, because "untagged" has to
  // mean the same thing here as it does in the count beside the tab.
  const untagged = firstMessages.filter(
    (m) =>
      !(FIRST_MESSAGE_MECHANISMS as readonly string[]).includes(
        m.messageMechanism ?? "",
      ),
  );

  const serialized: KanbanLead[] = leads.map((l) => ({
    id: l.id,
    clinicName: l.clinicName,
    contactName: l.contactName,
    leadSource: l.leadSource,
    stage: l.stage,
    estValue: l.estValue,
    nextFollowUp: l.nextFollowUp ? l.nextFollowUp.toISOString() : null,
    createdAt: l.createdAt.toISOString(),
    linkedinUrl: l.linkedinUrl,
    companyLinkedinUrl: l.companyLinkedinUrl,
    connectionRequestSentAt: l.connectionRequestSentAt
      ? l.connectionRequestSentAt.toISOString()
      : null,
    // Derived here so the board and table stay presentational.
    icpTier: leadTier(l),
    icpVerdict: leadVerdictBadge(l),
    icpScore: (() => {
      const s = leadScore(l);
      return s ? `${s.total}/${s.max}` : null;
    })(),
  }));

  return (
    <div className="wide-format">
      <div className="flex items-end justify-between md:max-lg:flex-wrap md:max-lg:gap-y-3 max-md:flex-col max-md:items-stretch max-md:gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="display text-[32px] font-semibold">Pipeline</h1>
            <ChannelToggle channel="linkedin" callEnabled />
          </div>
          <p className="helper-text page-sub mt-1.5 text-sm text-muted">
            Clinics in play — every one of them scored before it got here
          </p>
        </div>
        <div className="flex items-center gap-2 wide:[&_.segment-item]:!h-7 wide:[&_.segment-item]:!text-[13px]">
          {/* Table first, because table is what loads. A toggle whose second
              item is the default reads as though the first one were. */}
          <div className="segment">
            <Link
              href="/pipeline"
              className={`segment-item ${view === "table" && !scoringRejected ? "segment-item-on" : ""}`}
            >
              Table
            </Link>
            <Link
              href="/pipeline?view=board"
              className={`segment-item ${view === "board" ? "segment-item-on" : ""}`}
            >
              Board
            </Link>
            {/* Only while there is something to do here. A filter that is
                permanently empty is a tab that permanently says zero. */}
            {(untagged.length > 0 || view === "untagged") && (
              <Link
                href="/pipeline?view=untagged"
                className={`segment-item ${view === "untagged" ? "segment-item-on" : ""}`}
              >
                Untagged{" "}
                <span className="num ml-1 opacity-70">{untagged.length}</span>
              </Link>
            )}
            {(scoringRejectedCount > 0 || scoringRejected) && (
              <Link
                href="/pipeline?scoring=rejected"
                className={`segment-item ${scoringRejected ? "segment-item-on" : ""}`}
              >
                <span className="max-md:hidden">Rejected by new scoring</span>
                <span className="md:hidden">Rejected</span>{" "}
                <span className="num ml-1 opacity-70">{scoringRejectedCount}</span>
              </Link>
            )}
          </div>
          {/* Imports live in Discovery now — nothing lands in the pipeline
              without a score, so bulk-adding straight to it is gone. */}
          {/* On a phone these two go into the top bar's ⋯ menu; the view
              toggle stays, because it is how the page is read. */}
          <PageActions className="contents">
            {/* A plain link rather than a Link: it is a file download, not a
                page, and the route answers with an attachment. */}
            <a href="/api/pipeline/export" download className="btn">
              Export for review
            </a>
            <Link href="/discovery" className="btn">
              Discovery
            </Link>
            <Link href="/pipeline/new" className="btn-primary">
              New lead
            </Link>
          </PageActions>
        </div>
      </div>

      {scoringRejected && (
        <div className="card mb-4 px-5 py-4 text-xs leading-relaxed max-md:px-3">
          <p className="font-medium">Rejected by new scoring</p>
          <p className="helper-text mt-0.5 text-muted">
            Flagged when new scoring was applied to existing records. They are
            hidden from the default view, Outreach and the dashboard until the
            apply is reverted in Settings → Pipeline.
          </p>
          <ul className="mt-2 space-y-1">
            {leads.map((l) => (
              <li key={l.id} className="break-words">
                <Link href={`/pipeline/${l.id}`} className="font-medium hover:underline">
                  {l.clinicName}
                </Link>
                <span className="text-muted"> — {l.scoringRejectedReason ?? "no reason recorded"}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-8 max-md:mt-4 wide:mt-4">
        {view === "board" ? (
          <KanbanBoard leads={serialized} />
        ) : view === "untagged" ? (
          <UntaggedFirstMessages rows={untagged} />
        ) : (
          <LeadTable key={searchParams.stage ?? ""} leads={serialized} recrawlCostPerClinic={recrawlCost} initialStage={searchParams.stage ?? cookies().get(PIPELINE_LINKEDIN_STAGE_COOKIE)?.value} />
        )}
      </div>
    </div>
  );
}

// The Email view: the clinics on the email channel, built around the one
// thing to do next. Cold email goes out by hand from Gmail: the rows that are
// Ready, or have a follow-up due, carry the buttons to open it in Gmail, copy
// it and mark it sent. Every status is worked out by src/lib/emailWorkflow.ts.
async function EmailPipeline({ tab }: { tab?: string }) {
  const [view, inPipeline] = await Promise.all([loadEmailView(), emailPipelineIds()]);
  const { counters, starters, check } = view;
  // Only the leads the contact finder routed here (an owner or front-desk
  // address), or already written to — src/lib/emailBuckets.ts.
  const rows = view.rows.filter((r) => inPipeline.has(r.id));

  // Lost leads count in neither card: they are hidden from the Email view
  // unless its Lost filter is picked.
  const live = rows.filter((r) => r.stage !== "LOST");
  const ready = live.filter((r) => r.status === "ready").length;
  const due = live.filter((r) => r.followUpDueToday).length;
  const overBudget = check.used > check.budget;

  return (
    <div>
      <div className="flex items-end justify-between max-md:flex-col max-md:items-stretch max-md:gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="display text-[32px] font-semibold wide:text-2xl">Pipeline</h1>
            <ChannelToggle channel="email" callEnabled />
          </div>
          <p className="helper-text mt-1.5 text-sm text-muted wide:mt-1 wide:text-xs">
            Email leads with an owner or front-desk address — the contact finder routes them here; anything it can&apos;t finish is in{" "}
            <Link href="/outreach" className="underline">Needs you</Link>
          </p>
        </div>
        {/* On a phone these go behind the top bar's ⋯: the list is what the
            page is opened for. Needs you is linked from the line above on a
            desktop, so it is in the menu only where that line is not. */}
        <PageActions className="flex items-center gap-2 wide:[&_.btn-primary]:!h-8 wide:[&_.btn-primary]:!px-3.5 wide:[&_.btn-primary]:!text-[13px] wide:[&_.btn]:!h-8 wide:[&_.btn]:!px-3 wide:[&_.btn]:!text-[13px]">
          <Link href="/discovery/import/clinic" className="btn-primary justify-center">
            Find clinics
          </Link>
          <Link href="/outreach?channel=email" className="btn md:hidden">
            Needs you
          </Link>
          <Link href="/pipeline/new" className="btn md:hidden">
            New lead
          </Link>
        </PageActions>
      </div>

      {/* A phone's version of the cards below: each inbox against its limit in
          one slim strip. Ready and Due today are the list's own chips, a
          line further down. */}
      {counters.length > 0 && (
        <div className="card mt-3 grid grid-cols-[repeat(auto-fit,minmax(120px,1fr))] gap-x-5 gap-y-3 px-4 py-3 md:hidden">
          {counters.map((c) => (
            <InboxMeter key={c.id} label={c.short} used={c.sent} limit={c.limit} />
          ))}
        </div>
      )}

      {/* Today at a glance: what can go now, what is due, and each inbox and
          the check budget against their limits. */}
      <div className={`mt-6 grid grid-cols-2 gap-3 md:grid-cols-[repeat(auto-fit,minmax(180px,1fr))] wide:mt-4 wide:gap-2.5 ${counters.length > 0 ? "max-md:hidden" : ""}`}>
        <StatCard label="Ready to send" value={String(ready)} tone={ready > 0 ? "text-teal" : "text-ink"} />
        <StatCard label="Follow-ups due today" value={String(due)} tone={due > 0 ? "text-warn" : "text-ink"} />
        {counters.length === 0 ? (
          <Link href="/settings/email" className="card card-interactive flex flex-col justify-center gap-1 px-4 py-3.5">
            <span className="text-sm font-medium text-bad">No sending inboxes</span>
            <span className="text-xs text-muted">Add one in Settings → Email</span>
          </Link>
        ) : (
          counters.map((c) => (
            <MeterCard
              key={c.id}
              label={`${c.short} · sent today`}
              title={c.address}
              used={c.sent}
              limit={c.limit}
              bar="bg-accent"
            />
          ))
        )}
        <MeterCard
          label="Instantly credits"
          note={check.hasKey ? null : "No API key yet"}
          used={check.used}
          limit={check.budget}
          bar={overBudget ? "bg-bad" : "bg-teal"}
          fmt={fmtCredits}
        />
      </div>

      {starters.length > 0 && <StarterCopyBanner remaining={starters} className="mt-6" />}
      <JobProgressFor source="contact-finder" className="mt-6" />

      <div className="mt-8 max-md:mt-4 wide:mt-4">
        {rows.length === 0 ? (
          <div className="card px-6 py-12 text-center">
            <p className="text-sm font-medium text-ink">No email leads yet</p>
            <p className="helper-text mx-auto mt-1 max-w-sm text-sm text-muted">
              Clinics found with Clinic-first search land here once they are
              scored, or move a lead here from its page.
            </p>
            <Link href="/discovery/import/clinic" className="btn-primary mt-5">
              Find clinics
            </Link>
          </div>
        ) : (
          <EmailLeadTable rows={rows} initialTab={tab} />
        )}
      </div>
    </div>
  );
}

// The Call list: a plain list to work down, not a dialer.
async function CallPipeline() {
  const rows = await loadCallList();
  return (
    <div>
      <div className="flex items-center gap-3">
        <h1 className="display text-[32px] font-semibold wide:text-2xl">Call list</h1>
        <ChannelToggle channel="call" callEnabled />
      </div>
      <p className="helper-text mt-1.5 text-sm text-muted">
        Warm leads first, then contact forms gone unanswered, then clinics with no email and no form
      </p>
      <CallList rows={rows} />
    </div>
  );
}

function StatCard({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <div className="card flex flex-col gap-1 px-4 py-3.5 wide:gap-0.5 wide:py-2.5">
      <span className="text-sm text-muted wide:text-xs">{label}</span>
      <span className={`num text-2xl font-semibold wide:text-xl ${tone}`}>{value}</span>
    </div>
  );
}

// One inbox in the phone's strip: its name, what it has sent today, and a
// thin bar. The dot of colour is the bar's: blue until the limit, red past it.
function InboxMeter({ label, used, limit }: { label: string; used: number; limit: number }) {
  const over = used > limit;
  const pct = limit > 0 ? Math.min(100, (used / limit) * 100) : 0;
  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate text-[13px] text-muted">{label}</span>
        <span className={`num text-[15px] font-semibold ${over ? "text-bad" : "text-ink"}`}>
          {used}
          <span className="text-[13px] font-normal text-muted">/{limit}</span>
        </span>
      </div>
      <div className="mt-1.5 h-1 rounded-[2px] bg-line/70" aria-hidden>
        <div className={`h-1 rounded-[2px] ${over ? "bg-bad" : "bg-accent"}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

// A count against its limit, as a number and a bar. Over the limit reads red.
function MeterCard({
  label,
  title,
  used,
  limit,
  bar,
  fmt = String,
  note = null,
}: {
  label: string;
  note?: string | null;
  title?: string;
  used: number;
  limit: number;
  bar: string;
  fmt?: (n: number) => string;
}) {
  const over = used > limit;
  const pct = limit > 0 ? Math.min(100, (used / limit) * 100) : 0;
  return (
    <div className="card flex flex-col gap-2 px-4 py-3.5 wide:gap-1 wide:py-2.5" title={title}>
      <span className="truncate text-sm text-muted wide:text-xs">{label}</span>
      <div className="flex items-center gap-3">
        <span className={`num text-lg font-semibold wide:text-base ${over ? "text-bad" : "text-ink"}`}>
          {fmt(used)}
          <span className="text-sm font-normal text-muted">/{limit}</span>
        </span>
        <div className="h-1.5 flex-1 rounded-full bg-line/70" aria-hidden>
          <div className={`h-1.5 rounded-full ${over ? "bg-bad" : bar}`} style={{ width: `${pct}%` }} />
        </div>
      </div>
      {note && <span className="text-xs text-muted wide:text-[11px]">{note}</span>}
    </div>
  );
}

// The backfill list. Sent first messages carrying no opener type, each with the
// same select the lead page shows, so tagging the backlog is one pass down one
// page rather than eighteen visits to eighteen leads.
//
// Deliberately not auto-classified. A model reading these back and guessing
// which kind of opener each was would fill the column with its own guesses and
// make the comparison a measurement of those guesses; the whole value of the
// column is that a person who was there said so.
function UntaggedFirstMessages({
  rows,
}: {
  rows: {
    id: string;
    leadId: string;
    content: string;
    messageMechanism: string | null;
    sentAt: Date | null;
    lead: { clinicName: string; repliedAt: Date | null };
  }[];
}) {
  if (rows.length === 0) {
    return (
      <div className="card px-6 py-8 text-center">
        <p className="text-sm font-medium text-ink">Nothing left untagged</p>
        <p className="helper-text mt-1 text-sm text-muted">
          Every first message that has gone out says which kind of opener it
          was, so the comparison above is reading all of them.
        </p>
      </div>
    );
  }

  return (
    <div className="card divide-y divide-line">
      <div className="px-6 py-4">
        <p className="text-sm font-medium text-ink">
          Sent first messages with no opener type
        </p>
        <p className="helper-text mt-1 text-sm text-muted">
          These went out before the type was recorded, so they are in neither
          group above. Read the opening line and tag it — nothing is guessed for
          you, because a guess in this column is what would make the comparison
          meaningless.
        </p>
      </div>
      {rows.map((row) => (
        <div key={row.id} className="px-6 py-4">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <Link
              href={`/pipeline/${row.leadId}`}
              className="text-sm font-medium text-ink hover:text-accent"
            >
              {row.lead.clinicName}
            </Link>
            <span className="num text-xs text-muted">
              {row.sentAt
                ? `Sent ${row.sentAt.toLocaleDateString("en-US", {
                    month: "short",
                    day: "numeric",
                  })}`
                : ""}
              {row.lead.repliedAt ? " · replied" : ""}
            </span>
          </div>
          {/* The opener, which is the thing being judged. The rest of the
              message ends in a question either way, so it decides nothing. */}
          <p className="mt-1.5 text-sm leading-relaxed text-muted">
            {row.content.length > 220
              ? `${row.content.slice(0, 220)}…`
              : row.content}
          </p>
          <div className="mt-2.5">
            <MechanismPicker
              value={null}
              set={setMessageMechanism.bind(null, row.leadId, row.id)}
            />
          </div>
        </div>
      ))}
    </div>
  );
}
