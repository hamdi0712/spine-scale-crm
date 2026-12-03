"use server";

// Cold email, sent by hand from Gmail — the reads and writes.
//
// Every rule lives in src/lib/emailWorkflow.ts; this file loads a lead, asks
// those rules, and writes what they allow. Nothing here sends an email: Gmail
// does that, by hand, and "Mark sent" records it. Each send is checked against
// the rules again on the server, because a button on a page that has sat open
// for an hour is a courtesy and not a guarantee.

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { deepSeekJson } from "@/lib/deepseek";
import { loadActiveIcp } from "@/lib/icpDefinitionStore";
import { hasAssistEvidence } from "@/lib/icpAssist";
import { leadTier } from "@/lib/leadScore";
import { EmailCandidate, parseAlternates, readEmailSource, scorecardDecisionMaker } from "@/lib/emailFind";
import {
  EMAIL_OPENER_MAX_CHARS,
  SEQUENCE_MAX_TOKENS,
  SequenceContext,
  buildEmailOpenerPrompt,
  formatInternalNote,
  parseEmailOpenerReply,
} from "@/lib/outreachSequence";
import { cleanClinicName, openerReason, preSendCheck } from "@/lib/emailRules";
import {
  CONTACT_FORM_CALL_AFTER_DAYS,
  EMAIL_REPLY_TYPE_LABELS,
  EmailVersion,
  EmailSettingsValues,
  MAX_FOLLOW_UPS,
  MAX_TEMPLATE_CHARS,
  contactCheck,
  contactValidation,
  defaultEmailVersion,
  isInboxAddress,
  readEmailReplyType,
  readEmailSettings,
  readEmailVersion,
  renderEmail,
  emailStepLabel,
  scorecardEvidence,
  sendBlocker,
  undoSendBlocker,
  unfilledPlaceholders,
  canAcceptRisky,
  riskyAccepted,
  emailDomain,
} from "@/lib/emailWorkflow";
import { loadEmailSettings, saveEmailSettingsRow } from "@/lib/emailSettingsStore";
import { findSuppression, suppressLead, suppressedMessage } from "@/lib/suppression";
import {
  assignInboxIfReady,
  assignInboxes,
  inboxForLead,
  loadInboxes,
  releaseInboxIfUnsent,
  sentTodayByInbox,
  syncLeadInbox,
} from "@/lib/emailInboxes";

import { fmtDate } from "@/lib/format";

type Result = { ok: true } | { ok: false; error: string };

function revalidate(leadId: string): void {
  revalidatePath("/pipeline");
  revalidatePath("/outreach");
  revalidatePath(`/pipeline/${leadId}`);
}

function revalidateFeed(): void {
  revalidatePath("/activities");
  revalidatePath("/activity");
  revalidatePath("/");
}

// ─── Settings ──────────────────────────────────────────────────────────────

export async function saveEmailSettings(raw: unknown): Promise<Result> {
  const r = raw !== null && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const followUps = Array.isArray(r.followUpTemplates) ? r.followUpTemplates : [];
  if (followUps.length > MAX_FOLLOW_UPS) return { ok: false, error: `At most ${MAX_FOLLOW_UPS} follow-ups.` };
  for (const key of ["subjectTemplate", "frontDeskSubjectTemplate", "ownerBodyTemplate", "frontDeskTemplate", "optOutLine", "signOff"]) {
    const v = r[key];
    if (typeof v !== "string" || v.trim() === "") return { ok: false, error: "Every template needs some text." };
    if (v.length > MAX_TEMPLATE_CHARS) return { ok: false, error: `A template is longer than ${MAX_TEMPLATE_CHARS} characters.` };
  }
  if (!String(r.ownerBodyTemplate).includes("{opener}") || !String(r.frontDeskTemplate).includes("{opener}")) {
    return { ok: false, error: "Both email templates need {opener} somewhere, or the opener is never used." };
  }
  const settings: EmailSettingsValues = readEmailSettings({ ...r, followUpTemplates: followUps });
  if (r.inboxes !== undefined) {
    const saved = await saveInboxes(r.inboxes);
    if (!saved.ok) return saved;
  }
  await saveEmailSettingsRow(settings);
  // A raised budget clears "Out of credits": the contact finder takes those
  // leads again (quietly does nothing when there is still no room).
  void (await import("@/lib/actions/jobs")).kickContactFinder();
  revalidatePath("/settings/email");
  revalidatePath("/pipeline");
  return { ok: true };
}

