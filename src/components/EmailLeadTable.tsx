"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useMemo, useState } from "react";
import { IconAdjustmentsHorizontal, IconChevronRight, IconLayoutGrid, IconList, IconMail, IconMapPin, IconSearch } from "@tabler/icons-react";
import { EMAIL_LEAD_NEXT, EmailLeadStatus } from "@/lib/emailChannel";
import { IcpTier } from "@/lib/icp";
import { EmailToSend, inboxShort } from "@/lib/emailWorkflow";
import { INBOX_HUES } from "@/components/InboxCapacity";
import { EmailStatusBadge, EmailStepBadge, IcpScoreBadge, IcpTierChip } from "@/components/Badge";
import EmailSendButtons, { RiskyTag } from "@/components/EmailSendButtons";
import { LostTag, isLost } from "@/components/LostLeads";
import {
  CONTACT_TABS,
  Filter,
  NO_SELECTION,
  STATUS_TABS,
  Selection,
  Sort,
  VIEW_STATE_KEY,
  chipCount,
  chipOn,
  parseViewState,
  pressChip,
  readSelection,
  serializeViewState,
  visibleRows,
  writeSelection,
} from "@/lib/emailFilters";
import type { MatchTag } from "@/lib/duplicates";
import Sheet from "@/components/Sheet";
import PhoneLimit from "@/components/PhoneLimit";
import ContactFormButtons from "@/components/ContactFormButtons";
import { PIPELINE_EMAIL_TAB_COOKIE, recalledPipelineFilter, rememberPipelineFilter } from "@/lib/emailChannel";

export interface EmailLeadRow {
  id: string;
  clinicName: string;
  // The name its emails greet it by, for the phone's list.
  shortName: string;
  contactName: string | null;
  location: string | null;
  email: string | null;
  // "Owner · Valid", "Front desk · Not checked". Null without an address.
  emailDetail: string | null;
  // An address on the lead (the email or an alternate) is risky: its domain
  // accepts every address, so it can't be confirmed.
  risky: boolean;
  icpTier: IcpTier | null;
  icpVerdict: string | null;
  icpScore: string | null;
  status: EmailLeadStatus;
  // A Contact form / Form sent lead: the buttons that stand in for the address.
  form: { leadId: string; contactFormUrl: string | null; message: { subject: string; body: string }; lastSentLabel: string | null } | null;
  sequence: string;
  // The email to send now — Email 1 once Ready, or the follow-up that is due —
  // with its buttons on the row. Null for everything else.
  toSend: EmailToSend | null;
  // There is one, but it cannot go yet (no inbox, nobody to sign it as).
  sendBlocked: string | null;
  followUpDueToday: boolean;
  // The inbox it is sent from, and what that inbox has sent today.
  inbox: string | null;
  inboxSentToday: number;
  inboxLimit: number;
  inboxRiskySentToday: number;
  riskyLimit: number;
  // The main address is risky and accepted by hand; flagged for review after
  // a bounce on its domain.
  riskyAccepted: boolean;
  riskyFlagged: boolean;
  // The same doctor or clinic on other leads: a Duplicate on the same
  // channel, "On LinkedIn" / "On Call" on another (src/lib/duplicates.ts).
  duplicates: MatchTag[];
  // Where the contact finder routed it: the Owner and Front desk chips.
  contactStatus: string | null;
  // The lead's pipeline stage. Lost leads are hidden unless the Lost chip is
  // picked (or a search by clinic name finds one).
  stage: string;
}

const VIEW_KEY = "pipeline-email-view";
const TIER_DOT: Record<"A" | "B" | "C", string> = { A: "bg-ok", B: "bg-warn", C: "bg-bad" };

// The statuses that are looked up rather than worked through.
const LOOKUP_TABS: [Selection["status"], string][] = [
  [null, "All"],
  ["sequence", "In sequence"],
  ["done", "Done"],
  ["lost", "Lost"],
];

// The chips and their rules: src/lib/emailFilters.ts (pure, and tested).

