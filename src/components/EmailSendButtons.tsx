"use client";

// The three buttons that send an email by hand: open it in Gmail — on the
// lead's sending inbox, whichever account is first in the browser — with the
// address, subject and body filled in, or copy it; then mark it sent once it
// has gone. Marking sent past that inbox's daily limit asks first; it is a
// limit you set for yourself, not a wall.

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { markEmailSent } from "@/lib/actions/emailWorkflow";
import { useConfirm } from "@/components/ConfirmDialog";
import { EmailToSend, copyText, gmailComposeUrl, inboxShort } from "@/lib/emailWorkflow";
import { confirmText } from "@/lib/displayMode";

export default function EmailSendButtons({
  leadId,
  toSend,
  inboxSentToday,
  inboxLimit,
  inboxRiskySentToday = 0,
  riskyLimit = 0,
  compact = false,
  early = false,
  dock = false,
}: {
  leadId: string;
  toSend: EmailToSend;
  // What the sending inbox has sent today, and its own limit.
  inboxSentToday: number;
  inboxLimit: number;
  // Sends to accepted risky addresses from that inbox today, and the
  // per-inbox risky limit (Settings → Email). Over it asks too.
  inboxRiskySentToday?: number;
  riskyLimit?: number;
  compact?: boolean;
  // "Send now": a follow-up marked sent before it is due.
  early?: boolean;
  // The lead page: on a phone the row rides above the tab bar (.m-dock).
  dock?: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ask = useConfirm();

  async function copy() {
    try {
      await navigator.clipboard.writeText(copyText(toSend.subject, toSend.body));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setError("The clipboard is not available here — open it in Gmail instead.");
    }
  }

  async function markSent() {
    if (
      inboxSentToday >= inboxLimit &&
      !(await ask({
        title: "Over the daily limit",
        body: confirmText(
          `That will be ${inboxSentToday + 1} sent today from ${toSend.from}, over its limit of ${inboxLimit}. Mark it sent anyway?`,
          `${inboxShort(toSend.from)} over its limit: ${inboxSentToday + 1} of ${inboxLimit} today. Mark sent?`,
        ),
        confirm: "Mark sent anyway",
      }))
    ) {
      return;
    }
    if (
      toSend.risky &&
      inboxRiskySentToday >= riskyLimit &&
      !(await ask({
        title: "Over the risky limit",
        body: confirmText(
          `That will be ${inboxRiskySentToday + 1} risky sends today from ${toSend.from}, over the risky limit of ${riskyLimit}. Mark it sent anyway?`,
          `${inboxShort(toSend.from)} over its risky limit: ${inboxRiskySentToday + 1} of ${riskyLimit} today. Mark sent?`,
        ),
        confirm: "Mark sent anyway",
      }))
    ) {
      return;
    }
    setError(null);
    start(async () => {
      const r = await markEmailSent(leadId, { step: toSend.step, subject: toSend.subject, body: toSend.body, inboxId: toSend.inboxId, ...(early ? { early: true } : {}) });
      if (!r.ok) setError(r.error);
      router.refresh();
    });
  }

  const btn = compact ? "btn h-8 px-2.5 text-xs" : "btn";
  return (
    <div className={dock ? "m-dock" : undefined}>
      {error && dock && <p className="mb-2 text-xs text-bad md:hidden">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <a
          href={gmailComposeUrl(toSend.from, toSend.to, toSend.subject, toSend.body)}
          target="_blank"
          rel="noopener noreferrer"
          className={btn}
          title={`Opens Gmail as ${toSend.from}`}
        >
          {dock ? (
            <>
              <span className="max-md:hidden">Open in Gmail</span>
              <span className="md:hidden">Gmail</span>
            </>
          ) : (
            "Open in Gmail"
          )}
        </a>
        {toSend.risky && (dock ? <span className="max-md:hidden"><RiskyTag /></span> : <RiskyTag />)}
        <button type="button" onClick={() => void copy()} className={btn}>
          {copied ? "Copied" : dock ? (
            <>
              <span className="max-md:hidden">Copy email</span>
              <span className="md:hidden">Copy</span>
            </>
          ) : (
            "Copy email"
          )}
        </button>
        <button type="button" onClick={() => void markSent()} disabled={pending} className={`${compact ? "btn-primary h-8 px-2.5 text-xs" : "btn-primary"} disabled:opacity-50`}>
          {pending ? "Saving…" : `Mark ${toSend.label} sent`}
        </button>
      </div>
      {error && <p className={`mt-1.5 text-xs text-bad ${dock ? "max-md:hidden" : ""}`}>{error}</p>}
    </div>
  );
}

// The small tag on an accepted risky (catch-all) address.
export function RiskyTag() {
  return (
    <span
      className="rounded bg-warn-soft px-1.5 py-0.5 text-[11px] font-medium text-warn"
      title="Risky address accepted by you: the clinic’s server accepts every address, so it can’t be confirmed."
    >
      Risky
    </span>
  );
}