// The sending inboxes as the form has them: kept ones updated, new ones
// added, missing ones removed. An inbox that has already sent email cannot
// be removed — its leads' follow-ups go from it, in the same thread — and a
// lead that was only assigned one is assigned again the next time it is seen.
async function saveInboxes(raw: unknown): Promise<Result> {
  if (!Array.isArray(raw)) return { ok: false, error: "The inbox list did not come through." };
  if (raw.length > 10) return { ok: false, error: "At most 10 sending inboxes." };
  const list = raw.map((x, position) => {
    const o = x !== null && typeof x === "object" ? (x as Record<string, unknown>) : {};
    const limit = Number(o.dailyLimit);
    return {
      id: typeof o.id === "string" && o.id !== "" ? o.id : null,
      address: typeof o.address === "string" ? o.address.trim().toLowerCase() : "",
      displayName: typeof o.displayName === "string" ? o.displayName.trim().slice(0, 120) : "",
      dailyLimit: Number.isFinite(limit) ? Math.min(500, Math.max(1, Math.round(limit))) : 10,
      position,
    };
  });
  for (const i of list) if (!isInboxAddress(i.address)) return { ok: false, error: `“${i.address || "(blank)"}” is not an email address.` };
  if (new Set(list.map((i) => i.address)).size !== list.length) return { ok: false, error: "The same inbox is listed twice." };

  const existing = await prisma.sendingInbox.findMany({ select: { id: true, address: true, _count: { select: { sends: true } } } });
  const keep = new Set(list.flatMap((i) => (i.id ? [i.id] : [])));
  const removed = existing.filter((e) => !keep.has(e.id));
  const used = removed.find((e) => e._count.sends > 0);
  if (used) return { ok: false, error: `${used.address} has already sent email — its leads' follow-ups go from it, so it cannot be removed.` };

  await prisma.$transaction(async (tx) => {
    if (removed.length > 0) await tx.sendingInbox.deleteMany({ where: { id: { in: removed.map((e) => e.id) } } });
    for (const i of list) {
      const data = { address: i.address, displayName: i.displayName, dailyLimit: i.dailyLimit, position: i.position };
      if (i.id && existing.some((e) => e.id === i.id)) await tx.sendingInbox.update({ where: { id: i.id }, data });
      else await tx.sendingInbox.create({ data });
    }
  });
  return { ok: true };
}

// Moves a lead to another inbox — only before Email 1 is sent. After it, the
// follow-ups must go from the inbox Email 1 went from to stay in its thread.
export async function setLeadInbox(leadId: string, inboxId: string): Promise<Result> {
  const lead = await loadLead(leadId);
  if (!lead) return { ok: false, error: "That lead no longer exists." };
  if (lead.emailSends.length > 0) return { ok: false, error: "Email 1 has gone — the follow-ups stay with its inbox, in the same thread." };
  const inbox = await prisma.sendingInbox.findUnique({ where: { id: typeof inboxId === "string" ? inboxId : "" } });
  if (!inbox) return { ok: false, error: "That inbox no longer exists." };
  await prisma.lead.update({ where: { id: leadId }, data: { sendingInboxId: inbox.id } });
  revalidate(leadId);
  return { ok: true };
}

// ─── Drafting ──────────────────────────────────────────────────────────────

async function loadLead(leadId: string) {
  return prisma.lead.findUnique({ where: { id: leadId }, include: { emailSends: { orderBy: { step: "asc" } } } });
}

export type OpenerResult =
  | { ok: true; angle: string; manual: boolean }
  | { ok: false; error: string };

