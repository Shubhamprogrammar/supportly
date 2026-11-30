import { Injectable, Logger } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import { config } from '../config.js';

/** Sends email over SMTP_URL. Without it, emails are written to the log (development). */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transport: Transporter | null = config().SMTP_URL
    ? nodemailer.createTransport(config().SMTP_URL)
    : null;

  get configured(): boolean {
    return this.transport !== null;
  }

  async send(to: string, subject: string, text: string): Promise<void> {
    if (!this.transport) {
      this.logger.log(`[email not sent: SMTP_URL unset] to=${to} subject="${subject}"\n${text}`);
      return;
    }
    await this.transport.sendMail({ from: config().EMAIL_FROM, to, subject, text });
  }
}
