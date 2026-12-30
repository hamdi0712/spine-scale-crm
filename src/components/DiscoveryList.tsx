"use client";

// The discovery list — cards by default, the table a press away.
//
// Discovery is read differently from the pipeline. The pipeline answers "who
// is where, what is due", which is a table's question; Discovery answers "is
// this one any good", which is a score, a status and four facts about a
// clinic — so it opens as a grid of cards with the score big enough to read
// across the whole page, and the table is there for the moments when the
// answer is a sort or a scan down one column. The pipeline is untouched and
// still opens as a table.
//
// Search, the filters, the sort, the selection and the view are all one piece
// of state living here, which is why the toggle is a button rather than a link
// like the pipeline's: switching from cards to table keeps the search you
// typed and the tier you filtered to, and a navigation would throw both away.
//
// Selection only ever covers rows currently on screen — in either view — so
// filtering something out of view takes it out of the selection too, and a
// delete can never reach past the list somebody was looking at.
//
// The two bulk actions are delete, here, and Process queue, in the page header
// — the same ticks scope both, so "run these five" is the same gesture as
// "delete these five".
//
// The one bulk action inside this list is delete. There is deliberately no bulk promote —
// promotion is what the queue decides, and the one override on it is a single
// button on a single rejected candidate, where the reasoning being overruled
// is on screen next to it.

import PhoneLimit from "@/components/PhoneLimit";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  DISCOVERY_QUEUE_STATUSES,
  DISCOVERY_STATUSES,
  DISCOVERY_STATUS_LABELS,
  DiscoveryStatus,
} from "@/lib/discovery";
import { BATCH_ALL, BATCH_NONE, batchOptions } from "@/lib/discoveryBatch";
import { SOURCE_ALL, sourceKey, sourceOptions } from "@/lib/discoverySource";
import {
  CONFIDENCE_LABELS,
  DecisionMakerConfidence,
} from "@/lib/decisionMaker";
import {
  DISCOVERY_SOURCES,
  DISCOVERY_SOURCE_KIND_LABELS,
  DISCOVERY_SOURCE_KIND_MEANINGS,
  DiscoverySourceKind,
} from "@/lib/clinicDiscovery";
import { deleteDiscoveryCandidates } from "@/lib/actions/discovery";
import { startCandidateRecrawl } from "@/lib/actions/jobs";
import { JobProgressFor, useJobRun } from "@/components/JobProgress";
import { fmtEstimate } from "@/lib/pipelineSettings";
import {
  ICP_TIER_ACTIONS,
  ICP_TIER_LABELS,
  ICP_TIER_ORDER,
  IcpTier,
} from "@/lib/icp";
import { fmtDate } from "@/lib/format";
import {
  DiscoveryStatusBadge,
  TalkingOnLinkedinBadge,
  IcpScoreBadge,
  IcpTierBadge,
  icpTierDot,
} from "@/components/Badge";
import Icon from "@/components/Icons";
import { useDiscoverySelection } from "@/components/DiscoverySelection";
import { useIsPhone } from "@/components/useMediaQuery";
import { confirmText } from "@/lib/displayMode";

export interface DiscoveryRow {
  id: string;
  clinicName: string;
  contactName: string | null;
  contactTitle: string | null;
  // How much the decision maker on this row is worth, where one was found by
  // the enrichment stage. Null on a contact that arrived with the import, and
  // on a candidate nobody has looked for one at.
  decisionMakerConfidence: DecisionMakerConfidence | null;
  // Which pathway found it — the person-first LinkedIn search, or the
  // clinic-first one. Distinct from `source`, which is free text and can name
  // both after a merge.
  discoverySource: DiscoverySourceKind;
  source: string | null;
  location: string | null;
  websiteUrl: string | null;
  email: string | null;
  // The run this one arrived on. Null for anything imported before batches
  // existed, which the filter offers as a group of its own.
  batchLabel: string | null;
  status: string;
  icpTotal: number | null;
  // What icpTotal is out of — 10 under the old model, 100 under the ICP model.
  scoreMax: number;
  icpTier: IcpTier | null;
  // A rule rejection under the new model, shown in place of C-tier.
  icpVerdict: string | null;
  // Whichever sentence applies to this row's status, already chosen on the
  // server — the list shows one line of "why" and links to the rest.
  reason: string | null;
  promotedLeadId: string | null;
  // An email candidate whose clinic is talking to us on LinkedIn: tagged, and
  // never promoted.
  talkingOnLinkedin: boolean;
  createdAt: string;
}

