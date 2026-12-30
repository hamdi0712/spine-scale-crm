"use client";

import PhoneLimit from "@/components/PhoneLimit";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { IconBrandLinkedin, IconCheck } from "@tabler/icons-react";
import {
  ACTIVE_LEAD_STAGES,
  LEAD_STAGES,
  LEAD_STAGE_LABELS,
  LeadStage,
} from "@/lib/constants";
import { deleteLeads, moveLeadsStage } from "@/lib/actions/leads";
import { ICP_TIER_LABELS, ICP_TIER_ORDER, IcpTier } from "@/lib/icp";
import { fmtDate, fmtDateTime, fmtMoney } from "@/lib/format";
import { fmtRelative } from "@/lib/activity";
import { IcpTierChip, StageBadge } from "@/components/Badge";
import { KanbanLead } from "@/components/KanbanBoard";
import { useLeadRecrawl } from "@/components/LeadRecrawl";
import { confirmText } from "@/lib/displayMode";
import { LostTag, isLost } from "@/components/LostLeads";
import { PIPELINE_LINKEDIN_STAGE_COOKIE, recalledPipelineFilter, rememberPipelineFilter } from "@/lib/emailChannel";

type SortKey =
  | "clinicName"
  | "stage"
  | "icpTier"
  | "estValue"
  | "nextFollowUp"
  | "createdAt";

