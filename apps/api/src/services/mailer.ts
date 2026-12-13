import nodemailer, { type Transporter } from 'nodemailer';

export interface MailMessage {
  to: string;
  cc?: string[] | undefined;
  subject: string;
  text: string;
  attachments: { filename: string; content: Buffer; contentType: string }[];
}

export interface Mailer {
  send(msg: MailMessage): Promise<{ messageId: string }>;
}

/** SMTP si hi ha SMTP_URL; si no, transport JSON (no envia res, útil en desenvolupament i proves). */
export function createMailer(opts: { smtpUrl?: string | undefined; from: string }): Mailer & { transport: Transporter } {
  const transport = opts.smtpUrl ? nodemailer.createTransport(opts.smtpUrl) : nodemailer.createTransport({ jsonTransport: true });
  return {
    transport,
    async send(msg) {
      const info = await transport.sendMail({ from: opts.from, ...msg });
      return { messageId: String(info.messageId) };
    },
  };
}