// Drafts the opener under the playbook rules (src/lib/emailRules.ts) and
// builds the whole email around it. Built only on cited evidence; where none
// at levels 1–4 exists, nothing is invented: the lead is set to
// needs_manual_opener (openerAngle "manual") for an opener written by hand.
// Regenerating is pressing it again: a new opener, the approval cleared.
export async function generateEmailOpener(leadId: string): Promise<OpenerResult> {
  const lead = await loadLead(leadId);
  if (!lead) return { ok: false, error: "That lead no longer exists." };
  const suppressed = await findSuppression({ leadId, email: lead.email, websiteUrl: lead.websiteUrl });
  if (suppressed) return { ok: false, error: suppressedMessage(suppressed) };
  if (lead.emailSends.length > 0) return { ok: false, error: "Email 1 has already been sent — the opener is part of the record now." };
  if (!hasAssistEvidence(lead) && !lead.icpBreakdown) {
    return { ok: false, error: "There is nothing to write from yet. Enrich the lead or score it first." };
  }

  const ctx: SequenceContext = {
    evidence: {
      clinicName: lead.clinicName,
      websiteNotes: lead.websiteNotes,
      metaAdsSignal: lead.metaAdsSignal,
      reviewCount: lead.reviewCount,
    },
    contactName: lead.contactName,
    contactTitle: lead.contactTitle,
    loomUrl: null,
    replyText: null,
    priorMessages: [],
    icpPainPoints: (await loadActiveIcp())?.painPoints ?? null,
  };
  const scorecard = scorecardEvidence(lead.icpBreakdown);

  let opener: string | null = null;
  let angle: string = "manual";
  let note: string | null = null;
  let rejected: string | null = null;
  // Only cited evidence may be stated: with none, there is nothing to call
  // the model for.
  if (scorecard.cited.length > 0) {
    const { system, user } = buildEmailOpenerPrompt(ctx, scorecard);
    const sourceText = `${scorecard.cited.join("\n")}\n${lead.websiteNotes ?? ""}`;
    for (let attempt = 0; attempt < 2 && opener === null; attempt++) {
      const reply = await deepSeekJson({ system, user, maxTokens: SEQUENCE_MAX_TOKENS });
      if (!reply.ok) return { ok: false, error: reply.error };
      const parsed = parseEmailOpenerReply(reply.content);
      if (!parsed) return { ok: false, error: "DeepSeek answered, but not in a shape that reads as an opener. Nothing was saved — try again." };
      if (parsed.opener === null) break; // no level 1–4 evidence: manual
      const why = openerReason(parsed.opener, { clinicName: lead.clinicName, sourceText });
      if (why) {
        rejected = why;
        continue;
      }
      opener = parsed.opener;
      angle = parsed.angle;
      note = formatInternalNote(parsed.note);
    }
  }

  if (opener === null) {
    await prisma.lead.update({
      where: { id: leadId },
      data: {
        emailOpener: null,
        emailOpenerNote: rejected ? `No usable opener: rejected twice (${rejected}).` : "No cited evidence at levels 1–4 — write the opener by hand.",
        emailOpenerMechanism: null,
        openerAngle: "manual",
        emailSubject: null,
        emailBody: null,
        emailApprovedAt: null,
      },
    });
    await releaseInboxIfUnsent(leadId);
    revalidate(leadId);
    return { ok: true, angle: "manual", manual: true };
  }

  if (opener.length > EMAIL_OPENER_MAX_CHARS) return { ok: false, error: "The opener came back too long. Try again." };
  const version = defaultEmailVersion(lead);
  const email = renderEmail(await loadEmailSettings(), lead, version, opener);
  await prisma.lead.update({
    where: { id: leadId },
    data: {
      emailOpener: opener,
      emailOpenerNote: note,
      emailOpenerMechanism: "observation",
      openerAngle: angle,
      emailVersion: version,
      emailSubject: email.subject,
      emailBody: email.body,
      emailApprovedAt: null,
    },
  });
  await releaseInboxIfUnsent(leadId);
  revalidate(leadId);
  return { ok: true, angle, manual: false };
}

// The opener written by hand (a needs_manual_opener lead, or any lead before
// Email 1). The email is rebuilt around it and has to be approved again; the
// pre-send check runs at approval.
export async function saveManualOpener(leadId: string, raw: string): Promise<Result> {
  const opener = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
  if (opener === "") return { ok: false, error: "Write the opener first." };
  if (opener.length > EMAIL_OPENER_MAX_CHARS) return { ok: false, error: "That opener is too long." };
  const lead = await loadLead(leadId);
  if (!lead) return { ok: false, error: "That lead no longer exists." };
  if (lead.emailSends.length > 0) return { ok: false, error: "Email 1 has already been sent." };
  const version = defaultEmailVersion(lead);
  const email = renderEmail(await loadEmailSettings(), lead, version, opener);
  if (lead.emailOpener && lead.emailOpener !== opener) {
    await prisma.leadNote.create({ data: { leadId, body: `Previous email opener (${lead.openerAngle ?? "no angle"}): ${lead.emailOpener}` } });
  }
  await prisma.lead.update({
    where: { id: leadId },
    data: {
      emailOpener: opener,
      emailOpenerNote: "Written by hand.",
      openerAngle: "manual",
      emailVersion: version,
      emailSubject: email.subject,
      emailBody: email.body,
      emailApprovedAt: null,
    },
  });
  await releaseInboxIfUnsent(leadId);
  revalidate(leadId);
  return { ok: true };
}

