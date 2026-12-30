import { Flag } from "@/lib/kpi";
import {
  CONCEPT_STATUS_LABELS,
  ConceptStatus,
  CREATIVE_STATUS_LABELS,
  CREATIVE_TYPE_LABELS,
  CreativeStatus,
  CreativeType,
  RESEARCH_NOTE_TYPE_LABELS,
  ResearchNoteType,
} from "@/lib/adhub";
import { CALL_STATUS_LABELS, CallStatus } from "@/lib/calls";
import {
  DISCOVERY_SOURCE_LABELS,
  DISCOVERY_STATUS_LABELS,
  DISCOVERY_STATUS_MEANINGS,
  DiscoveryStatus,
} from "@/lib/discovery";
import {
  HEALTH_ACTIONS,
  HEALTH_LABELS,
  HealthStatus,
  Trend,
} from "@/lib/health";
import { ICP_TIER_ACTIONS, ICP_TIER_LABELS, IcpTier } from "@/lib/icp";
import {
  EMAIL_LEAD_STATUS_LABELS,
  EmailLeadStatus,
  TALKING_ON_LINKEDIN_BLOCK,
  TALKING_ON_LINKEDIN_LABEL,
} from "@/lib/emailChannel";
import {
  APIFY_SEARCH_STATUS_MEANINGS,
  ApifySearchStatus,
  searchStatusLabel,
} from "@/lib/apifySearchLog";
import { IconSparkles } from "@tabler/icons-react";
import Icon from "@/components/Icons";
import {
  CHECKLIST_STATUS_LABELS,
  ChecklistStatus,
  CLIENT_STATUS_LABELS,
  ClientStatus,
  LEAD_STAGE_LABELS,
  LeadStage,
} from "@/lib/constants";

// Pill-shaped status badges: colored dot on a soft tinted background.

type Tone =
  | "green"
  | "amber"
  | "red"
  | "blue"
  | "purple"
  | "teal"
  | "indigo"
  | "neutral";

const TONE_CLS: Record<Tone, { pill: string; dot: string }> = {
  green: { pill: "bg-ok-soft text-ok-on-soft", dot: "bg-ok" },
  amber: { pill: "bg-warn-soft text-warn-on-soft", dot: "bg-warn" },
  red: { pill: "bg-bad-soft text-bad-on-soft", dot: "bg-bad" },
  blue: { pill: "bg-accent-soft text-accent", dot: "bg-accent" },
  purple: { pill: "bg-purple-soft text-purple", dot: "bg-purple" },
  teal: { pill: "bg-teal-soft text-teal", dot: "bg-teal" },
  indigo: { pill: "bg-indigo-soft text-indigo", dot: "bg-indigo" },
  neutral: { pill: "bg-line/70 text-muted", dot: "bg-muted" },
};