// The Email view of the pipeline: one row per clinic, built around the one
// thing to do next. Every tab is always shown with its count, so the set
// reads the same on every visit. Due today opens first when there is any:
// it is the work that cannot wait.
// initialTab: the tab a link opened the page on (?tab=, from a Dashboard card).
// inboxOrder: the inboxes as the sending card lists them, so each keeps the
// colour it has there.
export default function EmailLeadTable({ rows, initialTab, inboxOrder = [] }: { rows: EmailLeadRow[]; initialTab?: string; inboxOrder?: string[] }) {
  const router = useRouter();
  const due = rows.filter((r) => r.followUpDueToday && !isLost(r.stage)).length;
  // One contact chip and at most one status chip (src/lib/emailFilters.ts).
  const [sel, setSel] = useState<Selection>(() => {
    const linked = readSelection(initialTab);
    return linked ?? (due > 0 ? { contact: "all", status: "due" } : NO_SELECTION);
  });
  // Remembered so coming back from a lead's page lands on the same chips.
  useEffect(() => {
    const f = readSelection(recalledPipelineFilter(PIPELINE_EMAIL_TAB_COOKIE, "tab"));
    if (f) setSel(f);
  }, []);
  function pickFilter(f: Filter) {
    const next = pressChip(sel, f);
    setSel(next);
    rememberPipelineFilter(PIPELINE_EMAIL_TAB_COOKIE, writeSelection(next));
  }
  const isOn = (f: Filter) => chipOn(sel, f);
  const [query, setQuery] = useState("");
  // The big monitor's extras: cards or the table, a tier and an inbox filter,
  // and a sort. Below the wide breakpoint none of these are shown and the
  // table is the view; the choice of view is remembered per browser.
  const [view, setView] = useState<"cards" | "table">("cards");
  const [tiers, setTiers] = useState<Set<string>>(new Set());
  const [inbox, setInbox] = useState("");
  const [sort, setSort] = useState<Sort>("updated");
  // Back from a lead's page: the tiers, sort, search and inbox as they were.
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    try {
      const st = parseViewState(sessionStorage.getItem(VIEW_STATE_KEY));
      if (st) {
        setTiers(new Set(st.tiers));
        setSort(st.sort);
        setQuery(st.query);
        setInbox(st.inbox);
      }
    } catch {
      // No storage (a private window): the view starts fresh.
    }
    setRestored(true);
  }, []);
  useEffect(() => {
    if (!restored) return;
    try {
      sessionStorage.setItem(VIEW_STATE_KEY, serializeViewState({ tiers: Array.from(tiers), sort, query, inbox }));
    } catch {}
  }, [restored, tiers, sort, query, inbox]);
  useEffect(() => {
    try {
      if (localStorage.getItem(VIEW_KEY) === "table") setView("table");
    } catch {}
  }, []);
  function chooseView(v: "cards" | "table") {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {}
  }
  const inboxes = useMemo(() => Array.from(new Set(rows.map((r) => r.inbox).filter((x): x is string => !!x))).sort(), [rows]);

  // The list and every count come from the same visibleRows(): a count is
  // exactly what pressing that chip would list, beside everything else active.
  const viewFilters = useMemo(() => ({ tiers: Array.from(tiers), inbox, query }), [tiers, inbox, query]);
  const tabGroups = useMemo(
    () =>
      [CONTACT_TABS, STATUS_TABS].map((group) =>
        (group as [Filter, string][]).map(([key, label]) => ({ key, label, count: chipCount(rows, sel, key, viewFilters) })),
      ),
    [rows, sel, viewFilters],
  );

  const q = query.trim().toLowerCase();
  const shown = visibleRows(rows, sel, viewFilters)
    .slice()
    .sort((a, b) =>
      sort === "score"
        ? (Number(b.icpScore) || -1) - (Number(a.icpScore) || -1)
        : sort === "name"
          ? a.clinicName.localeCompare(b.clinicName)
          : 0,
    );
  const cards = view === "cards";
  // What the phone's list is showing. Three of the statuses are work — a
  // follow-up due, an email ready, a lead to fix — and are always one press
  // away. The rest are places to look something up, so they are in the filter
  // sheet; the fourth button is All, and carries the name of whichever of
  // them is on, so it is also the way back.
  const [filtersOpen, setFiltersOpen] = useState(false);
  const lookup = LOOKUP_TABS.find(([key]) => key !== null && key === sel.status) ?? null;
  const statusCount = (key: Selection["status"]) =>
    key === null ? visibleRows(rows, { ...sel, status: null }, viewFilters).length : chipCount(rows, sel, key, viewFilters);
  const views: { key: Selection["status"]; label: string; on: boolean; count: number }[] = [
    { key: "due", label: "Due today", on: sel.status === "due", count: statusCount("due") },
    { key: "ready", label: "Ready", on: sel.status === "ready", count: statusCount("ready") },
    { key: "work", label: "Needs work", on: sel.status === "work", count: statusCount("work") },
    lookup
      ? { key: null, label: lookup[1], on: true, count: statusCount(lookup[0]) }
      : { key: null, label: "All", on: sel.status === null, count: statusCount(null) },
  ];
  function pickStatus(status: Selection["status"]) {
    const next = { ...sel, status };
    setSel(next);
    rememberPipelineFilter(PIPELINE_EMAIL_TAB_COOKIE, writeSelection(next));
  }
  const narrowed = (lookup ? 1 : 0) + (sel.contact !== "all" ? 1 : 0) + (tiers.size > 0 ? 1 : 0) + (inbox ? 1 : 0) + (sort !== "updated" ? 1 : 0);
  const tagLost = sel.status !== "lost";
  const extras = (
    <>
          <select value={inbox} onChange={(e) => setInbox(e.target.value)} aria-label="Inbox" className="field !h-8 w-auto text-[13px]">
            <option value="">All inboxes</option>
            {inboxes.map((i) => (
              <option key={i} value={i}>
                {inboxShort(i)}
              </option>
            ))}
          </select>
          <div className="flex rounded-[10px] border border-line p-0.5" role="group" aria-label="Tier">
            {(["A", "B", "C"] as const).map((t) => {
              const on = tiers.has(t);
              return (
                <button
                  key={t}
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    setTiers((prev) => {
                      const next = new Set(prev);
                      if (next.has(t)) next.delete(t);
                      else next.add(t);
                      return next;
                    })
                  }
                  className={`flex h-6 items-center gap-1.5 rounded-md px-2 text-xs font-semibold transition-colors ${on ? "bg-wash text-ink" : "text-muted hover:text-ink"}`}
                >
                  <span className={`h-2 w-2 rounded-full ${TIER_DOT[t]}`} aria-hidden />
                  {t}
                </button>
              );
            })}
          </div>
          <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Sort" className="field !h-8 w-auto text-[13px]">
            <option value="updated">Recently updated</option>
            <option value="score">Highest score</option>
            <option value="name">Clinic name</option>
          </select>
          <div className="flex rounded-[10px] border border-line p-0.5" role="group" aria-label="View">
            <button type="button" aria-pressed={cards} aria-label="Cards" onClick={() => chooseView("cards")} className={`flex h-6 w-7 items-center justify-center rounded-md ${cards ? "bg-accent-soft text-accent" : "text-muted hover:text-ink"}`}>
              <IconLayoutGrid size={16} stroke={2} aria-hidden />
            </button>
            <button type="button" aria-pressed={!cards} aria-label="Table" onClick={() => chooseView("table")} className={`flex h-6 w-7 items-center justify-center rounded-md ${!cards ? "bg-accent-soft text-accent" : "text-muted hover:text-ink"}`}>
              <IconList size={16} stroke={2} aria-hidden />
            </button>
          </div>
        </>
  );

  return (
    <div className="md:card md:overflow-hidden wide:overflow-visible wide:rounded-none wide:border-0 wide:bg-transparent wide:shadow-none">
      {/* The big monitor's toolbar, its own card: search across the top with
          the filters, sort and view beside it, and the tabs as chips below. */}
      <div className="card mb-4 hidden flex-col gap-2 overflow-visible px-3 py-2.5 wide:flex">
        <div className="flex items-center gap-2">
          <label className="relative flex flex-1 items-center">
            <span className="sr-only">Search</span>
            <IconSearch size={15} stroke={2} aria-hidden className="pointer-events-none absolute left-3 text-muted" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search clinics, contacts, emails…"
              className="field !h-8 w-full pl-9 text-[13px]"
            />
          </label>
          {extras}
        </div>
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Filter">
          {tabGroups.map((group, gi) => (
            <Fragment key={gi}>
              {gi > 0 && <span className="mx-1.5 h-4 w-px bg-line" aria-hidden />}
              <div className="flex flex-wrap gap-1" role="group" aria-label={gi === 0 ? "Contact" : "Status"}>
                {group.map((tab) => {
                  const on = isOn(tab.key);
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => pickFilter(tab.key)}
                      aria-pressed={on}
                      className={`inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-md border px-2 text-[11px] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 ${
                        on ? "border-accent/40 bg-accent-soft font-semibold text-accent" : "border-line font-medium text-ink-soft hover:bg-wash"
                      }`}
                    >
                      {tab.label}
                      <span className="num opacity-70">{tab.count}</span>
                    </button>
                  );
                })}
              </div>
            </Fragment>
          ))}
        </div>
      </div>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 max-md:hidden md:mb-0 md:border-b md:border-line/60 md:px-4 md:py-3 wide:hidden">
        <div className="m-pill-row flex flex-wrap items-center gap-1" role="group" aria-label="Filter">
          {tabGroups.map((group, gi) => (
            <Fragment key={gi}>
              {gi > 0 && <span className="mx-1 h-5 w-px shrink-0 bg-line" aria-hidden />}
              {group.map((tab) => {
                const on = isOn(tab.key);
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => pickFilter(tab.key)}
                    aria-pressed={on}
className={`inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 ${
                      on ? "bg-accent-soft font-semibold text-accent" : "text-muted hover:bg-wash hover:text-ink"
                    }`}
                  >
                    {tab.label}
                    <span className={`num text-xs ${on ? "opacity-90" : "opacity-70"}`}>{tab.count}</span>
                  </button>
                );
              })}
            </Fragment>
          ))}
        </div>
        <div className="flex w-full items-center gap-2 md:w-auto">
        <label className="relative flex w-full items-center md:w-60">
          <span className="sr-only">Search clinics</span>
          <IconSearch size={15} stroke={2} aria-hidden className="pointer-events-none absolute left-3 text-muted" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search clinics"
            className="field h-9 w-full pl-9 text-sm"
          />
        </label>
        </div>
      </div>

      {/* The big monitor's cards: three across, a clinic each. The whole card
          opens the lead; its send buttons do their own thing. */}
      <ul className={`hidden grid-cols-3 gap-3 ${cards ? "wide:grid" : ""}`}>
        {shown.map((row) => (
          <li
            key={row.id}
            onClick={(e) => {
              if ((e.target as HTMLElement).closest("a, button, input, select, textarea, label")) return;
              router.push(`/pipeline/${row.id}`);
            }}
            className={`card card-sheen group flex cursor-pointer flex-col gap-2 p-3.5 transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-card-hover`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-2.5">
              <div className="min-w-0">
                <Link href={`/pipeline/${row.id}`} className="block truncate text-sm font-semibold text-ink">
                  {row.clinicName}
                  {tagLost && isLost(row.stage) && <LostTag />}
                  <DuplicateTag also={row.duplicates} />
                </Link>
                <p className="mt-0.5 truncate text-[11px] text-muted">{row.contactName ?? "No contact yet"}</p>
              </div>
              </div>
              {row.icpVerdict ? (
                <IcpTierChip tier={row.icpTier} verdict={row.icpVerdict} score={row.icpScore} />
              ) : (
                <IcpScoreBadge
                  tier={row.icpTier}
                  total={row.icpScore ? Number(row.icpScore.split("/")[0]) : null}
                  max={row.icpScore ? Number(row.icpScore.split("/")[1]) : 100}
                />
              )}
            </div>
            <div className={`space-y-0.5 text-[12.5px]`}>
              <p className="flex min-w-0 items-center gap-2 text-ink-soft">
                <IconMapPin size={13} stroke={1.75} aria-hidden className="shrink-0 text-muted" />
                <span className="truncate">{row.location ?? "—"}</span>
              </p>
              {row.form ? (
                <div className="pt-1">
                  <ContactFormButtons {...row.form} compact />
                </div>
              ) : (
                <p className={`flex min-w-0 items-center gap-2 ${row.email ? "text-ink-soft" : "text-muted"}`} title={row.emailDetail ?? undefined}>
                  <IconMail size={13} stroke={1.75} aria-hidden className="shrink-0 text-muted" />
                  <span className="truncate">{row.email ?? "No email yet"}</span>
                  {row.riskyAccepted && <RiskyTag />}
                  {row.riskyFlagged && <span className="text-[11px] font-medium text-warn">Review</span>}
                </p>
              )}
            </div>
            <div className={`mt-auto flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px] [&>span:first-child]:h-5 [&>span:first-child]:px-2 [&>span:first-child]:text-[11px]`}>
              <EmailStatusBadge status={row.status} />
              {row.sendBlocked && !row.toSend ? (
                <span className="truncate text-xs text-bad" title={row.sendBlocked}>Can&apos;t send yet</span>
              ) : row.toSend ? (
                <EmailSendButtons leadId={row.id} toSend={row.toSend} inboxSentToday={row.inboxSentToday} inboxLimit={row.inboxLimit} inboxRiskySentToday={row.inboxRiskySentToday} riskyLimit={row.riskyLimit} compact />
              ) : (
                <span className="truncate text-[11px] text-muted">{row.followUpDueToday ? "Send the follow-up" : EMAIL_LEAD_NEXT[row.status]}</span>
              )}
            </div>
          </li>
        ))}
        {shown.length === 0 && (
          <li className="card col-span-3 px-4 py-10 text-center text-sm text-muted">
            {q ? "No clinic matches that search." : "Nothing here right now."}
          </li>
        )}
      </ul>

      {/* A phone gets a card per clinic, under a head of its own. A card is
          the name its emails use and which email is up, the address, then the
          next move and
          the inbox it goes from. The whole card opens the lead, where the send
          buttons are docked under the thumb; on the card they would be three
          more things to press thirty times over, one of which marks an email
          sent. */}
      <div className="md:hidden">
      <div className="card overflow-hidden">
        {/* The list's own head, so it reads as one thing: find a clinic, pick
            what the work is, and the rows. Who it goes to, the tier, the
            inbox and the order are the rarer questions, behind the button. */}
        <div className="flex h-12 items-center gap-2.5 pl-4 pr-1.5">
          <IconSearch size={17} stroke={2} aria-hidden className="shrink-0 text-muted" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search clinics"
            aria-label="Search clinics"
            enterKeyHint="search"
            className="h-full min-w-0 flex-1 bg-transparent text-base text-ink placeholder:text-muted focus:outline-none"
          />
          <button
            type="button"
            onClick={() => setFiltersOpen(true)}
            aria-haspopup="dialog"
            aria-label={narrowed > 0 ? `Filters, ${narrowed} on` : "Filters"}
            className={`flex h-9 shrink-0 items-center gap-1.5 rounded-[10px] px-2.5 text-[13px] font-medium ${narrowed > 0 ? "bg-accent-soft text-accent" : "text-muted active:bg-wash"}`}
          >
            <IconAdjustmentsHorizontal size={18} stroke={1.75} aria-hidden />
            {narrowed > 0 && <span className="num">{narrowed}</span>}
          </button>
        </div>
        <div className="grid grid-cols-4 gap-2 px-3 pb-3 max-[359px]:gap-1.5" role="group" aria-label="Show">
          {views.map((v) => (
            <button
              key={v.label}
              type="button"
              aria-pressed={v.on}
              onClick={() => pickStatus(v.key)}
              className={`flex h-[58px] min-w-0 flex-col items-center justify-center rounded-[12px] border transition-[transform,background-color,border-color] active:scale-[0.97] ${
                v.on ? "border-accent/40 bg-accent-soft" : "border-line bg-wash/40"
              }`}
            >
              <span
                className={`text-[19px] font-semibold leading-6 [font-variant-numeric:proportional-nums] ${
                  v.on ? "text-accent" : v.count === 0 ? "text-muted/60" : "text-ink"
                }`}
              >
                {v.count}
              </span>
              <span className={`max-w-full truncate px-0.5 text-xs max-[359px]:px-0 max-[359px]:text-[10.5px] max-[359px]:tracking-tight ${v.on ? "font-medium text-accent" : "text-muted"}`}>{v.label}</span>
            </button>
          ))}
        </div>
      </div>
        <PhoneLimit count={shown.length} resetKey={`${writeSelection(sel)}|${q}|${tiers.size}|${inbox}|${sort}`}>
          <ul className="mt-3 space-y-2.5">
            {shown.map((row) => (
              <li key={row.id}>
                <PhoneCard row={row} tagLost={tagLost} inboxOrder={inboxOrder} />
              </li>
            ))}
            {shown.length === 0 && (
              <li className="card px-4 py-10 text-center text-sm text-muted">
                {q ? "No clinic matches that search." : sel.status === "due" ? "No follow-ups due. You're caught up." : "Nothing here right now."}
                {/* The search is of the view that is on; one press widens it. */}
                {q && sel.status !== null && (
                  <button type="button" onClick={() => pickStatus(null)} className="btn mx-auto mt-4 justify-center">
                    Search all clinics
                  </button>
                )}
              </li>
            )}
          </ul>
        </PhoneLimit>
      </div>

      <Sheet
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        title="Filters"
        footer={
          <div className="flex gap-2">
            {narrowed > 0 && (
              <button
                type="button"
                className="btn h-12 flex-1 justify-center"
                onClick={() => {
                  const next: Selection = { contact: "all", status: lookup ? null : sel.status };
                  setSel(next);
                  rememberPipelineFilter(PIPELINE_EMAIL_TAB_COOKIE, writeSelection(next));
                  setTiers(new Set());
                  setInbox("");
                  setSort("updated");
                }}
              >
                Reset
              </button>
            )}
            <button type="button" className="btn-primary h-12 flex-[2] justify-center" onClick={() => setFiltersOpen(false)}>
              Show {shown.length} {shown.length === 1 ? "clinic" : "clinics"}
            </button>
          </div>
        }
      >
        <div className="space-y-5 pt-1">
          <FilterGroup label="Look up" pairs>
            {LOOKUP_TABS.map(([key, label]) => (
              <FilterPill key={label} on={sel.status === key} onClick={() => pickStatus(key)}>
                {label}
                <span className="num text-xs opacity-70">{statusCount(key)}</span>
              </FilterPill>
            ))}
          </FilterGroup>
          <FilterGroup label="Goes to">
            {CONTACT_TABS.map(([key, label]) => (
              <FilterPill key={key} on={sel.contact === key} onClick={() => pickFilter(key)}>
                {key === "all" ? "Anyone" : key === "form" ? "Form" : label}
              </FilterPill>
            ))}
          </FilterGroup>
          <FilterGroup label="Tier">
            {(["A", "B", "C"] as const).map((t) => (
              <FilterPill
                key={t}
                on={tiers.has(t)}
                onClick={() =>
                  setTiers((prev) => {
                    const next = new Set(prev);
                    if (next.has(t)) next.delete(t);
                    else next.add(t);
                    return next;
                  })
                }
              >
                <span className={`h-2 w-2 rounded-full ${TIER_DOT[t]}`} aria-hidden />
                {t}
              </FilterPill>
            ))}
          </FilterGroup>
          {inboxes.length > 1 && (
            <FilterGroup label="Inbox">
              {["", ...inboxes].map((i) => (
                <FilterPill key={i} on={inbox === i} onClick={() => setInbox(i)}>
                  {i ? inboxShort(i) : "Any"}
                </FilterPill>
              ))}
            </FilterGroup>
          )}
          <FilterGroup label="Sort by">
            {([["updated", "Recent"], ["score", "Score"], ["name", "Name"]] as const).map(([key, label]) => (
              <FilterPill key={key} on={sort === key} onClick={() => setSort(key)}>
                {label}
              </FilterPill>
            ))}
          </FilterGroup>
        </div>
      </Sheet>

      <div className={`overflow-x-auto max-md:hidden wide:card ${cards ? "wide:hidden" : ""}`}>
        {/* On the big monitor the rows are drawn at the toolbar's scale. */}
        <table className="w-full wide:[&_.td]:text-[13px] wide:[&_.td]:py-2.5 wide:[&_.th]:py-2 wide:[&_.th]:text-[11px]">
          <thead>
            <tr>
              <th className="th">Clinic</th>
              <th className="th">Email</th>
              <th className="th">Tier</th>
              <th className="th">Status</th>
              <th className="th text-right">Next step</th>
              <th className="th w-8" aria-hidden />
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <tr
                key={row.id}
                // The whole row opens the lead. A press on one of its own
                // buttons or links (Gmail, Copy, Mark sent, the next step) does
                // that thing instead.
                onClick={(e) => {
                  if ((e.target as HTMLElement).closest("a, button, input, select, textarea, label")) return;
                  router.push(`/pipeline/${row.id}`);
                }}
                className="group cursor-pointer transition-colors hover:bg-wash/70"
              >
                <td className="td">
                  <Link
                    href={`/pipeline/${row.id}`}
                    className="inline-block font-medium text-ink transition-transform duration-200 group-hover:translate-x-1"
                  >
                    {row.clinicName}
                  </Link>
                  {tagLost && isLost(row.stage) && <LostTag />}
                  <DuplicateTag also={row.duplicates} />
                  <div className="mt-0.5 text-xs text-muted">
                    {[row.contactName ?? "No contact yet", row.location].filter(Boolean).join(" · ")}
                  </div>
                </td>
                <td className="td">
                  {row.form ? (
                    <ContactFormButtons {...row.form} compact />
                  ) : row.email ? (
                    <>
                      <div className="break-all text-sm text-ink">
                        {row.email}
                      </div>
                      {/* "Front desk · Risky": the check result carries the
                          yellow Risky highlight here, so the address itself
                          needs no second tag. */}
                      {row.emailDetail && (
                        <div className="mt-0.5 text-xs text-muted">
                          {row.emailDetail.split(" · ").map((part, i) => (
                            <span key={i}>
                              {i > 0 && " · "}
                              {part === "Risky" ? <RiskyTag /> : part}
                            </span>
                          ))}
                        </div>
                      )}
                      {row.inbox && <div className="mt-0.5 text-xs text-muted">from {inboxShort(row.inbox)}</div>}
                    </>
                  ) : (
                    <span className="text-muted">—</span>
                  )}
                </td>
                <td className="td">
                  {row.icpTier || row.icpVerdict ? (
                    <IcpTierChip tier={row.icpTier} verdict={row.icpVerdict} score={row.icpScore} />
                  ) : (
                    <span className="text-muted">—</span>
                  )}
                </td>
                <td className="td">
                  <EmailStatusBadge status={row.status} />
                  <div className="num mt-1 text-xs text-muted">{row.sequence}</div>
                </td>
                <td className="td text-right">
                  {row.sendBlocked && !row.toSend ? (
                    <span className="text-xs text-bad">{row.sendBlocked}</span>
                  ) : row.toSend ? (
                    <div className="flex justify-end">
                      <EmailSendButtons leadId={row.id} toSend={row.toSend} inboxSentToday={row.inboxSentToday} inboxLimit={row.inboxLimit} inboxRiskySentToday={row.inboxRiskySentToday} riskyLimit={row.riskyLimit} compact />
                    </div>
                  ) : (
                    <Link href={`/pipeline/${row.id}`} className="btn h-8 whitespace-nowrap px-3 text-xs">
                      {EMAIL_LEAD_NEXT[row.status]}
                    </Link>
                  )}
                </td>
                {/* The arrow that says the row opens: hidden until the row is
                    hovered, then sliding in. */}
                <td className="td w-8 pl-0 pr-4">
                  <IconChevronRight
                    size={18}
                    stroke={2}
                    aria-hidden
                    className="-translate-x-1 text-muted opacity-0 transition duration-200 group-hover:translate-x-0 group-hover:opacity-100"
                  />
                </td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr>
                <td className="td text-muted" colSpan={6}>
                  {q ? "No clinic matches that search." : "Nothing here right now."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// One clinic on a phone.
//
// The pill says which email is up when there is one, since under Due today
// "In sequence" would be on every card. The line at the foot is the next move,
// in blue where it is the operator's and grey where it is only a wait.
function PhoneCard({ row, tagLost, inboxOrder }: { row: EmailLeadRow; tagLost: boolean; inboxOrder: string[] }) {
  const from = row.toSend?.from ?? row.inbox;
  const n = from ? inboxOrder.indexOf(from) : -1;
  const blocked = !!row.sendBlocked && !row.toSend;
  const held = !blocked && !row.toSend && row.followUpDueToday;
  const waiting = !blocked && !row.toSend && !held && (row.status === "in_sequence" || row.status === "stopped" || row.status === "not_ab" || row.status === "form_sent");
  const next = row.toSend
    ? `Send ${row.toSend.step === 0 ? row.toSend.label : "the follow-up"}`
    : blocked
      ? "See what is missing"
      : held
        ? "Check the lead first"
        : row.form?.lastSentLabel
          ? row.form.lastSentLabel
          : row.status === "in_sequence"
            ? // The date is what a wait is about: "Follow-up 1 due Jan 3".
              (/follow-up \d+ due .+$/.exec(row.sequence)?.[0].replace(/^f/, "F") ?? row.sequence)
            : EMAIL_LEAD_NEXT[row.status];
  return (
    <Link href={`/pipeline/${row.id}`} className="card card-interactive block px-4 pb-3 pt-3.5">
      <span className="flex items-start justify-between gap-3">
        <span className="flex min-w-0 items-start gap-2.5">
          <span
            className={`mt-[7px] h-2 w-2 shrink-0 rounded-full ${row.icpTier && row.icpTier in TIER_DOT ? TIER_DOT[row.icpTier as "A" | "B" | "C"] : "bg-line"}`}
            aria-label={row.icpTier ? `${row.icpTier}-tier` : "Not scored"}
          />
          <span className="line-clamp-3 text-[16px] font-medium leading-[22px] text-ink">{row.shortName}</span>
        </span>
        <span className="flex shrink-0">
          {row.toSend ? (
            <EmailStepBadge label={row.toSend.step === 0 ? "Ready" : row.toSend.label} tone={row.toSend.step === 0 ? "teal" : "blue"} />
          ) : blocked ? (
            <EmailStepBadge label="Can't send" tone="red" />
          ) : held ? (
            <EmailStepBadge label="On hold" tone="amber" />
          ) : (
            <EmailStatusBadge status={row.status} />
          )}
        </span>
      </span>
      {/* Its own line, the card's full width, so a long address is read whole. */}
      <span className="block truncate pl-[18px] text-[13px] leading-5 text-muted">
        {row.form ? "Contact form" : (row.email ?? "No email yet")}
      </span>
      <span className="mt-3.5 flex items-center justify-between gap-3 border-t border-line/60 pl-[18px] pt-3 text-[13px] leading-5">
        <span className="flex min-w-0 items-center gap-2 [&>*]:!ml-0">
          <span className={`min-w-0 truncate ${waiting ? "text-muted" : "font-medium text-accent"}`}>
            {next}
            {!waiting && " →"}
          </span>
          {tagLost && isLost(row.stage) && <LostTag />}
          {row.riskyAccepted && <RiskyTag />}
          <DuplicateTag also={row.duplicates} />
        </span>
        {from && (
          <span className="flex shrink-0 items-center gap-1.5 text-muted">
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: `rgb(${n >= 0 ? INBOX_HUES[n % INBOX_HUES.length] : "var(--c-muted)"})` }} aria-hidden />
            {inboxShort(from)}
          </span>
        )}
      </span>
    </Link>
  );
}