// The short clinic name the front-desk greeting uses. Blank goes back to the
// cleaned name. The draft is rebuilt around it.
export async function setShortClinicName(leadId: string, raw: string): Promise<Result> {
  const name = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim().slice(0, 80) : "";
  const lead = await loadLead(leadId);
  if (!lead) return { ok: false, error: "That lead no longer exists." };
  const updated = { ...lead, shortClinicName: name || null };
  const email =
    lead.emailOpener && lead.emailSends.length === 0
      ? renderEmail(await loadEmailSettings(), updated, defaultEmailVersion(lead), lead.emailOpener)
      : null;
  await prisma.lead.update({
    where: { id: leadId },
    data: {
      shortClinicName: name || null,
      ...(email ? { emailSubject: email.subject, emailBody: email.body, emailApprovedAt: null } : {}),
    },
  });
  await releaseInboxIfUnsent(leadId);
  revalidate(leadId);
  return { ok: true };
}

// Switches between the owner-direct and front-desk templates: the email is
// rebuilt around the same opener, and has to be approved again.
export async function setEmailVersion(leadId: string, version: string): Promise<Result> {
  const v: EmailVersion | null = readEmailVersion(version);
  if (!v) return { ok: false, error: "Not a version." };
  const lead = await loadLead(leadId);
  if (!lead) return { ok: false, error: "That lead no longer exists." };
  if (lead.emailSends.length > 0) return { ok: false, error: "Email 1 has already been sent." };
  const email = lead.emailOpener ? renderEmail(await loadEmailSettings(), lead, v, lead.emailOpener) : null;
  await prisma.lead.update({
    where: { id: leadId },
    data: {
      emailVersion: v,
      emailApprovedAt: null,
      ...(email ? { emailSubject: email.subject, emailBody: email.body } : {}),
    },
  });
  await releaseInboxIfUnsent(leadId);
  revalidate(leadId);
  return { ok: true };
}

// The email as edited by hand. An edit is a new email, so any approval goes.
export async function saveEmailDraft(leadId: string, draft: { subject: string; body: string }): Promise<Result> {
  const subject = typeof draft?.subject === "string" ? draft.subject.trim() : "";
  const body = typeof draft?.body === "string" ? draft.body.replace(/\r\n/g, "\n").trim() : "";
  if (subject === "" || body === "") return { ok: false, error: "The email needs a subject and a body." };
  if (subject.length > 300 || body.length > 8000) return { ok: false, error: "That email is too long." };
  const lead = await loadLead(leadId);
  if (!lead) return { ok: false, error: "That lead no longer exists." };
  if (lead.emailSends.length > 0) return { ok: false, error: "Email 1 has already been sent." };
  await prisma.lead.update({ where: { id: leadId }, data: { emailSubject: subject, emailBody: body, emailApprovedAt: null } });
  await releaseInboxIfUnsent(leadId);
  revalidate(leadId);
  return { ok: true };
}

export type ApproveResult = { ok: true; inbox: { id: string; address: string } | null } | { ok: false; error: string };

// Approving is what usually makes a lead Ready, so its inbox is given here —
// and handed back, so the panel shows it at once.
export async function approveEmail(leadId: string): Promise<ApproveResult> {
  const lead = await loadLead(leadId);
  if (!lead) return { ok: false, error: "That lead no longer exists." };
  if (!lead.emailSubject || !lead.emailBody) return { ok: false, error: "There is no email to approve yet — draft the opener first." };
  const left = unfilledPlaceholders(`${lead.emailSubject}\n${lead.emailBody}`);
  if (left.length > 0) return { ok: false, error: `The email still has ${left.join(", ")} in it.` };
  if (lead.emailSends.length === 0) {
    const settings = await loadEmailSettings();
    const failed = preSendCheck(lead.emailSubject, lead.emailBody, { optOutLine: settings.optOutLine, clinicName: lead.clinicName });
    if (failed.length > 0) return { ok: false, error: `Pre-send check: ${failed.join(" ")}` };
    if (defaultEmailVersion(lead) === "front_desk" && !lead.shortClinicName && cleanClinicName(lead.clinicName).flagged) {
      return { ok: false, error: "Check the short clinic name on this lead first — the cleaned one may not read as the clinic." };
    }
  }
  await prisma.lead.update({ where: { id: leadId }, data: { emailApprovedAt: new Date() } });
  await assignInboxIfReady(leadId);
  // The inbox the email goes from: Email 1's once sent, the assigned one before.
  const after = await loadLead(leadId);
  const inbox = after ? inboxForLead(after, await loadInboxes()) : null;
  revalidate(leadId);
  return { ok: true, inbox: inbox ? { id: inbox.id, address: inbox.address } : null };
}