function Pill({
  tone,
  label,
  title,
}: {
  tone: Tone;
  label: string;
  title?: string;
}) {
  const cls = TONE_CLS[tone];
  return (
    <span
      title={title}
      className={`inline-flex h-[22px] items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-medium ${cls.pill}`}
    >
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${cls.dot}`} />
      {label}
    </span>
  );
}

// The second-look marker on a rejected candidate. It wears the AI treatment's
// violet and its sparkle rather than a status tone, because it is not a status:
// the candidate is still rejected, and this says a person might want to
// re-read why. Nothing acts on it — see src/lib/secondLook.ts.
//
// The reason is on the pill's title as well as printed beside it in the list,
// so the marker carries its own explanation wherever it ends up.
// The label is the same three words whichever rule found the flag. There are
// three of those rules and they mean different things — a near miss, a
// disqualified clinic whose categories cleared the bar anyway, thin reasoning —
// and a pill short enough to sit in a row of badges cannot say which without
// getting one of them wrong. The sentence beside it in the list says exactly
// which; this marks the row.
export function SecondLookBadge({
  reason,
  source,
}: {
  reason: string | null;
  source: string | null;
}) {
  // Which pass found it, in the same two words the breakdown uses for a scored
  // line, so "Computed" and "DeepSeek" mean one thing across the app.
  const found =
    DISCOVERY_SOURCE_LABELS[source === "assist" ? "assist" : "computed"];
  return (
    <span
      title={`${reason ?? "Flagged for a second look."} (${found})`}
      className="inline-flex h-[22px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-ai/10 px-2.5 text-xs font-medium text-ai"
    >
      <IconSparkles size={13} stroke={1.75} aria-hidden />
      Second look
    </span>
  );
}

// No Contact is neutral, and that is the point of it. Red is Lost — a clinic
// we pursued and did not win — and painting a lead red for having no email on
// it would say we tried and failed at something nobody has tried yet. Grey is
// the same reading the rejected discovery candidate gets: not a fault, just
// not moving.
const STAGE_TONES: Record<string, Tone> = {
  NEW: "blue",
  CONTACTED: "purple",
  DISCOVERY: "teal",
  PROPOSAL: "indigo",
  NEGOTIATING: "amber",
  WON: "green",
  LOST: "red",
  NO_CONTACT: "neutral",
};

export function StageBadge({ stage }: { stage: string }) {
  const label = LEAD_STAGE_LABELS[stage as LeadStage] ?? stage;
  return <Pill tone={STAGE_TONES[stage] ?? "neutral"} label={label} />;
}

// An email lead's status. Teal for ready to go, indigo while the email is
// still being written, amber for a check that waits on the operator, blue
// while the sequence runs, purple for a reply, red for a clinic on the
// suppression list — and neutral for no email and below A/B, which are facts
// about the record rather than faults.
const EMAIL_LEAD_TONES: Record<EmailLeadStatus, Tone> = {
  needs_opener: "indigo",
  needs_manual_opener: "amber",
  contact_form: "indigo",
  form_sent: "blue",
  check_email: "amber",
  check_contact: "amber",
  check_clinic_name: "amber",
  not_ab: "neutral",
  ready: "teal",
  in_sequence: "blue",
  replied: "purple",
  stopped: "red",
  no_email: "neutral",
};

export function EmailStatusBadge({ status }: { status: EmailLeadStatus }) {
  return <Pill tone={EMAIL_LEAD_TONES[status]} label={EMAIL_LEAD_STATUS_LABELS[status]} />;
}

// The same pill saying which email is up ("Follow-up 2") where the status alone
// would say the same thing on every card.
export function EmailStepBadge({ label, tone }: { label: string; tone: "blue" | "teal" | "amber" | "red" }) {
  return <Pill tone={tone} label={label} />;
}

// A candidate's place in the discovery queue. Blue and teal for work still in
// front of the queue, indigo for scored-but-undecided, green for the one that
// made it through — and neutral for a rejection, because being rejected is a
// decision the framework made and not a fault. Red is kept for Failed, which
// is the only one of the six that means something went wrong.
const DISCOVERY_TONES: Record<DiscoveryStatus, Tone> = {
  PENDING: "blue",
  ENRICHING: "teal",
  SCORED: "indigo",
  // Amber, not green: it cleared the bar, and it is waiting on somebody.
  QUALIFIED_NO_CONTACT: "amber",
  PROMOTED: "green",
  REJECTED: "neutral",
  FAILED: "red",
};

// An email candidate whose clinic is already talking to us on LinkedIn. Amber,
// because it is a hold rather than a verdict: the candidate is fine, and is
// never promoted to email while that conversation is the one under way.
export function TalkingOnLinkedinBadge() {
  return <Pill tone="amber" label={TALKING_ON_LINKEDIN_LABEL} title={TALKING_ON_LINKEDIN_BLOCK} />;
}

export function DiscoveryStatusBadge({ status }: { status: string }) {
  const known = status as DiscoveryStatus;
  const label = DISCOVERY_STATUS_LABELS[known] ?? status;
  return (
    <Pill
      tone={DISCOVERY_TONES[known] ?? "neutral"}
      label={label}
      title={DISCOVERY_STATUS_MEANINGS[known]}
    />
  );
}

export function ClientStatusBadge({ status }: { status: string }) {
  const label = CLIENT_STATUS_LABELS[status as ClientStatus] ?? status;
  const tone: Tone =
    status === "ACTIVE"
      ? "green"
      : status === "PAUSED"
        ? "amber"
        : status === "CHURNED"
          ? "red"
          : "blue";
  return <Pill tone={tone} label={label} />;
}

const TIER_TONES: Record<IcpTier, Tone> = {
  A: "green",
  B: "amber",
  C: "neutral",
  DISQUALIFIED: "red",
};

// The tier's colour on its own, for anything that needs to mark a tier without
// wearing a whole badge — the dots on Discovery's tier quick-filters. Read off
// the same table the badges use, so a tier is never two different greens.
export function icpTierDot(tier: IcpTier): string {
  return TONE_CLS[TIER_TONES[tier]].dot;
}

// Renders nothing for a lead that has never been scored — absence of a tier
// is not a C-tier.
//
// The compact views (Kanban cards, pipeline table) carry the tier's action as
// a hover title so it costs no space. Pass tooltip={false} where the action is
// already spelled out on screen.
export function IcpTierBadge({
  tier,
  tooltip = true,
  verdict = null,
}: {
  tier: IcpTier | null | undefined;
  tooltip?: boolean;
  // A rule rejection (ruleVerdictLabel in src/lib/leadScore.ts): shown in
  // place of "C-tier", which would contradict a high score beside it.
  verdict?: string | null;
}) {
  if (verdict) return <Pill tone={TIER_TONES.C} label={verdict} />;
  if (!tier) return null;
  const action = ICP_TIER_ACTIONS[tier];
  return (
    <Pill
      tone={TIER_TONES[tier]}
      label={ICP_TIER_LABELS[tier]}
      title={tooltip && action ? action : undefined}
    />
  );
}

// The short form for the Pipeline table, its phone cards and the board: one
// letter, "Disqualified" or "Rejected", so the column stays narrow. The score
// and the whole reason are in the title, and the lead page and scorecard keep
// the long badge above.
const TIER_SHORT: Record<IcpTier, string> = { A: "A", B: "B", C: "C", DISQUALIFIED: "Disqualified" };

export function IcpTierChip({
  tier,
  verdict = null,
  score = null,
}: {
  tier: IcpTier | null | undefined;
  // The full rule-rejection text (leadVerdictBadge), score included.
  verdict?: string | null;
  // "72/100", for the title.
  score?: string | null;
}) {
  if (verdict) return <Pill tone={TIER_TONES.C} label="Rejected" title={verdict} />;
  if (!tier) return null;
  const action = ICP_TIER_ACTIONS[tier];
  const title = [score, ICP_TIER_LABELS[tier]].filter(Boolean).join(" · ") + (action ? ` — ${action}` : "");
  return <Pill tone={TIER_TONES[tier]} label={TIER_SHORT[tier]} title={title} />;
}

// The score, big enough to read across a grid of cards — the number itself,
// with the tier's mark beside it and the tier's colour behind both.
//
// It carries the tier rather than repeating it in words: A green and burning,
// B amber and warm, C grey and cold, disqualified red and struck out. The
// status pill on the same card is what says where the candidate got to; this
// says how good it is, and the two never mean the same thing.
//
// A candidate nobody has scored gets a dash on the same neutral ground as a
// C-tier — deliberately quiet — because "not scored" is not a low score, and
// the title spells that out for anybody who hovers it.
const TIER_MARKS: Record<IcpTier, string> = {
  A: "flame",
  B: "sun",
  C: "snowflake",
  DISQUALIFIED: "ban",
};

export function IcpScoreBadge({
  tier,
  total,
  max,
}: {
  tier: IcpTier | null | undefined;
  total: number | null | undefined;
  max: number;
}) {
  const scored = total != null && tier != null;
  const cls = TONE_CLS[scored ? TIER_TONES[tier] : "neutral"];
  const action = scored ? ICP_TIER_ACTIONS[tier] : null;
  return (
    <span
      title={
        scored
          ? `${total} of ${max} — ${ICP_TIER_LABELS[tier]}${action ? `. ${action}` : ""}`
          : "Not scored yet — the next queue run decides this one"
      }
      className={`inline-flex h-[28px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 ${cls.pill}`}
    >
      {scored && (
        <Icon name={TIER_MARKS[tier]} className="h-[15px] w-[15px]" />
      )}
      <span className="num text-sm font-semibold leading-none">
        {scored ? total : "—"}
      </span>
      <span className="sr-only">
        {scored ? `out of ${max}, ${ICP_TIER_LABELS[tier]}` : "not scored yet"}
      </span>
    </span>
  );
}

// Ramping is the deliberate fourth colour: a client with too little reported
// history is neither good news nor bad, and painting it green or red would be
// inventing a reading the numbers do not support.
const HEALTH_TONES: Record<HealthStatus, Tone> = {
  HEALTHY: "green",
  NEEDS_ATTENTION: "amber",
  AT_RISK: "red",
  RAMPING: "neutral",
};

export function HealthBadge({
  status,
  reason,
}: {
  status: HealthStatus;
  reason?: string;
}) {
  return (
    <Pill
      tone={HEALTH_TONES[status]}
      label={HEALTH_LABELS[status]}
      title={reason ?? HEALTH_ACTIONS[status]}
    />
  );
}

const TREND_ICONS: Record<Trend, string> = {
  up: "arrowUp",
  down: "arrowDown",
  flat: "arrowRight",
};

const TREND_TITLES: Record<Trend, string> = {
  up: "Show rate up on the previous reported week",
  down: "Show rate down on the previous reported week",
  flat: "Show rate flat against the previous reported week",
};

// Direction of travel beside the badge. Colour is intentionally muted: the
// badge says how things are, this says which way they are going, and a green
// arrow on a red badge would fight it.
export function TrendArrow({ trend }: { trend: Trend | null }) {
  if (!trend) return null;
  return (
    <span
      title={TREND_TITLES[trend]}
      className={`inline-flex items-center ${
        trend === "up" ? "text-ok" : trend === "down" ? "text-bad" : "text-muted"
      }`}
    >
      <Icon name={TREND_ICONS[trend]} className="h-3.5 w-3.5" />
      <span className="sr-only">{TREND_TITLES[trend]}</span>
    </span>
  );
}

const CALL_TONES: Record<string, Tone> = {
  SCHEDULED: "blue",
  COMPLETED: "green",
  NO_SHOW: "red",
  CANCELLED: "neutral",
};

export function CallStatusBadge({ status }: { status: string }) {
  const label = CALL_STATUS_LABELS[status as CallStatus] ?? status;
  return <Pill tone={CALL_TONES[status] ?? "neutral"} label={label} />;
}

export function ChecklistStatusBadge({ status }: { status: string }) {
  const label = CHECKLIST_STATUS_LABELS[status as ChecklistStatus] ?? status;
  const tone: Tone =
    status === "DONE" ? "green" : status === "IN_PROGRESS" ? "amber" : "neutral";
  return <Pill tone={tone} label={label} />;
}

// ─── Ad Hub ────────────────────────────────────────────────────────────────

// Concepts follow the client-status convention: green live, amber held, red
// stopped, blue-free neutral for something not started yet.
const CONCEPT_TONES: Record<ConceptStatus, Tone> = {
  DRAFT: "neutral",
  ACTIVE: "green",
  PAUSED: "amber",
  KILLED: "red",
};

export function ConceptStatusBadge({ status }: { status: string }) {
  const label = CONCEPT_STATUS_LABELS[status as ConceptStatus] ?? status;
  return <Pill tone={CONCEPT_TONES[status as ConceptStatus] ?? "neutral"} label={label} />;
}

// A creative walks a longer road than a concept, so the tones track the stage
// it is at: amber while it is being checked, blue once cleared, teal live,
// purple under test, then the verdict in green or red.
const CREATIVE_TONES: Record<CreativeStatus, Tone> = {
  DRAFT: "neutral",
  COMPLIANCE_REVIEW: "amber",
  READY: "blue",
  LAUNCHED: "teal",
  TESTING: "purple",
  WINNER: "green",
  LOSER: "red",
};

export function CreativeStatusBadge({ status }: { status: string }) {
  const label = CREATIVE_STATUS_LABELS[status as CreativeStatus] ?? status;
  return <Pill tone={CREATIVE_TONES[status as CreativeStatus] ?? "neutral"} label={label} />;
}

// A persona has no status of its own — this renders the rollup from its
// concepts, and nothing at all for a persona with none.
export function PersonaRollupBadge({
  status,
}: {
  status: ConceptStatus | null;
}) {
  if (!status) return null;
  return (
    <Pill
      tone={CONCEPT_TONES[status]}
      label={CONCEPT_STATUS_LABELS[status]}
      title={`Strongest state across this persona's concepts: ${CONCEPT_STATUS_LABELS[status]}`}
    />
  );
}

// Type is a fact about the creative, not a state, so it gets a flat chip
// rather than a status dot.
export function CreativeTypeChip({ type }: { type: string }) {
  const label = CREATIVE_TYPE_LABELS[type as CreativeType] ?? type;
  return (
    <span className="inline-flex h-[22px] items-center whitespace-nowrap rounded-full bg-wash px-2.5 text-xs font-medium text-muted">
      {label}
    </span>
  );
}

export function ResearchTypeChip({ type }: { type: string }) {
  const label = RESEARCH_NOTE_TYPE_LABELS[type as ResearchNoteType] ?? type;
  return (
    <span className="inline-flex h-[22px] items-center whitespace-nowrap rounded-full bg-wash px-2.5 text-xs font-medium text-muted">
      {label}
    </span>
  );
}

const FLAG_CLS: Record<Flag, string> = {
  green: "text-ok",
  yellow: "text-warn",
  red: "text-bad",
  na: "text-muted",
};

// A metric value colored by its target-band flag, with a small dot marker
// so state is not carried by color alone.
export function FlaggedValue({ value, flag }: { value: string; flag: Flag }) {
  return (
    <span className={`num inline-flex items-center gap-1.5 ${FLAG_CLS[flag]}`}>
      {flag !== "na" && (
        <span
          aria-label={flag}
          className={`inline-block h-1.5 w-1.5 rounded-full ${
            flag === "green" ? "bg-ok" : flag === "yellow" ? "bg-warn" : "bg-bad"
          }`}
        />
      )}
      {value}
    </span>
  );
}

// ─── Search usage ──────────────────────────────────────────────────────────

// How worn a search is. The colours run the same way the queue's do and mean
// the same thing they mean everywhere else here: blue for untouched work,
// green while it is still paying, amber for a warning, neutral for something
// that is done rather than broken. Red is not used — a search that has been
// run fifty times is not a fault, it is a search to replace.
const SEARCH_USAGE_TONES: Record<ApifySearchStatus, Tone> = {
  NEW: "blue",
  USED: "green",
  SATURATING: "amber",
  WELL_USED: "neutral",
};

// `manual` is drawn, not hidden: a status somebody set by hand and one read
// off the count look identical otherwise, and the difference is the only
// reason to trust either of them. The title says which, and says what the
// count underneath actually is, so an override never conceals the number.
export function SearchUsageBadge({
  status,
  manual,
  runCount,
}: {
  status: ApifySearchStatus;
  manual: boolean;
  runCount?: number;
}) {
  const runs =
    runCount == null
      ? null
      : `${runCount} run${runCount === 1 ? "" : "s"} logged`;
  const title = manual
    ? `Set by hand${runs ? ` — ${runs}. Clear the override to read the status off the count again.` : "."}`
    : runs
      ? `${APIFY_SEARCH_STATUS_MEANINGS[status]} ${runs}.`
      : APIFY_SEARCH_STATUS_MEANINGS[status];
  return (
    <Pill
      tone={SEARCH_USAGE_TONES[status]}
      label={searchStatusLabel(status, manual)}
      title={title}
    />
  );
}