// One question in the phone's filter sheet; its answers share the width.
// pairs: two to a row, for answers too long to sit four across.
function FilterGroup({ label, pairs = false, children }: { label: string; pairs?: boolean; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={label}>
      <p className="mb-2 text-[13px] text-muted">{label}</p>
      <div className={pairs ? "grid grid-cols-2 gap-2" : "flex flex-wrap gap-2"}>{children}</div>
    </div>
  );
}

function FilterPill({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`flex h-11 grow items-center justify-center gap-2 rounded-[12px] border px-3.5 text-sm font-medium ${
        on ? "border-accent/40 bg-accent-soft text-accent" : "border-line bg-wash/40 text-ink-soft"
      }`}
    >
      {children}
    </button>
  );
}

// The same doctor or clinic on another lead. Same channel: a warning
// "Duplicate". Another channel (LinkedIn, Call): a neutral "On LinkedIn".
// A label only; nothing is merged or blocked.
function DuplicateTag({ also }: { also: MatchTag[] }) {
  if (also.length === 0) return null;
  const dupes = also.filter((m) => m.kind === "duplicate");
  const elsewhere = Array.from(new Set(also.filter((m) => m.kind === "elsewhere").map((m) => m.pill)));
  const pill = "ml-1.5 inline-flex h-[18px] items-center rounded-full px-1.5 align-middle text-[10.5px] font-medium";
  return (
    <>
      {dupes.length > 0 && (
        <span title={dupes.map((m) => m.tooltip).join("; ")} className={`${pill} bg-warn-soft text-warn`}>
          Duplicate
        </span>
      )}
      {elsewhere.map((label) => (
        <span key={label} title={also.filter((m) => m.pill === label).map((m) => m.tooltip).join("; ")} className={`${pill} bg-wash text-muted`}>
          {label}
        </span>
      ))}
    </>
  );
}