export async function unapproveEmail(leadId: string): Promise<Result> {
  await prisma.lead.update({ where: { id: leadId }, data: { emailApprovedAt: null } });
  await releaseInboxIfUnsent(leadId);
  revalidate(leadId);
  return { ok: true };
}

// ─── The contact check ─────────────────────────────────────────────────────

// The contact disagreed with the scorecard's decision-maker: take the
// scorecard's person, or keep the one on the lead. Either way it is settled.
export async function resolveContact(leadId: string, choice: string): Promise<Result> {
  const lead = await loadLead(leadId);
  if (!lead) return { ok: false, error: "That lead no longer exists." };
  const check = contactCheck(lead);
  const now = new Date();
  if (choice === "scorecard") {
    const cited = scorecardDecisionMaker(lead.icpBreakdown);
    if (!cited) return { ok: false, error: "The scorecard names nobody." };
    const settings = await loadEmailSettings();
    const updated = { ...lead, contactName: cited };
    // The greeting is built from the contact, so the email is rebuilt.
    const email =
      lead.emailOpener && lead.emailSends.length === 0
        ? renderEmail(settings, updated, defaultEmailVersion(lead), lead.emailOpener)
        : null;
    await prisma.lead.update({
      where: { id: leadId },
      data: {
        contactName: cited,
        contactConfirmedAt: now,
        ...(email ? { emailSubject: email.subject, emailBody: email.body, emailApprovedAt: null } : {}),
      },
    });
  } else if (choice === "keep") {
    if (check.state !== "mismatch" && contactValidation(lead).issues.length === 0) return { ok: false, error: "There is nothing to settle." };
    // Kept by hand: a one-word name counts as the surname, a blank contact
    // falls back to "Hi there," / "the doctor". An owner address naming
    // someone else still needs the contact or the address changed.
    const kept = { ...lead, contactConfirmedAt: now };
    const email =
      lead.emailOpener && lead.emailSends.length === 0
        ? renderEmail(await loadEmailSettings(), kept, defaultEmailVersion(lead), lead.emailOpener)
        : null;
    await prisma.lead.update({
      where: { id: leadId },
      data: { contactConfirmedAt: now, ...(email ? { emailSubject: email.subject, emailBody: email.body, emailApprovedAt: null } : {}) },
    });
  } else {
    return { ok: false, error: "Pick the scorecard's person or keep the contact." };
  }
  await syncLeadInbox(leadId);
  revalidate(leadId);
  return { ok: true };
}

// ─── Sending, by hand ──────────────────────────────────────────────────────

export type MarkSentResult =
  | { ok: true; step: number; inbox: string; sentToday: number; dailyLimit: number }
  | { ok: false; error: string };