type SortKey = "clinicName" | "status" | "icpTier" | "icpTotal" | "createdAt";

// The three the quick-filters offer. Disqualified is deliberately not one of
// them: it is not a tier anybody goes looking through, it has its own page,
// and a fourth button would make the row read as a legend rather than a filter.
const QUICK_TIERS: IcpTier[] = ["A", "B", "C"];

export default function DiscoveryList({
  rows,
  recrawlCostPerClinic = 0,
}: {
  rows: DiscoveryRow[];
  // What one Website Content Crawler run costs under the current settings,
  // for the estimate "Re-crawl website" quotes before it spends anything.
  recrawlCostPerClinic?: number;
}) {
  // The bulk re-crawl runs on the server; this is its latest run, polled.
  const recrawl = useJobRun("discovery-recrawl");
  const [view, setView] = useState<"cards" | "table">("cards");
  const phone = useIsPhone();
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [batchFilter, setBatchFilter] = useState<string>(BATCH_ALL);
  const [sourceFilter, setSourceFilter] = useState<string>(SOURCE_ALL);
  // Which pathway, as its own filter beside the free-text source one: "show me
  // the clinic-first ones" is the question this feature exists to make askable.
  const [pathwayFilter, setPathwayFilter] = useState<
    DiscoverySourceKind | "ALL"
  >("ALL");
  // One tier at a time, and pressing the one already on clears it — three
  // buttons that could each be half-on would be a set of checkboxes wearing a
  // segmented control's clothes.
  const [tierFilter, setTierFilter] = useState<IcpTier | null>(null);
  const [sortKey, setSortKey] = useState<SortKey>("createdAt");
  const [sortDir, setSortDir] = useState<1 | -1>(-1);
  // Selection lives above this list rather than in it, because the Process
  // queue button in the page header acts on the same set — see
  // DiscoverySelection for why, and for the no-URL-no-storage rule it keeps.
  const { selected, setSelected } = useDiscoverySelection();
  // Select mode, on a phone only.
  const [picking, setPicking] = useState(false);
  const [pending, startTransition] = useTransition();
  const allRef = useRef<HTMLInputElement>(null);

  // Every batch on the list, counted across all of it rather than across what
  // is currently filtered — a dropdown whose options disappeared as you used
  // it would be a dropdown you could not get back out of.
  const batches = useMemo(() => batchOptions(rows), [rows]);

  // Same rule as the batches above: counted across the whole list rather than
  // across what is currently filtered, so choosing one source never removes
  // the option that would take you back.
  const sources = useMemo(() => sourceOptions(rows), [rows]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = rows.filter((r) => {
      if (statusFilter !== "ALL" && r.status !== statusFilter) return false;
      if (tierFilter !== null && r.icpTier !== tierFilter) return false;
      if (
        batchFilter !== BATCH_ALL &&
        (r.batchLabel ?? BATCH_NONE) !== batchFilter
      ) {
        return false;
      }
      if (sourceFilter !== SOURCE_ALL && sourceKey(r.source) !== sourceFilter) {
        return false;
      }
      if (pathwayFilter !== "ALL" && r.discoverySource !== pathwayFilter) {
        return false;
      }
      if (!q) return true;
      return [
        r.clinicName,
        r.contactName,
        r.source,
        r.location,
        r.email,
        r.batchLabel,
        r.websiteUrl,
      ]
        .filter(Boolean)
        .some((s) => (s as string).toLowerCase().includes(q));
    });
    const statusOrder = (s: string) =>
      DISCOVERY_STATUSES.indexOf(s as DiscoveryStatus);
    // Unscored candidates sort after every tier — they carry no tier to rank.
    const tierOrder = (t: IcpTier | null) =>
      t == null ? ICP_TIER_ORDER.length : ICP_TIER_ORDER.indexOf(t);
    return filtered.sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case "clinicName":
          cmp = a.clinicName.localeCompare(b.clinicName);
          break;
        case "status":
          cmp = statusOrder(a.status) - statusOrder(b.status);
          break;
        case "icpTier":
          cmp = tierOrder(a.icpTier) - tierOrder(b.icpTier);
          break;
        case "icpTotal":
          // As a share of each row's own scale, so a 7/10 and a 65/100 sort
          // where they belong rather than by the bare number.
          cmp =
            (a.icpTotal == null ? -1 : a.icpTotal / a.scoreMax) -
            (b.icpTotal == null ? -1 : b.icpTotal / b.scoreMax);
          break;
        case "createdAt":
          cmp = a.createdAt.localeCompare(b.createdAt);
          break;
      }
      return cmp * sortDir;
    });
  }, [
    rows,
    query,
    statusFilter,
    tierFilter,
    batchFilter,
    sourceFilter,
    pathwayFilter,
    sortKey,
    sortDir,
  ]);

  const chosen = visible.filter((r) => selected.has(r.id));
  // How many of the chosen the queue would actually take. Same rule the
  // server applies when the run starts — see discoveryQueueSelected.
  const queueableChosen = chosen.filter((r) =>
    (DISCOVERY_QUEUE_STATUSES as string[]).includes(r.status),
  ).length;
  const allChosen = visible.length > 0 && chosen.length === visible.length;

  useEffect(() => {
    if (allRef.current) {
      allRef.current.indeterminate = chosen.length > 0 && !allChosen;
    }
  }, [chosen.length, allChosen]);

  function toggleOne(id: string, on: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function toggleAll(on: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const row of visible) {
        if (on) next.add(row.id);
        else next.delete(row.id);
      }
      return next;
    });
  }

  // Re-runs the Website Content Crawler alone for the selected candidates that
  // have a website, one at a time, replacing their notes and links. No other
  // actor, no rescoring, no status change — the confirmation says so, with the
  // cost, before anything runs.
  async function bulkRecrawl() {
    const targets = chosen.filter((r) => (r.websiteUrl ?? "").trim() !== "");
    if (targets.length === 0) {
      alert("None of the selected candidates has a website URL to crawl.");
      return;
    }
    const skipped = chosen.length - targets.length;
    if (
      !confirm(
        confirmText(
          `Re-crawl the website of ${targets.length} candidate${targets.length === 1 ? "" : "s"}? ${fmtEstimate(targets.length * recrawlCostPerClinic)} in Apify usage (Website Content Crawler only).\n\nTheir stored website notes and links are replaced. Nothing is re-scored and no status changes.${
            skipped > 0 ? `\n\n${skipped} selected without a website URL ${skipped === 1 ? "is" : "are"} skipped.` : ""
          }`,
          `Re-crawl ${targets.length} website${targets.length === 1 ? "" : "s"}? · ${fmtEstimate(targets.length * recrawlCostPerClinic)} · Replaces stored website notes.${skipped > 0 ? ` ${skipped} skipped (no URL).` : ""}`,
        ),
      )
    ) {
      return;
    }
    // One at a time on the server, the order they were ticked; the panel
    // below polls it, so leaving the page does not stop it.
    const started = await startCandidateRecrawl(targets.map((t) => t.id)).catch(() => null);
    if (!started || !started.ok) {
      alert(started?.error ?? "The re-crawl could not be started. Check the server is still up.");
      return;
    }
    recrawl.track(started.id);
  }

  function bulkDelete() {
    const ids = chosen.map((r) => r.id);
    if (ids.length === 0) return;
    const promoted = chosen.filter((r) => r.promotedLeadId !== null).length;
    if (
      !confirm(
        confirmText(
          `Delete ${ids.length} candidate${ids.length === 1 ? "" : "s"}? This cannot be undone.${
            promoted > 0
              ? `\n\n${promoted} of them ${promoted === 1 ? "has" : "have"} already been promoted — ${promoted === 1 ? "that lead stays" : "those leads stay"} in the pipeline, only the discovery record goes.`
              : ""
          }`,
          `Delete ${ids.length} candidate${ids.length === 1 ? "" : "s"}? Can't be undone.${promoted > 0 ? ` ${promoted} promoted lead${promoted === 1 ? "" : "s"} stay.` : ""}`,
        ),
      )
    ) {
      return;
    }
    startTransition(async () => {
      await deleteDiscoveryCandidates(ids);
      // Cleared on the way out rather than on the way in, so a failed action
      // leaves the selection to try again with.
      setSelected(new Set());
    });
  }

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === 1 ? -1 : 1));
    } else {
      setSortKey(key);
      setSortDir(1);
    }
  }

  function SortTh({ k, children }: { k: SortKey; children: React.ReactNode }) {
    return (
      <th className="th">
        <button
          type="button"
          onClick={() => toggleSort(k)}
          className="inline-flex items-center gap-1 hover:text-ink"
        >
          {children}
          {sortKey === k && (
            <span aria-hidden>{sortDir === 1 ? "↑" : "↓"}</span>
          )}
        </button>
      </th>
    );
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3 max-md:gap-2 wide:card wide:gap-2 wide:overflow-visible wide:px-3 wide:py-2.5 wide:[&_.field]:!h-8 wide:[&_.field]:text-[13px]">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search clinic, contact, source, location…"
          enterKeyHint="search"
          className="field w-full max-w-xs max-md:max-w-none"
        />
        {/* The filters. On a phone they are one sideways-scrolling row of
            pills under the search; from md up the wrapper is display:
            contents and they sit in the wrapping row as they always have. */}
        <div className="contents m-pill-row max-md:items-center max-md:gap-2">
        {/* w-auto sizes the box to its label, so the native chevron lands on
            top of the 14px px-3.5 padding rather than beside it. The extra
            right padding restores the breathing room full-width fields get. */}
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="field m-pill w-auto pr-9"
        >
          <option value="ALL">All statuses</option>
          {DISCOVERY_STATUSES.map((s) => (
            <option key={s} value={s}>
              {DISCOVERY_STATUS_LABELS[s]}
            </option>
          ))}
        </select>
        {/* Which pathway found these. Always offered, unlike the two
            derived dropdowns beside it: it is a fixed pair rather than a list
            read off the rows, and "no clinic-first candidates yet" is itself
            worth being able to see. */}
        <select
          value={pathwayFilter}
          onChange={(e) =>
            setPathwayFilter(e.target.value as DiscoverySourceKind | "ALL")
          }
          aria-label="Filter by discovery pathway"
          className="field m-pill w-auto pr-9"
        >
          <option value="ALL">Both pathways</option>
          {DISCOVERY_SOURCES.map((kind) => (
            <option key={kind} value={kind}>
              {DISCOVERY_SOURCE_KIND_LABELS[kind]}
            </option>
          ))}
        </select>
        {/* Where these came from — "LinkedIn", "Added by name", or whatever a
            CSV's own source column said. Read off the candidates rather than
            listed here, because the import maps that column and the values are
            therefore not ours to enumerate. Offered on the same terms as the
            batches: only once there is more than one to choose between. */}
        {sources.length > 1 && (
          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            aria-label="Filter by source"
            className="field m-pill w-auto max-w-[230px] pr-9"
          >
            <option value={SOURCE_ALL}>All sources</option>
            {sources.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label} ({s.count})
              </option>
            ))}
          </select>
        )}
        {/* Which run these came in on. Only offered once there is more than
            one batch to choose between — a dropdown with a single option is
            a label pretending to be a control. */}
        {batches.length > 1 && (
          <select
            value={batchFilter}
            onChange={(e) => setBatchFilter(e.target.value)}
            aria-label="Filter by import batch"
            className="field m-pill w-auto max-w-[230px]"
          >
            <option value={BATCH_ALL}>All batches</option>
            {batches.map((b) => (
              <option key={b.value} value={b.value}>
                {b.label} ({b.count})
              </option>
            ))}
          </select>
        )}
        {/* One press to the tier that matters today. Pressing the one already
            on clears it, which is why there is no "All" button beside them. */}
        <div className="segment" role="group" aria-label="Filter by ICP tier">
          {QUICK_TIERS.map((tier) => {
            const on = tierFilter === tier;
            return (
              <button
                key={tier}
                type="button"
                aria-pressed={on}
                onClick={() => setTierFilter(on ? null : tier)}
                title={`${ICP_TIER_LABELS[tier]} only${
                  ICP_TIER_ACTIONS[tier] ? ` — ${ICP_TIER_ACTIONS[tier]}` : ""
                }. Press again to clear.`}
                className={`segment-item ${on ? "segment-item-on" : ""}`}
              >
                <span
                  aria-hidden
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${icpTierDot(tier)}`}
                />
                {ICP_TIER_LABELS[tier]}
              </button>
            );
          })}
        </div>
        </div>
        {/* Count and view travel together, so a filter that changes the count
            never leaves the toggle sitting somewhere new. */}
        <div className="ml-auto flex items-center gap-3 max-md:ml-0 max-md:w-full max-md:justify-between">
          <span className="num text-xs text-muted">
            {visible.length} candidate{visible.length === 1 ? "" : "s"}
          </span>
          <button
            type="button"
            className="text-[15px] font-medium text-accent md:hidden"
            onClick={() => {
              if (picking) setSelected(new Set());
              setPicking((v) => !v);
            }}
          >
            {picking ? "Done" : "Select"}
          </button>
          {/* Cards first, because cards are what loads — a toggle whose second
              item is the default reads as though the first one were. */}
          {/* A phone always gets the cards; a nine-column table is not a
              view of anything at 375px. */}
          <div className="segment max-md:hidden" role="group" aria-label="View">
            <button
              type="button"
              aria-pressed={view === "cards"}
              onClick={() => setView("cards")}
              className={`segment-item ${view === "cards" ? "segment-item-on" : ""}`}
            >
              Cards
            </button>
            <button
              type="button"
              aria-pressed={view === "table"}
              onClick={() => setView("table")}
              className={`segment-item ${view === "table" ? "segment-item-on" : ""}`}
            >
              Table
            </button>
          </div>
        </div>
      </div>

      {/* Rides the top of the viewport while a long list scrolls under it, so
          the actions stay with the selection rather than with whatever made
          it. Nothing renders at all until something is chosen. */}
      {chosen.length > 0 && (
        // Docked above the tab bar on a phone, where the thumb already is.
        <div className="sticky top-0 z-20 mb-3 max-md:fixed max-md:inset-x-3 max-md:bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom)+8px)] max-md:top-auto max-md:z-30 max-md:mb-0">
          <div className="card flex flex-wrap items-center gap-3 px-4 py-3 max-md:gap-2 max-md:px-3 max-md:shadow-card-hover">
            <span className="num text-sm font-medium">
              {chosen.length} selected
            </span>
            {/* The other bulk action is a button in the page header, out of
                this bar's reach, so the bar says what it would do rather than
                leaving somebody to work it out from a count that doesn't
                match. Silent when nothing selected can be processed — a
                promoted candidate has no chain left to run. */}
            {queueableChosen > 0 && (
              <span className="num text-xs text-muted">
                {queueableChosen} of them run on Qualify selected
              </span>
            )}
            <button
              type="button"
              onClick={() => void bulkRecrawl()}
              disabled={pending || recrawl.running}
              className="btn disabled:cursor-not-allowed disabled:opacity-50 max-md:px-3"
            >
              <span className="max-md:hidden">Re-crawl website</span>
              <span className="md:hidden">Re-crawl</span>
            </button>
            <button
              type="button"
              onClick={bulkDelete}
              disabled={pending}
              className="btn-danger disabled:cursor-not-allowed disabled:opacity-50 max-md:px-3"
            >
              <span className="max-md:hidden">Delete selected</span>
              <span className="md:hidden">Delete</span>
            </button>
            <button
              type="button"
              onClick={() => setSelected(new Set())}
              disabled={pending}
              className="btn-ghost ml-auto disabled:opacity-50 max-md:hidden"
            >
              {pending ? "Working…" : (
                <>
                  <span className="max-md:hidden">Clear selection</span>
                  <span className="md:hidden">Clear</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}

      <JobProgressFor source="discovery-recrawl" className="mb-3" />

      {view === "cards" || phone ? (
        <>
          {/* The grid has no header row to hang "select all" off, so it gets
              its own — same checkbox, same rule about only reaching what is
              on screen. */}
          <label className={`mb-3 inline-flex cursor-pointer items-center gap-2.5 text-xs text-muted ${picking ? "" : "max-md:hidden"}`}>
            <input
              ref={allRef}
              type="checkbox"
              checked={allChosen}
              onChange={(e) => toggleAll(e.target.checked)}
              disabled={visible.length === 0}
              className="h-4 w-4 shrink-0 accent-accent"
            />
            Select all
          </label>
          {visible.length === 0 ? (
            <div className="card px-6 py-10 text-center">
              <p className="text-sm font-medium">No candidates match</p>
              <p className="helper-text mt-1 text-xs leading-relaxed text-muted">
                Nothing in Discovery answers to those filters.
              </p>
            </div>
          ) : (
            /* Columns come off the room this grid actually has, not off the
               window. Every other grid in the app uses viewport breakpoints
               and is right to: they sit in fixed layouts. This one cannot,
               because the sidebar collapses — 224px of chrome becomes 64px
               with the window exactly as wide as it was — and a breakpoint
               would hold three columns through both, or two.

               So: as many 300px-or-wider tracks as fit, and a card is a card
               whatever else is on screen. auto-fill rather than auto-fit so
               three results after a filter stay card-width instead of
               stretching to fill a row meant for three. The min() is what
               keeps the last column honest below 300px — a track that cannot
               have its minimum takes the container's width instead of
               overflowing it. */
            <PhoneLimit count={visible.length} resetKey={visible[0]?.id}>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(min(300px,100%),1fr))] items-stretch gap-4 max-md:gap-2 wide:grid-cols-3 wide:gap-3">
              {visible.map((row) => (
                <CandidateCard
                  key={row.id}
                  row={row}
                  selected={selected.has(row.id)}
                  onToggle={(on) => toggleOne(row.id, on)}
                  picking={picking}
                />
              ))}
            </div>
            </PhoneLimit>
          )}
        </>
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr>
                <th className="th w-[44px]">
                  <input
                    ref={allRef}
                    type="checkbox"
                    checked={allChosen}
                    onChange={(e) => toggleAll(e.target.checked)}
                    aria-label="Select every candidate in this list"
                    className="h-4 w-4 shrink-0 accent-accent"
                  />
                </th>
                <SortTh k="clinicName">Clinic</SortTh>
                <th className="th">Decision maker</th>
                <th className="th">Source</th>
                <SortTh k="status">Status</SortTh>
                <SortTh k="icpTier">ICP tier</SortTh>
                <SortTh k="icpTotal">Score</SortTh>
                <th className="th">Why</th>
                <SortTh k="createdAt">Imported</SortTh>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <tr
                  key={row.id}
                  className={
                    selected.has(row.id) ? "bg-accent/5" : "hover:bg-wash/70"
                  }
                >
                  <td className="td">
                    <input
                      type="checkbox"
                      checked={selected.has(row.id)}
                      onChange={(e) => toggleOne(row.id, e.target.checked)}
                      aria-label={`Select ${row.clinicName}`}
                      className="h-4 w-4 shrink-0 accent-accent"
                    />
                  </td>
                  <td className="td">
                    <Link
                      href={`/discovery/${row.id}`}
                      className="font-medium text-ink hover:underline"
                    >
                      {row.clinicName}
                    </Link>
                  </td>
                  {/* Never a blank cell where a person would be. A clinic-first
                      candidate with nobody named says so in words, because an
                      empty cell reads as a name nobody filled in rather than a
                      person nobody has found. */}
                  <td className="td text-muted">
                    {row.contactName ? (
                      <>
                        {row.contactName}
                        {(row.contactTitle || row.decisionMakerConfidence) && (
                          <span className="block max-w-[180px] truncate text-xs text-muted/80">
                            {[
                              row.contactTitle,
                              row.decisionMakerConfidence
                                ? `${CONFIDENCE_LABELS[row.decisionMakerConfidence]} confidence`
                                : null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="text-muted/70">Not found</span>
                    )}
                  </td>
                  {/* The batch is not a column of its own here — a tenth one
                      squeezed every other column into three lines. It is on
                      the card, in the filter above, and on the candidate. */}
                  <td className="td text-muted">
                    <span
                      title={
                        DISCOVERY_SOURCE_KIND_MEANINGS[row.discoverySource]
                      }
                    >
                      {DISCOVERY_SOURCE_KIND_LABELS[row.discoverySource]}
                    </span>
                    <span className="block max-w-[150px] truncate text-xs text-muted/80">
                      {row.source ?? "—"}
                    </span>
                    {row.batchLabel && (
                      <span
                        className="block max-w-[150px] truncate text-xs text-muted/80"
                        title={`Imported on the batch “${row.batchLabel}”`}
                      >
                        {row.batchLabel}
                      </span>
                    )}
                  </td>
                  <td className="td">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <DiscoveryStatusBadge status={row.status} />
                      {row.talkingOnLinkedin && <TalkingOnLinkedinBadge />}
                    </div>
                  </td>
                  <td className="td">
                    {row.icpTier || row.icpVerdict ? (
                      <IcpTierBadge tier={row.icpTier} verdict={row.icpVerdict} />
                    ) : (
                      <span className="text-muted">—</span>
                    )}
                  </td>
                  <td className="td num whitespace-nowrap">
                    {row.icpTotal != null ? (
                      <>
                        {row.icpTotal}
                        <span className="text-xs text-muted">
                          {" "}
                          / {row.scoreMax}
                        </span>
                      </>
                    ) : (
                      <span className="text-muted">—</span>
                    )}
                  </td>
                  {/* One line of it, with the whole thing a click away. A
                      rejection nobody can see the reason for is the same as no
                      reason at all. */}
                  <td className="td max-w-[280px] text-xs text-muted">
                    {row.reason ? (
                      <span className="line-clamp-2" title={row.reason}>
                        {row.reason}
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="td num text-xs text-muted">
                    {fmtDate(row.createdAt)}
                  </td>
                </tr>
              ))}
              {visible.length === 0 && (
                <tr>
                  <td className="td text-muted" colSpan={9}>
                    No candidates match.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {/* Room under the last card for the docked selection bar. */}
      {chosen.length > 0 && <div className="h-20 md:hidden" aria-hidden />}
    </div>
  );
}

// One candidate, at a glance: who it is, the score, where it got to, and when
// it arrived.
//
// The score is the loudest thing on it, deliberately — a grid of these is read
// by scanning for the green ones. The status pill underneath says something
// different and is worth having both: a clinic can be A-tier and still sitting
// unprocessed, and only the pill says so.
function CandidateCard({
  row,
  selected,
  onToggle,
  picking,
}: {
  row: DiscoveryRow;
  // A phone's card has no checkbox until Select is pressed.
  picking: boolean;
  selected: boolean;
  onToggle: (on: boolean) => void;
}) {
  return (
    /* The whole card opens the candidate, not just its name. A card is one
       record and reads as one target, and a 300px tile whose only live pixels
       are eleven characters of clinic name is a tile that has to be aimed at.
       Done as a stretched link over the card rather than by wrapping it: the
       checkbox is interactive too, and an <a> may not contain one. The overlay
       sits above the text so a click anywhere lands on it, and the checkbox is
       lifted above the overlay so it still takes its own clicks. */
    <div
      className={`card card-interactive group relative flex flex-col p-4 max-md:p-3.5 wide:card-sheen wide:p-3.5 ${
        selected ? "border-accent/40 bg-accent/5" : "hover:bg-wash/40"
      }`}
    >
      <Link
        href={`/discovery/${row.id}`}
        aria-label={row.clinicName}
        className="absolute inset-0 z-10 rounded-2xl focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/30"
      />
      <div className="flex items-start gap-2.5">
        <input
          type="checkbox"
          checked={selected}
          onChange={(e) => onToggle(e.target.checked)}
          aria-label={`Select ${row.clinicName}`}
          className={`relative z-20 mt-0.5 h-4 w-4 shrink-0 accent-accent ${picking ? "" : "max-md:hidden"}`}
        />
        <div className="min-w-0 flex-1">
          <span
            className="block truncate text-sm font-medium text-ink group-hover:underline wide:font-semibold wide:group-hover:no-underline"
            title={row.clinicName}
          >
            {row.clinicName}
          </span>
          <p className="mt-0.5 truncate text-xs text-muted wide:text-[11px]">
            {row.contactName ? (
              <>
                {row.contactName}
                {row.contactTitle ? ` · ${row.contactTitle}` : ""}
                {row.decisionMakerConfidence
                  ? ` · ${CONFIDENCE_LABELS[row.decisionMakerConfidence]} confidence`
                  : ""}
              </>
            ) : (
              <span className="text-muted/70">No contact yet</span>
            )}
          </p>
        </div>
        <IcpScoreBadge
          tier={row.icpTier}
          total={row.icpTotal}
          max={row.scoreMax}
        />
      </div>

      {/* On a phone the place is enough to know it by; where it came from,
          the site and the batch are a tap away. */}
      <div className="mt-3.5 space-y-1.5 max-md:mt-1 max-md:[&>p:not(.m-keep)]:hidden wide:mt-2.5 wide:space-y-0.5">
        <CardMeta
          icon="building"
          value={`${DISCOVERY_SOURCE_KIND_LABELS[row.discoverySource]}${
            row.source ? ` · ${row.source}` : ""
          }`}
        />
        <CardMeta icon="mapPin" value={row.location} keep />
        <CardMeta icon="link" value={row.websiteUrl} />
        <CardMeta icon="mail" value={row.email} />
        <CardMeta icon="tag" value={row.batchLabel} />
      </div>

      {/* Why it was turned down or why it stopped, where there is one — the
          same line the table shows, for the same reason. */}
      {row.reason && (
        <p
          className="mt-3 line-clamp-2 text-xs leading-relaxed text-muted"
          title={row.reason}
        >
          {row.reason}
        </p>
      )}

      {/* mt-auto so the footers line up across a row of cards whose middles
          are different heights — a clinic with no location is still a card the
          same shape as the one beside it. */}
      <div className="mt-auto flex flex-wrap items-center gap-2 pt-4 max-md:pt-2.5 wide:pt-2.5 wide:text-[11px] wide:[&_.text-xs]:text-[11px]">
        <DiscoveryStatusBadge status={row.status} />
        {row.talkingOnLinkedin && <TalkingOnLinkedinBadge />}
        <span className="num ml-auto shrink-0 text-xs text-muted">
          {fmtDate(row.createdAt)}
        </span>
      </div>
    </div>
  );
}

// A fact about the clinic, or nothing at all. An empty row of dashes down a
// card would be four lines saying nothing; the card just gets shorter.
function CardMeta({ icon, value, keep = false }: { icon: string; value: string | null; keep?: boolean }) {
  if (!value) return null;
  return (
    <p className={`flex items-center gap-2 text-xs text-muted wide:text-[12.5px] wide:text-ink-soft ${keep ? "m-keep max-md:[&>svg]:hidden" : ""}`}>
      <Icon name={icon} className="h-3.5 w-3.5 text-muted/70 wide:h-[13px] wide:w-[13px]" />
      <span className="min-w-0 truncate" title={value}>
        {value}
      </span>
    </p>
  );
}
