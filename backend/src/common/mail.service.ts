import nodemailer from 'nodemailer';
import { config } from '../config.js';
import { createLogger } from '../http/logger.js';

/** Sends email over SMTP_URL. Without it, emails are written to the log (development). */
export function createMailService() {
  const logger = createLogger('Mail');
  const transport = config().SMTP_URL ? nodemailer.createTransport(config().SMTP_URL) : null;

  async function send(to: string, subject: string, text: string): Promise<void> {
    if (!transport) {
      logger.log(`[email not sent: SMTP_URL unset] to=${to} subject="${subject}"\n${text}`);
      return;
    }
    await transport.sendMail({ from: config().EMAIL_FROM, to, subject, text });
  }

  /** `configured`: whether SMTP is set up (fixed at startup). */
  return { configured: transport !== null, send };
}

export type MailService = ReturnType<typeof createMailService>;