// Records that the email Gmail just sent went: Email 1, or the follow-up that
// was due. What was sent is stored as it was shown, so the record holds what
// actually went out. Over the daily limit is allowed — the page asked first —
// and the count comes back so it can say so.
export async function markEmailSent(
  leadId: string,
  // early: "Send now" on a follow-up not yet due — allowed once enough days
  // have passed since the last email (sendBlocker). The next one is then
  // timed from today, as every follow-up is timed from the last send.
  sent: { step: number; subject: string; body: string; inboxId?: string; early?: boolean },
): Promise<MarkSentResult> {
  const lead = await loadLead(leadId);
  if (!lead) return { ok: false, error: "That lead no longer exists." };
  const suppressed = await findSuppression({ leadId, email: lead.email, websiteUrl: lead.websiteUrl });
  if (suppressed) return { ok: false, error: suppressedMessage(suppressed) };
  const settings = await loadEmailSettings();
  const now = new Date();
  const next = sendBlocker(lead, leadTier(lead), lead.emailSends, settings, now, { early: sent?.early === true });
  if ("blocked" in next) return { ok: false, error: next.blocked };
  if (sent?.step !== next.step) return { ok: false, error: "The page was out of date — reload it and send again." };

  // The inbox it went from: Email 1's for a follow-up, the lead's own for
  // Email 1 — given one now if it somehow has none.
  const inboxes = await loadInboxes();
  if (next.step === 0 && !lead.sendingInboxId) {
    const given = await assignInboxes([leadId], inboxes);
    lead.sendingInboxId = given[leadId] ?? null;
  }
  const inbox = inboxForLead(lead, inboxes);
  if (!inbox) return { ok: false, error: "No sending inbox — add one in Settings → Email." };
  if (sent?.inboxId !== undefined && sent.inboxId !== inbox.id) {
    return { ok: false, error: "The inbox changed since the page loaded — reload it and send again." };
  }
  const subject = typeof sent.subject === "string" ? sent.subject.slice(0, 300) : "";
  const body = typeof sent.body === "string" ? sent.body.slice(0, 8000) : "";

  const risky = riskyAccepted(lead);
  await prisma.$transaction([
    prisma.emailSend.create({
      data: { leadId, step: next.step, toEmail: (lead.email ?? "").trim(), inboxId: inbox.id, fromEmail: inbox.address, subject, body, sentAt: now, risky },
    }),
    prisma.activityLog.create({
      data: {
        kind: "EMAIL_MARKED_SENT",
        summary: `${emailStepLabel(next.step)} marked sent to ${lead.clinicName} from ${inbox.address}${risky ? " (risky address)" : ""}`,
        leadId,
      },
    }),
  ]);
  const sentToday = (await sentTodayByInbox(now))[inbox.id] ?? 0;
  revalidate(leadId);
  revalidateFeed();
  return { ok: true, step: next.step, inbox: inbox.address, sentToday, dailyLimit: inbox.dailyLimit };
}

// "Undo mark sent": takes back the latest send, marked by mistake. The send
// is the only record of it — status, follow-up timing and the per-inbox
// count today are all worked out from the sends — so deleting the row puts
// the lead back to Ready (Email 1) or Follow-up due (a follow-up), drops it
// from the count, and cancels the follow-up it started. The assigned inbox
// and the approved email are left as they are.
export async function undoEmailSent(leadId: string, sendId: string): Promise<Result> {
  const lead = await loadLead(leadId);
  if (!lead) return { ok: false, error: "That lead no longer exists." };
  const blocked = undoSendBlocker(lead, lead.emailSends, sendId);
  if (blocked) return { ok: false, error: blocked };
  const send = lead.emailSends.find((s) => s.id === sendId)!;
  // Checked again inside the transaction: a follow-up marked sent in another
  // tab since would make this no longer the last one.
  const changed = await prisma.$transaction(async (tx) => {
    if ((await tx.emailSend.count({ where: { leadId, step: { gt: send.step } } })) > 0) return true;
    const gone = await tx.emailSend.deleteMany({ where: { id: send.id, leadId } });
    if (gone.count !== 1) return true;
    await tx.activityLog.create({
      data: {
        kind: "EMAIL_SEND_UNDONE",
        summary: `Undid ${emailStepLabel(send.step)} marked sent to ${lead.clinicName}${send.fromEmail ? ` from ${send.fromEmail}` : ""}`,
        leadId,
      },
    });
    return false;
  });
  if (changed) return { ok: false, error: "The emails changed since the page loaded — reload it and try again." };
  revalidate(leadId);
  revalidateFeed();
  return { ok: true };
}

// ─── Results ───────────────────────────────────────────────────────────────

// A reply, pasted in with its type. Follow-ups stop and a task is made to
// answer it; "not interested" also puts the clinic on the suppression list.
export async function markEmailReplied(leadId: string, reply: { text: string; type: string }): Promise<Result> {
  const type = readEmailReplyType(reply?.type);
  if (!type) return { ok: false, error: "Pick what kind of reply it was." };
  const textIn = typeof reply?.text === "string" ? reply.text.trim().slice(0, 8000) : "";
  const lead = await prisma.lead.findUnique({ where: { id: leadId } });
  if (!lead) return { ok: false, error: "That lead no longer exists." };
  const now = new Date();
  const today = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  await prisma.$transaction(async (tx) => {
    await tx.lead.update({
      where: { id: leadId },
      data: { emailRepliedAt: now, emailReplyText: textIn || null, emailReplyType: type },
    });
    await tx.task.create({
      data: {
        title: `Reply to ${lead.clinicName} (${EMAIL_REPLY_TYPE_LABELS[type].toLowerCase()})`,
        description: textIn ? `They wrote:\n\n${textIn}` : null,
        dueDate: today,
        leadId,
      },
    });
    if (type === "not_interested" && !lead.suppressedAt) await suppressLead(tx, lead, "not_interested", now);
  });
  await releaseInboxIfUnsent(leadId);
  revalidate(leadId);
  revalidatePath("/tasks");
  return { ok: true };
}