export default function LeadTable({
  leads,
  recrawlCostPerClinic = 0,
  initialStage,
}: {
  leads: KanbanLead[];
  recrawlCostPerClinic?: number;
  // A stage a link opened the table on (?stage=, e.g. the board's "show").
  initialStage?: string;
}) {
  const recrawl = useLeadRecrawl(recrawlCostPerClinic);
  const [query, setQuery] = useState("");
  // "ACTIVE" rather than "ALL": the list opens on the clinics there is
  // something to do about, which is every stage except the holding one. No
  // Contact is one press away in the same select — kept out of the default
  // view, not out of the table.
  // Lost is out of "Active stages" too: it is hidden by default and shown
  // with its own option. "All stages" still means every stage, Lost included.
  const [stageFilter, setStageFilter] = useState<string>(
    initialStage && (initialStage === "ALL" || (LEAD_STAGES as readonly string[]).includes(initialStage)) ? initialStage : "ACTIVE",
  );
  useEffect(() => {
    const s = recalledPipelineFilter(PIPELINE_LINKEDIN_STAGE_COOKIE, "stage");
    if (s && (s === "ACTIVE" || s === "ALL" || (LEAD_STAGES as readonly string[]).includes(s))) setStageFilter(s);
  }, []);
  const [tierFilter, setTierFilter] = useState<string>("ALL");
  const [sortKey, setSortKey] = useState<SortKey>("createdAt");
  const [sortDir, setSortDir] = useState<1 | -1>(-1);
  // Selection is state and nothing else — no URL, no storage — so navigating
  // away or refreshing starts again with nothing selected, which is the only
  // safe default for a set of rows with a delete button pointed at them.
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  // Select mode, on a phone only.
  const [picking, setPicking] = useState(false);
  const [pending, startTransition] = useTransition();
  const allRef = useRef<HTMLInputElement>(null);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = leads.filter((l) => {
      // A search by clinic name always reaches a Lost lead, whatever the
      // stage filter says, so one can be found and reopened.
      const lostByName = q !== "" && isLost(l.stage) && l.clinicName.toLowerCase().includes(q);
      if (stageFilter === "ACTIVE") {
        if (!lostByName && (isLost(l.stage) || !(ACTIVE_LEAD_STAGES as string[]).includes(l.stage))) return false;
      } else if (stageFilter !== "ALL" && l.stage !== stageFilter && !lostByName) {
        return false;
      }
      if (tierFilter === "UNSCORED" && l.icpTier != null) return false;
      if (tierFilter !== "ALL" && tierFilter !== "UNSCORED" && l.icpTier !== tierFilter)
        return false;
      if (!q) return true;
      return [l.clinicName, l.contactName, l.leadSource]
        .filter(Boolean)
        .some((s) => (s as string).toLowerCase().includes(q));
    });
    const stageOrder = (s: string) => LEAD_STAGES.indexOf(s as LeadStage);
    // Unscored leads sort after every tier, in both directions is fine —
    // they carry no tier to rank.
    const tierOrder = (t: IcpTier | null) =>
      t == null ? ICP_TIER_ORDER.length : ICP_TIER_ORDER.indexOf(t);
    return filtered.sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case "clinicName":
          cmp = a.clinicName.localeCompare(b.clinicName);
          break;
        case "stage":
          cmp = stageOrder(a.stage) - stageOrder(b.stage);
          break;
        case "icpTier":
          cmp = tierOrder(a.icpTier) - tierOrder(b.icpTier);
          break;
        case "estValue":
          cmp = (a.estValue ?? -1) - (b.estValue ?? -1);
          break;
        case "nextFollowUp":
          cmp = (a.nextFollowUp ?? "9999").localeCompare(b.nextFollowUp ?? "9999");
          break;
        case "createdAt":
          cmp = a.createdAt.localeCompare(b.createdAt);
          break;
      }
      return cmp * sortDir;
    });
  }, [leads, query, stageFilter, tierFilter, sortKey, sortDir]);

  const lostCount = leads.filter((l) => isLost(l.stage)).length;
  const tagLost = stageFilter !== "LOST";

  // Only what is on screen. A row filtered out of view is not a row somebody
  // chose, and a delete that reached beyond the list they were looking at
  // would be the worst kind of surprise — so the count, the actions and the
  // header checkbox all read from here.
  const chosen = rows.filter((l) => selected.has(l.id));
  const allChosen = rows.length > 0 && chosen.length === rows.length;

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
      for (const lead of rows) {
        if (on) next.add(lead.id);
        else next.delete(lead.id);
      }
      return next;
    });
  }

  function runBulk(action: () => Promise<void>) {
    startTransition(async () => {
      await action();
      // Cleared on the way out rather than on the way in, so a failed action
      // leaves the selection to try again with.
      setSelected(new Set());
    });
  }

  function bulkDelete() {
    const ids = chosen.map((l) => l.id);
    if (ids.length === 0) return;
    if (
      !confirm(
        confirmText(
          `Delete ${ids.length} lead${ids.length === 1 ? "" : "s"}? This cannot be undone.`,
          `Delete ${ids.length} lead${ids.length === 1 ? "" : "s"}? Can't be undone.`,
        ),
      )
    ) {
      return;
    }
    runBulk(() => deleteLeads(ids));
  }

  function bulkStage(stage: string) {
    const ids = chosen.map((l) => l.id);
    if (ids.length === 0 || stage === "") return;
    runBulk(() => moveLeadsStage(ids, stage));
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
          {sortKey === k && <span aria-hidden>{sortDir === 1 ? "↑" : "↓"}</span>}
        </button>
      </th>
    );
  }

  return (
    <div>
      {/* On a phone: the search on its own full-width line, and the filters
          under it as a row of pills that scrolls sideways. The wrapper round
          the pills is display: contents from md up, so the desktop row is the
          same flat row of controls it always was. */}
      <div className="mb-4 flex items-center gap-3 max-lg:flex-wrap max-md:gap-2 wide:card wide:gap-2 wide:overflow-visible wide:px-3 wide:py-2.5 wide:[&_.field]:!h-8 wide:[&_.field]:text-[13px]">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search clinic, contact, source…"
          enterKeyHint="search"
          className="field max-w-xs max-md:max-w-none"
        />
        <div className="contents m-pill-row max-md:items-center max-md:gap-2">
        <select
          value={stageFilter}
          onChange={(e) => {
            setStageFilter(e.target.value);
            // Remembered so coming back from a lead's page keeps the filter.
            rememberPipelineFilter(PIPELINE_LINKEDIN_STAGE_COOKIE, e.target.value);
          }}
          className="field m-pill w-auto"
        >
          <option value="ACTIVE">Active stages</option>
          <option value="ALL">All stages</option>
          {/* Lost leads are hidden by default; this is how they are shown. */}
          <option value="LOST">Show Lost leads ({lostCount})</option>
          {LEAD_STAGES.filter((s) => s !== "LOST").map((s) => (
            <option key={s} value={s}>
              {LEAD_STAGE_LABELS[s]}
            </option>
          ))}
        </select>
        <select
          value={tierFilter}
          onChange={(e) => setTierFilter(e.target.value)}
          className="field m-pill w-auto"
        >
          <option value="ALL">All tiers</option>
          {ICP_TIER_ORDER.map((t) => (
            <option key={t} value={t}>
              {ICP_TIER_LABELS[t]}
            </option>
          ))}
          <option value="UNSCORED">Not scored</option>
        </select>
        {/* Sorting on a phone, where there are no column headers to tap. */}
        <select
          value={`${sortKey}:${sortDir}`}
          onChange={(e) => {
            const [k, d] = e.target.value.split(":");
            setSortKey(k as SortKey);
            setSortDir(Number(d) === 1 ? 1 : -1);
          }}
          aria-label="Sort leads"
          className="field m-pill w-auto md:hidden"
        >
          <option value="createdAt:-1">Newest first</option>
          <option value="createdAt:1">Oldest first</option>
          <option value="clinicName:1">Clinic A–Z</option>
          <option value="stage:1">Stage</option>
          <option value="icpTier:1">ICP tier</option>
          <option value="estValue:-1">Highest value</option>
          <option value="nextFollowUp:1">Next follow-up</option>
        </select>
        <span className="num ml-auto text-xs text-muted max-md:hidden">
          {rows.length} lead{rows.length === 1 ? "" : "s"}
        </span>
        </div>
        {/* A phone's list has no checkboxes until it is asked for them. */}
        <div className="flex w-full items-center justify-between md:hidden">
          <span className="num text-[13px] text-muted">
            {rows.length} lead{rows.length === 1 ? "" : "s"}
          </span>
          <button
            type="button"
            className="text-[15px] font-medium text-accent"
            onClick={() => {
              if (picking) setSelected(new Set());
              setPicking((v) => !v);
            }}
          >
            {picking ? "Done" : "Select"}
          </button>
        </div>
      </div>
      {/* Rides the top of the viewport while a long list scrolls under it, so
          the actions stay with the selection instead of with the header row
          that made it. Nothing renders at all until something is chosen. */}
      {recrawl.panel}
      {chosen.length > 0 && (
        // On a phone the bar docks to the bottom of the screen, just above
        // the tab bar, where a thumb already is.
        <div className="sticky top-0 z-20 mb-3 max-md:fixed max-md:inset-x-3 max-md:bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom)+8px)] max-md:top-auto max-md:z-30 max-md:mb-0">
          <div className="card flex flex-wrap items-center gap-3 px-4 py-3 max-md:gap-2 max-md:px-3 max-md:shadow-card-hover">
            <span className="num text-sm font-medium">
              {chosen.length} selected
            </span>
            {/* Full-height controls, like the filter row this sits directly
                under — a shorter select would sit a few pixels off the
                buttons beside it, because .field fixes its own height. */}
            <select
              value=""
              disabled={pending}
              onChange={(e) => bulkStage(e.target.value)}
              aria-label={`Change stage on ${chosen.length} selected leads`}
              className="field w-auto disabled:opacity-50 max-md:min-w-0 max-md:flex-1"
            >
              <option value="">Change stage…</option>
              {LEAD_STAGES.map((s) => (
                <option key={s} value={s}>
                  {LEAD_STAGE_LABELS[s]}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() =>
                void recrawl.run(
                  chosen.map((l) => ({ id: l.id, clinicName: l.clinicName })),
                  `selected lead${chosen.length === 1 ? "" : "s"}`,
                )
              }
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
      {/* A phone gets a card per lead instead of the table: the clinic, who to
          talk to, the tier and the stage — the four things a lead is picked
          out of a list by. Source, value and the dates are on the lead page. */}
      <div className="md:hidden">
      <PhoneLimit count={rows.length} resetKey={`${stageFilter}|${tierFilter}|${query}`}>
      <ul className="card divide-y divide-line/60 overflow-hidden">
        {rows.map((lead) => {
          const on = selected.has(lead.id);
          return (
            <li
              key={lead.id}
              className={`relative flex items-center gap-3 px-4 py-3 active:bg-wash/70 ${on ? "bg-accent/5" : ""}`}
            >
              {picking && (
              <label className="-m-2 flex shrink-0 items-center justify-center p-2 after:absolute after:inset-0 after:z-10">
                <input
                  type="checkbox"
                  checked={on}
                  onChange={(e) => toggleOne(lead.id, e.target.checked)}
                  aria-label={`Select ${lead.clinicName}`}
                  className="h-5 w-5 accent-accent"
                />
              </label>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-3">
                  <Link
                    href={`/pipeline/${lead.id}`}
                    className="min-w-0 truncate text-[15px] font-medium leading-snug text-ink after:absolute after:inset-0"
                  >
                    {lead.clinicName}
                    {tagLost && isLost(lead.stage) && <LostTag />}
                  </Link>
                  {(lead.icpTier || lead.icpVerdict) && <IcpTierChip tier={lead.icpTier} verdict={lead.icpVerdict} score={lead.icpScore} />}
                </div>
                <div className="mt-1 flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-1.5 text-[13px] text-muted [&_a]:z-[1]">
                    <span className="truncate">{lead.contactName ?? "No contact yet"}</span>
                    <LinkedInLink lead={lead} />
                  </div>
                  <span className="shrink-0"><StageBadge stage={lead.stage} /></span>
                </div>
              </div>
            </li>
          );
        })}
        {rows.length === 0 && (
          <li className="px-4 py-10 text-center text-sm text-muted">No leads match.</li>
        )}
      </ul>
      </PhoneLimit>
      </div>
      {/* Room under the last card for the docked selection bar. */}
      {chosen.length > 0 && <div className="h-20 md:hidden" aria-hidden />}
      <div className="card overflow-x-auto max-md:hidden">
        <table className="w-full">
          <thead>
            <tr>
              <th className="th w-[44px]">
                <input
                  ref={allRef}
                  type="checkbox"
                  checked={allChosen}
                  onChange={(e) => toggleAll(e.target.checked)}
                  aria-label="Select every lead in this list"
                  className="h-4 w-4 shrink-0 accent-accent"
                />
              </th>
              <SortTh k="clinicName">Clinic</SortTh>
              <th className="th">Contact</th>
              <th className="th">Source</th>
              <SortTh k="stage">Stage</SortTh>
              <SortTh k="icpTier">ICP tier</SortTh>
              <SortTh k="estValue">
                Est. value
              </SortTh>
              <SortTh k="nextFollowUp">
                Next follow-up
              </SortTh>
              <SortTh k="createdAt">
                Created
              </SortTh>
            </tr>
          </thead>
          <tbody>
            {rows.map((lead) => (
              <tr
                key={lead.id}
                className={selected.has(lead.id) ? "bg-accent/5" : "hover:bg-wash/70"}
              >
                <td className="td">
                  <input
                    type="checkbox"
                    checked={selected.has(lead.id)}
                    onChange={(e) => toggleOne(lead.id, e.target.checked)}
                    aria-label={`Select ${lead.clinicName}`}
                    className="h-4 w-4 shrink-0 accent-accent"
                  />
                </td>
                <td className="td">
                  <Link
                    href={`/pipeline/${lead.id}`}
                    className="font-medium text-ink hover:underline"
                  >
                    {lead.clinicName}
                  </Link>
                  {tagLost && isLost(lead.stage) && <LostTag />}
                </td>
                <td className="td text-muted">
                  <span className="inline-flex items-center gap-1.5">
                    {lead.contactName ?? "—"}
                    <LinkedInLink lead={lead} />
                  </span>
                </td>
                <td className="td text-muted">{lead.leadSource ?? "—"}</td>
                <td className="td">
                  <StageBadge stage={lead.stage} />
                </td>
                <td className="td">
                  {lead.icpTier || lead.icpVerdict ? (
                    <IcpTierChip tier={lead.icpTier} verdict={lead.icpVerdict} score={lead.icpScore} />
                  ) : (
                    <span className="text-muted">—</span>
                  )}
                </td>
                <td className="td num">
                  {lead.estValue != null ? fmtMoney(lead.estValue) : "—"}
                </td>
                <td className="td num text-xs">
                  {fmtDate(lead.nextFollowUp)}
                </td>
                <td className="td num text-xs text-muted">
                  {fmtDate(lead.createdAt)}
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td className="td text-muted" colSpan={9}>
                  No leads match.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// The row's outreach link: the contact's profile where there is one, the
// clinic's company page where there is only that, and nothing at all
// otherwise — an empty column is quieter than a row of dead icons.
//
// It opens LinkedIn and stops there. Nothing in the app sends a connection
// request or a message; the work on the other side of this link is done by
// hand, deliberately.
//
// Beside it, where one has been marked sent on the lead page, a check — so a
// list of forty rows says which of them have already been approached without
// forty pages being opened to find out.
function LinkedInLink({ lead }: { lead: KanbanLead }) {
  const href = lead.linkedinUrl ?? lead.companyLinkedinUrl;
  const sentAt = lead.connectionRequestSentAt
    ? new Date(lead.connectionRequestSentAt)
    : null;
  if (!href && !sentAt) return null;
  const label = lead.linkedinUrl
    ? `Open ${lead.contactName ?? lead.clinicName} on LinkedIn`
    : `Open ${lead.clinicName}'s LinkedIn company page`;
  return (
    <span className="inline-flex items-center gap-1">
      {href && (
        <a
          href={href}
          target="_blank"
          rel="noreferrer"
          title={label}
          aria-label={label}
          onClick={(e) => e.stopPropagation()}
          className="tap-target text-muted transition-colors hover:text-accent"
        >
          <IconBrandLinkedin size={16} stroke={1.75} aria-hidden />
        </a>
      )}
      {sentAt && (
        <span
          title={`Connection request sent ${fmtRelative(sentAt)} — ${fmtDateTime(sentAt)}`}
          className="text-ok"
        >
          <IconCheck size={13} stroke={2.5} aria-hidden />
          <span className="sr-only">
            Connection request sent {fmtRelative(sentAt)}
          </span>
        </span>
      )}
    </span>
  );
}
