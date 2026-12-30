import { platformsLabel } from "@/lib/content/post-state";
import nodemailer from "nodemailer";
import { Resend } from "resend";
import { composePostText } from "@/lib/content/post-text";
import { UserError } from "@/lib/errors";
import { getSettings, resolveMailSecret } from "@/services/settings/settings.service";

export interface ApprovedCopyDraft {
  platform?: string | null;
  platforms?: string[] | null;
  scheduledDate?: string | null;
  title?: string;
  fullContent: string;
}

function fromAddress(fromEmail: string, fromName: string): string {
  return fromName ? `${fromName} <${fromEmail}>` : fromEmail;
}

export async function sendApprovedCopyEmail(draft: ApprovedCopyDraft): Promise<void> {
  const settings = await getSettings();
  const mail = settings.mail ?? {};
  if (!mail.emailApprovedCopy) return;

  const recipient = mail.approvalCopyEmail?.trim() ?? "";
  const fromEmail = mail.fromEmail?.trim() ?? "";
  if (!recipient) throw new UserError("Add a recipient email before sending approved copies.");
  if (!fromEmail) throw new UserError("Add a from email before sending approved copies.");

  const subject = draft.title?.trim()
    ? `Approved ${platformsLabel(draft)} copy: ${draft.title.trim()}`
    : `Approved ${platformsLabel(draft)} post copy`;
  const text = [`Platform: ${platformsLabel(draft)}`,
    draft.scheduledDate ? `Date: ${draft.scheduledDate}` : null, draft.title?.trim() ? `Title: ${draft.title.trim()}` : null, "", composePostText(draft)]
    .filter((line) => line !== null)
    .join("\n");
  const from = fromAddress(fromEmail, mail.fromName?.trim() ?? "");
  const provider = mail.provider === "resend" ? "resend" : "smtp";

  if (provider === "resend") {
    const apiKey = await resolveMailSecret("resendApiKey");
    if (!apiKey) throw new UserError("Resend is not configured.");
    const resend = new Resend(apiKey);
    const result = await resend.emails.send({ from, to: recipient, subject, text });
    if (result.error) throw new Error(result.error.message || "Resend could not send the approved copy.");
    return;
  }

  const host = mail.smtpHost?.trim() ?? "";
  const password = await resolveMailSecret("smtpPassword");
  if (!host || !password) throw new UserError("SMTP is not configured.");
  const transporter = nodemailer.createTransport({
    host,
    port: mail.smtpPort || 587,
    secure: Boolean(mail.smtpSecure),
    auth: mail.smtpUsername ? { user: mail.smtpUsername, pass: password } : { user: fromEmail, pass: password },
  });
  await transporter.sendMail({ from, to: recipient, subject, text });
}