// ─── Risky (catch-all) addresses ───────────────────────────────────────────

// "Accept risky": the operator takes on an address Instantly cannot confirm
// because the clinic's server accepts everything. Only an address that was
// actually found (see canAcceptRisky); logged in the activity feed.
export async function acceptRiskyEmail(leadId: string): Promise<Result> {
  const lead = await prisma.lead.findUnique({ where: { id: leadId } });
  if (!lead) return { ok: false, error: "That lead no longer exists." };
  if (lead.emailStatus !== "risky") return { ok: false, error: "The address is not risky — reload the page." };
  if (!canAcceptRisky(lead)) return { ok: false, error: "This address was guessed or imported, not found — it cannot be accepted." };
  if (riskyAccepted(lead)) return { ok: true };
  const email = (lead.email ?? "").trim().toLowerCase();
  await prisma.$transaction([
    prisma.lead.update({
      where: { id: leadId },
      data: { emailRiskyAcceptedAt: new Date(), emailRiskyAcceptedEmail: email, emailRiskyFlaggedAt: null, emailRiskyFlagReason: null },
    }),
    prisma.activityLog.create({
      data: { kind: "EMAIL_RISKY_ACCEPTED", summary: `Accepted risky address ${email} for ${lead.clinicName} (catch-all domain)`, leadId },
    }),
  ]);
  await assignInboxIfReady(leadId);
  revalidate(leadId);
  revalidateFeed();
  return { ok: true };
}

// "Revoke accept": takes the acceptance back. Before Email 1 the lead leaves
// Ready; mid-sequence its follow-ups pause. Logged.
export async function revokeRiskyEmail(leadId: string): Promise<Result> {
  const lead = await prisma.lead.findUnique({ where: { id: leadId } });
  if (!lead) return { ok: false, error: "That lead no longer exists." };
  if (!lead.emailRiskyAcceptedAt) return { ok: true };
  const email = lead.emailRiskyAcceptedEmail ?? (lead.email ?? "").trim().toLowerCase();
  await prisma.$transaction([
    prisma.lead.update({
      where: { id: leadId },
      data: { emailRiskyAcceptedAt: null, emailRiskyAcceptedEmail: null, emailRiskyFlaggedAt: null, emailRiskyFlagReason: null },
    }),
    prisma.activityLog.create({
      data: { kind: "EMAIL_RISKY_REVOKED", summary: `Revoked acceptance of risky address ${email} for ${lead.clinicName}`, leadId },
    }),
  ]);
  await releaseInboxIfUnsent(leadId);
  revalidate(leadId);
  revalidateFeed();
  return { ok: true };
}

// "Reviewed – keep": clears the flag a bounce on the same domain set; the
// acceptance stands, and the lead is Ready (or its follow-ups resume). Logged.
export async function keepFlaggedRiskyEmail(leadId: string): Promise<Result> {
  const lead = await prisma.lead.findUnique({ where: { id: leadId } });
  if (!lead) return { ok: false, error: "That lead no longer exists." };
  if (!lead.emailRiskyFlaggedAt) return { ok: true };
  await prisma.$transaction([
    prisma.lead.update({ where: { id: leadId }, data: { emailRiskyFlaggedAt: null, emailRiskyFlagReason: null } }),
    prisma.activityLog.create({
      data: { kind: "EMAIL_RISKY_REVIEWED", summary: `Reviewed risky address ${(lead.email ?? "").trim()} for ${lead.clinicName} — kept`, leadId },
    }),
  ]);
  await assignInboxIfReady(leadId);
  revalidate(leadId);
  revalidateFeed();
  return { ok: true };
}

