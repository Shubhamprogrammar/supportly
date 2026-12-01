import "server-only";
import nodemailer, { type Transporter } from "nodemailer";
import { config } from "./config";

/** Account emails over SMTP_URL. Without it they are written to the server log (development). */
const globalForMail = globalThis as unknown as { storefrontMail?: Transporter | null };

function transport(): Transporter | null {
  if (globalForMail.storefrontMail === undefined) {
    globalForMail.storefrontMail = config.smtpUrl ? nodemailer.createTransport(config.smtpUrl) : null;
  }
  return globalForMail.storefrontMail;
}

export async function sendMail(to: string, subject: string, text: string): Promise<void> {
  const smtp = transport();
  if (!smtp) {
    if (process.env.NODE_ENV === "production") throw new Error("SMTP_URL is not set: account emails can't be sent.");
    console.info(`[mail] SMTP_URL unset, not sent. to=${to} subject="${subject}"\n${text}`);
    return;
  }
  await smtp.sendMail({ from: config.emailFrom, to, subject, text });
}
