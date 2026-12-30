"use client";

// A lead's cold email, start to finish: the contact check, the opener and the
// email built around it (approve, edit, regenerate), the buttons that send it
// by hand from Gmail, the follow-ups as they come due, and what came back.
// Every rule is src/lib/emailWorkflow.ts; every write is checked again on the
// server.

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useConfirm } from "@/components/ConfirmDialog";
import {
  approveEmail,
  generateEmailOpener,
  markEmailBounced,
  markEmailReplied,
  markEmailUnsubscribed,
  resolveContact,
  saveEmailDraft,
  saveManualOpener,
  setShortClinicName,
  setLeadInbox,
  setEmailVersion,
  unapproveEmail,
  acceptRiskyEmail,
  revokeRiskyEmail,
  keepFlaggedRiskyEmail,
} from "@/lib/actions/emailWorkflow";
import {
  EMAIL_REPLY_TYPES,
  EMAIL_REPLY_TYPE_LABELS,
  EMAIL_VERSIONS,
  EMAIL_VERSION_LABELS,
  EmailToSend,
  EmailVersion,
  RISKY_EXPLANATION,
  SUPPRESSION_REASON_LABELS,
  SuppressionReason,
} from "@/lib/emailWorkflow";
import { EMAIL_LEAD_NEXT, EmailLeadStatus } from "@/lib/emailChannel";
import { EmailStatusBadge } from "@/components/Badge";
import EmailSendButtons from "@/components/EmailSendButtons";
import StarterCopyBanner from "@/components/StarterCopyBanner";
import UndoMarkSentButton from "@/components/UndoMarkSentButton";
import { confirmText } from "@/lib/displayMode";
import { OPENER_ANGLE_LABELS, readOpenerAngle } from "@/lib/emailRules";

export interface EmailPanelProps {
  leadId: string;
  clinicName: string;
  status: EmailLeadStatus;
  sequence: string;
  toSend: EmailToSend | null;
  starters: string[];
  // There is an email to send, but it cannot go yet: why.
  sendBlocked: string | null;
  // "Send now": the next follow-up while it is not due — the email, once
  // enough days have passed since the last send, or why it is too soon.
  sendEarly: { toSend: EmailToSend | null; tooSoon: string | null } | null;
  // The inbox it goes from, the ones it could go from, whether it can still
  // be changed (only before Email 1), and that inbox's count today.
  inbox: { id: string; address: string } | null;
  inboxes: { id: string; address: string }[];
  inboxLocked: boolean;
  inboxSentToday: number;
  inboxLimit: number;
  // Sends to accepted risky addresses from that inbox today, and the limit.
  inboxRiskySentToday: number;
  riskyLimit: number;
  // A risky (catch-all) address: whether it may be accepted (found, not
  // guessed), whether it is, and whether a bounce on its domain flagged it.
  risky: {
    isRisky: boolean;
    // Accept risky by hand: only where the contact finder will not accept it.
    canAccept: boolean;
    // The finder accepts it on its own (found on the clinic's domain, not revoked).
    autoAcceptable: boolean;
    accepted: boolean;
    inSequence: boolean;
    flagged: { at: string; reason: string | null } | null;
  };
  // The latest send, when it may be undone: no reply, bounce or unsubscribe
  // since. Null hides "Undo mark sent".
  undo: { sendId: string; label: string } | null;
  // Checking the address through Instantly: whether it has been already,
  // and what the confirm quotes.
  check: { checked: boolean; hasKey: boolean; used: number; budget: number; perCheck: number };
  email: string | null;
  emailDetail: string | null;
  contact: { state: "confirmed" | "mismatch"; scorecardName: string | null; contactName: string | null };
  opener: string | null;
  openerNote: string | null;
  openerMechanism: string | null;
  // ads_landing | booking_friction | program_gap | review_signal | manual
  openerAngle: string | null;
  // Why the contact can't be addressed by name (Check contact). Empty: fine.
  contactIssues: string[];
  // The name the front-desk greeting uses; stored once edited by hand.
  shortClinic: { name: string; flagged: boolean; stored: boolean };
  // Why the assembled Email 1 cannot be approved. Empty: it passes.
  preSend: string[];
  version: EmailVersion;
  subject: string | null;
  body: string | null;
  approved: boolean;
  unfilled: string[];
  sends: { step: number; sentAt: string; subject: string; toEmail: string; fromEmail: string | null }[];
  reply: { at: string; type: string | null; text: string | null } | null;
  suppressed: { reason: string; at: string } | null;
}

