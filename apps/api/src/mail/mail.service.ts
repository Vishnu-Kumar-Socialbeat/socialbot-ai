import { Inject, Injectable } from '@nestjs/common';
import type { ApiEnv } from '@socialbot/config';
import nodemailer, { type Transporter } from 'nodemailer';
import type { Logger } from '../common/logger.js';
import { ENV, LOGGER } from '../infra/tokens.js';

export interface OutgoingMail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** SMTP adapter (Mailpit locally). `memory` transport keeps messages for tests only. */
@Injectable()
export class MailService {
  private readonly transport: Transporter | null;
  readonly outbox: OutgoingMail[] = [];

  constructor(
    @Inject(ENV) private readonly env: ApiEnv,
    @Inject(LOGGER) private readonly log: Logger,
  ) {
    this.transport =
      env.EMAIL_TRANSPORT === 'memory'
        ? null
        : nodemailer.createTransport({
            host: env.SMTP_HOST,
            port: env.SMTP_PORT,
            secure: env.SMTP_SECURE,
            auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } : undefined,
          });
  }

  async send(mail: OutgoingMail) {
    if (!this.transport) {
      this.outbox.push(mail);
      return;
    }
    try {
      await this.transport.sendMail({ from: this.env.EMAIL_FROM, ...mail });
    } catch (err) {
      // Do not fail the user flow on transient SMTP errors; the user can resend. Logged without recipient.
      this.log.error({ err: (err as Error).message, subject: mail.subject }, 'email send failed');
    }
  }

  /** Minimal, accessible transactional template. All dynamic values are escaped. */
  render(opts: { heading: string; intro: string; cta?: { label: string; url: string }; footer?: string }) {
    const text = [
      opts.heading,
      '',
      opts.intro,
      opts.cta ? `\n${opts.cta.label}: ${opts.cta.url}` : '',
      '',
      opts.footer ?? '',
    ]
      .join('\n')
      .trim();
    const html = `<!doctype html><html><body style="margin:0;background:#f6f7fb;font-family:Inter,Segoe UI,Arial,sans-serif;color:#0B1020">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" style="max-width:520px;background:#fff;border-radius:16px;padding:32px">
<tr><td style="font-weight:700;font-size:15px;color:#2563EB">SocialBot AI</td></tr>
<tr><td style="padding-top:16px;font-size:22px;font-weight:700">${esc(opts.heading)}</td></tr>
<tr><td style="padding-top:12px;font-size:15px;line-height:1.6;color:#374151">${esc(opts.intro)}</td></tr>
${
  opts.cta
    ? `<tr><td style="padding-top:24px"><a href="${esc(opts.cta.url)}" style="display:inline-block;background:#2563EB;color:#fff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:10px">${esc(opts.cta.label)}</a></td></tr>
<tr><td style="padding-top:16px;font-size:12px;color:#6B7280;word-break:break-all">Or paste this link: ${esc(opts.cta.url)}</td></tr>`
    : ''
}
${opts.footer ? `<tr><td style="padding-top:24px;font-size:12px;color:#6B7280">${esc(opts.footer)}</td></tr>` : ''}
</table></td></tr></table></body></html>`;
    return { text, html };
  }
}