// A bounce is about the address, not the clinic: it moves to the alternates
// as invalid and the lead goes back to No email. The clinic is not suppressed.
// When the address was a risky one accepted by hand, the domain's catch-all
// is proven to lie: every other accepted risky lead on it is flagged for
// review — out of Ready, follow-ups paused — until kept or revoked.
export async function markEmailBounced(leadId: string): Promise<Result> {
  const lead = await prisma.lead.findUnique({ where: { id: leadId } });
  if (!lead) return { ok: false, error: "That lead no longer exists." };
  const address = (lead.email ?? "").trim().toLowerCase();
  if (address === "") return { ok: false, error: "There is no address to mark bounced." };
  const alternates: EmailCandidate[] = [
    ...parseAlternates(lead.emailAlternates).filter((a) => a.address !== address),
    {
      address,
      type: lead.emailType === "owner" ? "owner" : "generic",
      status: "invalid",
      source: readEmailSource(lead.emailSource) ?? "imported",
    },
  ];
  await prisma.lead.update({
    where: { id: leadId },
    data: {
      email: null,
      emailType: null,
      emailStatus: null,
      emailSource: null,
      emailCheckedAt: new Date(),
      emailAlternates: JSON.stringify(alternates),
      emailRiskyAcceptedAt: null,
      emailRiskyAcceptedEmail: null,
      emailRiskyFlaggedAt: null,
      emailRiskyFlagReason: null,
    },
  });
  const wasAcceptedRisky = riskyAccepted(lead);
  await prisma.activityLog.create({
    data: { kind: "EMAIL_BOUNCED", summary: `${address} bounced for ${lead.clinicName}${wasAcceptedRisky ? " (accepted risky address)" : ""}`, leadId },
  });
  const domain = emailDomain(address);
  if (wasAcceptedRisky && domain) {
    const reason = `${address} (${lead.clinicName}) bounced on the same catch-all domain`;
    const others = await prisma.lead.findMany({
      where: { id: { not: leadId }, emailStatus: "risky", emailRiskyAcceptedAt: { not: null }, email: { endsWith: `@${domain}` } },
    });
    const now = new Date();
    for (const o of others.filter((o) => riskyAccepted(o) && emailDomain(o.email) === domain)) {
      await prisma.$transaction([
        prisma.lead.update({ where: { id: o.id }, data: { emailRiskyFlaggedAt: now, emailRiskyFlagReason: reason } }),
        prisma.activityLog.create({
          data: { kind: "EMAIL_RISKY_FLAGGED", summary: `Flagged ${(o.email ?? "").trim()} (${o.clinicName}) for review: ${reason}`, leadId: o.id },
        }),
      ]);
      await releaseInboxIfUnsent(o.id);
      revalidate(o.id);
    }
  }
  // The send it bounced on: the latest one, which is the one that went to
  // this address. Counted by the dashboard's bounce rate.
  const last = await prisma.emailSend.findFirst({ where: { leadId, bouncedAt: null }, orderBy: { step: "desc" }, select: { id: true } });
  if (last) await prisma.emailSend.update({ where: { id: last.id }, data: { bouncedAt: new Date() } });
  await releaseInboxIfUnsent(leadId);
  revalidate(leadId);
  revalidateFeed();
  return { ok: true };
}

// They asked not to be emailed: the clinic goes on the suppression list.
export async function markEmailUnsubscribed(leadId: string): Promise<Result> {
  const lead = await prisma.lead.findUnique({ where: { id: leadId } });
  if (!lead) return { ok: false, error: "That lead no longer exists." };
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.lead.update({ where: { id: leadId }, data: { emailUnsubscribedAt: now } });
    if (!lead.suppressedAt) await suppressLead(tx, lead, "unsubscribed", now);
  });
  await releaseInboxIfUnsent(leadId);
  revalidate(leadId);
  return { ok: true };
}

// ─── A clinic's contact form ───────────────────────────────────────────────

// "Mark form sent": the message went through the clinic's own contact form,
// by hand. Logged in the activity feed with the date, and a call booked three
// days out. The email sequence is not touched — nothing here counts as Email 1.
export async function markContactFormSent(leadId: string): Promise<Result> {
  const lead = await prisma.lead.findUnique({ where: { id: leadId }, select: { id: true, clinicName: true } });
  if (!lead) return { ok: false, error: "That lead no longer exists." };
  const now = new Date();
  // A due date is a day, stored at UTC midnight like every other.
  const due = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + CONTACT_FORM_CALL_AFTER_DAYS));
  await prisma.$transaction([
    prisma.activityLog.create({
      data: { kind: "CONTACT_FORM_SENT", summary: `Contact form sent to ${lead.clinicName} on ${fmtDate(now)}`, leadId },
    }),
    prisma.task.create({
      data: {
        title: `Call ${lead.clinicName}`,
        description: `Follow up on the contact form sent ${fmtDate(now)}.`,
        dueDate: due,
        leadId,
      },
    }),
  ]);
  revalidate(leadId);
  revalidatePath("/activities");
  revalidatePath("/activity");
  revalidatePath("/");
  return { ok: true };
}