const MECHANISM_LABELS: Record<string, string> = {
  observation: "Built on the evidence",
  curiosity_process: "Curiosity question (nothing specific to observe)",
  curiosity_pain_signal: "Curiosity question about no-shows",
};

// statusInTitle: the page shows the status pill in the card's title row, so
// the panel leaves it out of its own first line.
export default function EmailPanel({ statusInTitle = false, ...p }: EmailPanelProps & { statusInTitle?: boolean }) {
  const router = useRouter();
  const ask = useConfirm();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [subject, setSubject] = useState(p.subject ?? "");
  const [body, setBody] = useState(p.body ?? "");
  const [replyOpen, setReplyOpen] = useState(false);
  const [replyText, setReplyText] = useState("");
  const [replyType, setReplyType] = useState<string>("interested");
  const [manualOpener, setManualOpener] = useState("");
  const [shortName, setShortName] = useState(p.shortClinic.name);
  const angle = readOpenerAngle(p.openerAngle);
  const sentAny = p.sends.length > 0;
  const dirty = subject !== (p.subject ?? "") || body !== (p.body ?? "");
  const closed = p.status === "stopped" || p.status === "replied";
  const [showEarly, setShowEarly] = useState(false);
  // On a phone an approved email reads as the email: the pieces it was built
  // from (short name, opener, template) wait behind one press.
  const [parts, setParts] = useState(false);
  const tucked = p.approved && !dirty && !parts ? "max-md:hidden" : "";

  // The inbox Approve just gave, shown at once rather than waiting on the
  // refresh. The page's own value wins as soon as it has one; any other
  // action clears it.
  const [justGiven, setJustGiven] = useState<{ id: string; address: string } | null>(null);
  const inbox = p.inbox ?? justGiven;

  function approve() {
    setError(null);
    start(async () => {
      const r = await approveEmail(p.leadId);
      if (!r.ok) setError(r.error);
      else setJustGiven(r.inbox);
      router.refresh();
    });
  }

  function run(action: () => Promise<{ ok: boolean; error?: string }>, after?: () => void) {
    setError(null);
    setJustGiven(null);
    start(async () => {
      const r = await action();
      if (!r.ok) setError(r.error ?? "That did not work.");
      else after?.();
      router.refresh();
    });
  }

  // A fresh draft from the server replaces what is in the boxes.
  const [seen, setSeen] = useState({ subject: p.subject, body: p.body });
  if (seen.subject !== p.subject || seen.body !== p.body) {
    setSeen({ subject: p.subject, body: p.body });
    setSubject(p.subject ?? "");
    setBody(p.body ?? "");
  }

  const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

  return (
    <div className="space-y-5">
      {p.starters.length > 0 && !sentAny && <StarterCopyBanner remaining={p.starters} />}

      <div className={`flex flex-wrap items-center gap-2.5 ${statusInTitle && p.toSend && !sentAny ? "max-md:hidden" : ""}`}>
        {!statusInTitle && <EmailStatusBadge status={p.status} />}
        <span className={`text-sm text-muted ${p.toSend || sentAny ? "max-md:hidden" : ""}`}>{EMAIL_LEAD_NEXT[p.status]}</span>
        <span className={`num ml-auto text-xs text-muted max-md:ml-0 max-md:text-[13px] ${sentAny ? "" : "max-md:hidden"}`}>{p.sequence}</span>
      </div>

      {p.suppressed && (
        <div className="rounded-[10px] border border-bad/30 bg-bad-soft/60 px-4 py-3">
          <p className="text-sm font-medium text-bad">On the suppression list</p>
          <p className="mt-0.5 text-xs leading-relaxed text-muted">
            {SUPPRESSION_REASON_LABELS[p.suppressed.reason as SuppressionReason] ?? p.suppressed.reason}, since{" "}
            {day(p.suppressed.at)}. Not contacted on any channel — email, LinkedIn, or a new Discovery search.
          </p>
        </div>
      )}

      {/* Who it goes to: the address, and whether the contact agrees with
          the scorecard. */}
      {/* The addresses as an email's own header: who it goes to and from. */}
      <div className="flex gap-3 rounded-xl border border-line bg-wash/50 p-4 text-sm max-md:border-0 max-md:bg-transparent max-md:p-0">
        {/* The blank profile picture a social account has before a photo is
            added: a grey disc, and the head and shoulders cut by its edge. */}
        <span className="h-10 w-10 shrink-0 overflow-hidden rounded-full bg-[#C9CCD1] max-md:hidden dark:bg-[#3A3B3C]" aria-hidden>
          <svg viewBox="0 0 40 40" className="h-10 w-10 text-white dark:text-[#8A8D91]">
            <circle cx="20" cy="15" r="7.5" fill="currentColor" />
            <path d="M3 44c0-10 7.6-16.5 17-16.5S37 34 37 44z" fill="currentColor" />
          </svg>
        </span>
        <div className="min-w-0 flex-1">
        <p>
          <span className="text-muted">To </span>
          {p.email ? <span className="break-all font-medium">{p.email}</span> : <span className="text-muted">no address yet</span>}
          {p.emailDetail && <span className="text-xs text-muted"> · {p.emailDetail}</span>}
        </p>
        {p.email && !closed && p.risky.isRisky && (
          <div className="mt-2 space-y-1.5">
            <p className="text-xs text-muted">
              <span className="mr-1.5 rounded bg-warn-soft px-1.5 py-0.5 text-[11px] font-medium text-warn">Risky</span>
              {RISKY_EXPLANATION}
            </p>
            {p.risky.accepted ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted">Accepted by you{p.risky.inSequence ? "" : " — counts as checked for Ready"}.</span>
                <button
                  type="button"
                  className="btn h-8 px-2.5 text-xs"
                  disabled={pending}
                  onClick={async () => {
                    const ok = await ask({
                      title: "Revoke accept?",
                      body: p.risky.inSequence ? "Its follow-ups pause until it is accepted again." : "The lead goes back out of Ready.",
                      confirm: "Revoke accept",
                      danger: true,
                    });
                    if (!ok) return;
                    run(() => revokeRiskyEmail(p.leadId));
                  }}
                >
                  Revoke accept
                </button>
              </div>
            ) : p.risky.canAccept ? (
              <button type="button" className="btn h-8 px-2.5 text-xs" disabled={pending} onClick={() => run(() => acceptRiskyEmail(p.leadId))}>
                Accept risky
              </button>
            ) : (
              <p className="text-xs text-muted">
                {p.risky.autoAcceptable
                  ? "Found on the clinic’s own domain — the contact finder accepts it on its next run."
                  : "This address was guessed, inferred or imported rather than found, so it can’t be accepted."}
              </p>
            )}
            {p.risky.flagged && (
              <div className="rounded-[10px] border border-warn/30 bg-warn-soft/60 px-3 py-2">
                <p className="text-xs font-medium text-warn">Review before sending</p>
                <p className="mt-0.5 text-xs text-muted">
                  {p.risky.flagged.reason ?? "Another accepted risky address on this domain bounced."} Not Ready, and follow-ups are paused, until you keep or revoke it.
                </p>
                <div className="mt-1.5 flex gap-2">
                  <button type="button" className="btn h-8 px-2.5 text-xs" disabled={pending} onClick={() => run(() => keepFlaggedRiskyEmail(p.leadId))}>
                    Reviewed – keep
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <span className="text-muted">From</span>
          {inbox === null ? (
            <span className="text-muted">
              {p.inboxes.length === 0 ? "no sending inbox — add one in Settings → Email" : "an inbox is assigned once it is Ready"}
            </span>
          ) : p.inboxLocked || p.inboxes.length < 2 ? (
            <span className="font-medium" title={p.inboxLocked ? "Fixed: Email 1 went from it, and the follow-ups stay in its thread." : undefined}>
              {inbox.address}
            </span>
          ) : (
            <select
              className="field h-8 w-auto py-0 text-sm"
              value={inbox.id}
              disabled={pending}
              onChange={(e) => run(() => setLeadInbox(p.leadId, e.target.value))}
              aria-label="Sending inbox"
            >
              {p.inboxes.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.address}
                </option>
              ))}
            </select>
          )}
          {inbox && p.inboxLocked && <span className="text-xs text-muted">· fixed, same thread</span>}
        </div>
        </div>
      </div>
      {p.contact.state === "mismatch" && !sentAny && (
        <div className="rounded-[10px] border border-warn/30 bg-warn-soft/60 px-4 py-3">
          <p className="text-sm font-medium">The contact doesn&apos;t match the scorecard</p>
          <p className="mt-0.5 text-xs leading-relaxed text-muted">
            The scorecard cites <strong>{p.contact.scorecardName}</strong> as the decision-maker; this lead&apos;s
            contact is <strong>{p.contact.contactName ?? "nobody"}</strong>. Pick one — Ready waits on it.
          </p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <button type="button" disabled={pending} className="btn" onClick={() => run(() => resolveContact(p.leadId, "scorecard"))}>
              Use {p.contact.scorecardName}
            </button>
            {p.contact.contactName && (
              <button type="button" disabled={pending} className="btn" onClick={() => run(() => resolveContact(p.leadId, "keep"))}>
                Keep {p.contact.contactName}
              </button>
            )}
          </div>
        </div>
      )}

      {p.contactIssues.length > 0 && !sentAny && (
        <div className="rounded-[10px] border border-warn/30 bg-warn-soft/60 px-4 py-3">
          <p className="text-sm font-medium">Check the contact</p>
          <ul className="mt-1 list-disc pl-4 text-xs leading-relaxed text-muted">
            {p.contactIssues.map((i) => (
              <li key={i}>{i}</li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-muted">
            Fix the contact or the address on the lead — or keep it as is: a one-word name is then taken as the surname,
            and a blank one falls back to “Hi there,” / “the doctor”. An owner address naming someone else can&apos;t be kept.
          </p>
          <div className="mt-2.5">
            <button type="button" disabled={pending} className="btn" onClick={() => run(() => resolveContact(p.leadId, "keep"))}>
              Keep as is
            </button>
          </div>
        </div>
      )}

      {!sentAny && !closed && (
        <div className={`flex flex-wrap items-end gap-2 ${tucked}`}>
          <label className="block max-md:w-full">
            <span className="field-label">
              Short clinic name{" "}
              {p.shortClinic.flagged && <span className="text-warn">· may not read as the clinic — edit it</span>}
              {!p.shortClinic.stored && !p.shortClinic.flagged && <span className="text-muted">· cleaned automatically</span>}
            </span>
            <input className="field" value={shortName} onChange={(e) => setShortName(e.target.value)} />
          </label>
          {(shortName !== p.shortClinic.name || (p.shortClinic.flagged && !p.shortClinic.stored)) && (
            <button type="button" disabled={pending} className="btn mb-0.5" onClick={() => run(() => setShortClinicName(p.leadId, shortName))}>
              Save name
            </button>
          )}
        </div>
      )}

      {/* The draft: the opener, and the email built around it. */}
      {!sentAny && !closed && (
        <div className="space-y-3">
          {p.opener === null && angle === "manual" ? (
            <div className="rounded-[10px] border border-warn/30 bg-warn-soft/60 px-4 py-3">
              <p className="text-sm font-medium">Needs a manual opener</p>
              <p className="mt-0.5 text-xs leading-relaxed text-muted">{p.openerNote ?? "No cited evidence at levels 1–4."}</p>
              <textarea
                className="field mt-2 !min-h-[80px] text-sm"
                placeholder="One fact from their site, ad or reviews, then the consequence for new patients. No question."
                value={manualOpener}
                onChange={(e) => setManualOpener(e.target.value)}
              />
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" disabled={pending || manualOpener.trim() === ""} className="btn-primary disabled:opacity-50" onClick={() => run(() => saveManualOpener(p.leadId, manualOpener))}>
                  Save opener
                </button>
                <button type="button" disabled={pending} className="btn" onClick={() => run(() => generateEmailOpener(p.leadId))}>
                  {pending ? "Drafting…" : "Try generating again"}
                </button>
              </div>
            </div>
          ) : p.opener === null ? (
            <div className="m-dock">
              {error && <p className="mb-2 text-xs text-bad md:hidden">{error}</p>}
              <button type="button" disabled={pending} className="btn-primary disabled:opacity-50 max-md:w-full" onClick={() => run(() => generateEmailOpener(p.leadId))}>
                {pending ? "Drafting…" : "Draft the opener"}
              </button>
            </div>
          ) : (
            <>
              <div className={`rounded-[10px] bg-wash/70 px-4 py-3 ${tucked}`}>
                <p className="text-xs font-medium text-muted">
                  Opener · {angle ? `Angle: ${OPENER_ANGLE_LABELS[angle]}` : (MECHANISM_LABELS[p.openerMechanism ?? ""] ?? "Drafted")}
                </p>
                <p className="mt-1 text-sm">{p.opener}</p>
                {p.openerNote?.startsWith("Fell back to curiosity:") && (
                  <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                    {p.openerNote.split("\n")[0]}
                  </p>
                )}
                {p.openerNote && (
                  <details className="mt-1.5">
                    <summary className="cursor-pointer text-xs text-muted">What it was built on</summary>
                    <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-muted">{p.openerNote}</p>
                  </details>
                )}
              </div>

              <div className={`segment ${tucked}`} role="group" aria-label="Email version">
                {EMAIL_VERSIONS.map((v) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={p.version === v}
                    disabled={pending}
                    onClick={async () => {
                      if (v === p.version) return;
                      if (
                        dirty &&
                        !(await ask({
                          title: "Switch template?",
                          body: confirmText("Switching rebuilds the email from the other template, and your edits go.", "Your edits are lost."),
                          confirm: "Switch",
                        }))
                      )
                        return;
                      run(() => setEmailVersion(p.leadId, v));
                    }}
                    className={`segment-item px-3 text-xs ${p.version === v ? "segment-item-on" : ""}`}
                  >
                    {EMAIL_VERSION_LABELS[v]}
                  </button>
                ))}
              </div>

              <label className="block">
                <span className="field-label">Subject</span>
                <input className="field" value={subject} onChange={(e) => setSubject(e.target.value)} />
              </label>
              <label className="block">
                <span className="field-label">Email</span>
                <textarea className="field m-autosize !min-h-[200px] font-[inherit] text-sm" rows={Math.max(8, body.split("\n").length + 3)} value={body} onChange={(e) => setBody(e.target.value)} />
              </label>
              {body.includes("{sender}") && (
                <p className="text-xs text-muted max-md:hidden">
                  {"{sender}"} is signed when it is sent, with the sending inbox&apos;s name.
                </p>
              )}
              {p.unfilled.length > 0 && !dirty && (
                <p className="text-xs text-bad">Still has {p.unfilled.join(", ")} in it — fill it in before approving.</p>
              )}
              {p.preSend.length > 0 && !dirty && (
                <div className="text-xs text-bad">
                  <p className="font-medium">Pre-send check — can&apos;t be approved yet:</p>
                  <ul className="list-disc pl-4">
                    {p.preSend.map((x) => (
                      <li key={x}>{x}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className={`flex flex-wrap items-center gap-2 ${dirty || !p.approved ? "m-dock m-dock-end" : "m-fill"}`}>
                {error && (dirty || !p.approved) && <p className="order-first w-full text-xs text-bad md:hidden">{error}</p>}
                {dirty ? (
                  <button type="button" disabled={pending} className="btn-primary disabled:opacity-50" onClick={() => run(() => saveEmailDraft(p.leadId, { subject, body }))}>
                    Save edits
                  </button>
                ) : p.approved ? (
                  <>
                    <span className="text-sm font-medium text-ok max-md:hidden">Approved</span>
                    <button type="button" disabled={pending} className="btn" onClick={() => run(() => unapproveEmail(p.leadId))}>
                      Unapprove
                    </button>
                  </>
                ) : (
                  <button type="button" disabled={pending} className="btn-primary disabled:opacity-50" onClick={approve}>
                    Approve
                  </button>
                )}
                <button
                  type="button"
                  disabled={pending}
                  className="btn"
                  onClick={async () => {
                    if (
                      !(await ask({
                        title: "Draft a new opener?",
                        body: confirmText("The email is rebuilt around it and needs approving again.", "Needs approving again."),
                        confirm: "Regenerate",
                      }))
                    )
                      return;
                    run(() => generateEmailOpener(p.leadId));
                  }}
                >
                  {pending ? "Working…" : "Regenerate"}
                </button>
                {p.approved && !dirty && (
                  <button type="button" className="btn md:hidden" aria-expanded={parts} onClick={() => setParts((o) => !o)}>
                    {parts ? "Less" : "Opener"}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* What to send now: Email 1 once Ready, or the follow-up that is due. */}
      {p.toSend && (
        <div className={`rounded-[10px] border border-accent/30 bg-accent/5 px-4 py-3 ${p.toSend.step > 0 ? "" : "max-md:!mt-0 max-md:border-0 max-md:bg-transparent max-md:p-0"}`}>
          <p className={`text-sm font-medium ${p.toSend.step > 0 ? "" : "max-md:hidden"}`}>{p.toSend.label} is ready to send</p>
          {p.toSend.step > 0 && (
            <div className="mt-2 rounded-lg bg-surface px-3 py-2 text-xs leading-relaxed">
              <p className="font-medium">{p.toSend.subject}</p>
              <p className="mt-1 whitespace-pre-wrap text-muted">{p.toSend.body}</p>
            </div>
          )}
          <div className={`mt-2.5 ${dirty ? "max-md:hidden" : ""}`}>
            <EmailSendButtons dock leadId={p.leadId} toSend={p.toSend} inboxSentToday={p.inboxSentToday} inboxLimit={p.inboxLimit} inboxRiskySentToday={p.inboxRiskySentToday} riskyLimit={p.riskyLimit} />
          </div>
        </div>
      )}
      {p.sendBlocked && !p.toSend && <p className="text-sm text-bad">{p.sendBlocked}</p>}

      {/* Not due yet: send the next follow-up now, once enough days have passed. */}
      {!p.toSend && p.sendEarly && !closed && (
        <div>
          {!showEarly || !p.sendEarly.toSend ? (
            <button
              type="button"
              className="btn disabled:cursor-not-allowed disabled:opacity-50 max-md:w-full max-md:justify-center"
              disabled={!p.sendEarly.toSend}
              onClick={() => setShowEarly(true)}
              title={p.sendEarly.tooSoon ?? "Send the next follow-up before it is due"}
            >
              {p.sendEarly.toSend ? "Send now" : p.sendEarly.tooSoon}
            </button>
          ) : (
            <div className="rounded-[10px] border border-accent/30 bg-accent/5 px-4 py-3">
              <div className="flex items-center gap-2">
                <p className="text-sm font-medium">{p.sendEarly.toSend.label} — sending early</p>
                <button type="button" className="ml-auto text-xs text-muted hover:text-ink" onClick={() => setShowEarly(false)}>
                  Cancel
                </button>
              </div>
              <div className="mt-2 rounded-lg bg-surface px-3 py-2 text-xs leading-relaxed">
                <p className="font-medium">{p.sendEarly.toSend.subject}</p>
                <p className="mt-1 whitespace-pre-wrap text-muted">{p.sendEarly.toSend.body}</p>
              </div>
              <div className="mt-2.5">
                <EmailSendButtons leadId={p.leadId} toSend={p.sendEarly.toSend} early inboxSentToday={p.inboxSentToday} inboxLimit={p.inboxLimit} inboxRiskySentToday={p.inboxRiskySentToday} riskyLimit={p.riskyLimit} />
              </div>
            </div>
          )}
        </div>
      )}

      {sentAny && (
        <div>
          <p className="field-label">Sent</p>
          <ul className="space-y-1 text-sm">
            {p.sends.map((s) => (
              <li key={s.step} className="flex flex-wrap gap-x-2">
                <span className="font-medium">{s.step === 0 ? "Email 1" : `Follow-up ${s.step}`}</span>
                <span className="num text-muted">{day(s.sentAt)}</span>
                <span className="truncate text-muted">
                  · {s.subject} · to {s.toEmail}
                  {s.fromEmail && ` · from ${s.fromEmail}`}
                </span>
              </li>
            ))}
          </ul>
          {p.undo && <UndoMarkSentButton leadId={p.leadId} sendId={p.undo.sendId} label={p.undo.label} />}
        </div>
      )}

      {/* What came back. */}
      {p.reply && (
        <div className="rounded-[10px] border border-ok/30 bg-ok-soft/60 px-4 py-3">
          <p className="text-sm font-medium">
            Replied {day(p.reply.at)}
            {p.reply.type && ` · ${EMAIL_REPLY_TYPE_LABELS[p.reply.type as keyof typeof EMAIL_REPLY_TYPE_LABELS] ?? p.reply.type}`}
          </p>
          {p.reply.text && <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-muted">{p.reply.text}</p>}
        </div>
      )}
      {sentAny && !closed && (
        <div className="space-y-3 border-t border-line/60 pt-4">
          <div className="m-fill flex flex-wrap gap-2">
            <button type="button" className="btn" onClick={() => setReplyOpen((o) => !o)}>
              {replyOpen ? "Cancel" : "Replied"}
            </button>
            <button
              type="button"
              disabled={pending || !p.email}
              className="btn disabled:opacity-50"
              onClick={async () => {
                if (
                  !(await ask({
                    title: `Mark ${p.email} bounced?`,
                    body: confirmText("The address moves to the alternates as invalid and the lead goes back to No email. The clinic is not suppressed.", "Lead goes back to No email."),
                    confirm: "Mark bounced",
                    danger: true,
                  }))
                )
                  return;
                run(() => markEmailBounced(p.leadId));
              }}
            >
              Bounced
            </button>
            <button
              type="button"
              disabled={pending}
              className="btn"
              onClick={async () => {
                if (
                  !(await ask({
                    title: `Mark ${p.clinicName} unsubscribed?`,
                    body: confirmText("It goes on the suppression list and is not contacted again on any channel.", "Never contacted again on any channel."),
                    confirm: "Unsubscribe",
                    danger: true,
                  }))
                )
                  return;
                run(() => markEmailUnsubscribed(p.leadId));
              }}
            >
              Unsubscribed
            </button>
          </div>
          {replyOpen && (
            <div className="space-y-2.5 rounded-[10px] bg-wash/70 p-3">
              <textarea
                className="field !min-h-[110px] text-sm"
                placeholder="Paste their reply"
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
              />
              <div className="flex flex-wrap items-center gap-2">
                <select className="field w-auto" value={replyType} onChange={(e) => setReplyType(e.target.value)}>
                  {EMAIL_REPLY_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {EMAIL_REPLY_TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={pending}
                  className="btn-primary disabled:opacity-50"
                  onClick={() =>
                    run(() => markEmailReplied(p.leadId, { text: replyText, type: replyType }), () => setReplyOpen(false))
                  }
                >
                  Save reply
                </button>
              </div>
              <p className="text-xs text-muted">
                Follow-ups stop and a task is made to answer it.
                {replyType === "not_interested" && " Not interested also puts the clinic on the suppression list."}
              </p>
            </div>
          )}
        </div>
      )}

      {error && <p className="text-sm text-bad">{error}</p>}
    </div>
  );
}
