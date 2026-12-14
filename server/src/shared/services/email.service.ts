import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import * as nodemailer from "nodemailer";

export interface EmailSendResult {
  success: boolean;
  messageId?: string;
  response?: string;
  accepted?: string[];
  rejected?: string[];
}

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private transporter: nodemailer.Transporter;

  constructor(private config: ConfigService) {
    this.transporter = nodemailer.createTransport({
      host: config.get("app.smtpHost"),
      port: config.get<number>("app.smtpPort"),
      secure: config.get<number>("app.smtpPort") === 465,
      auth: {
        user: config.get("app.smtpUser"),
        pass: config.get("app.smtpPass"),
      },
    });
  }

  async send(
    to: string | string[],
    subject: string,
    html: string,
    attachments?: nodemailer.SendMailOptions["attachments"],
    deliveryKey?: string,
  ): Promise<boolean> {
    return (
      await this.sendDetailed(to, subject, html, attachments, deliveryKey)
    ).success;
  }

  async sendDetailed(
    to: string | string[],
    subject: string,
    html: string,
    attachments?: nodemailer.SendMailOptions["attachments"],
    deliveryKey?: string,
  ): Promise<EmailSendResult> {
    try {
      const result = await this.transporter.sendMail({
        from: this.config.get<string>("app.smtpFrom"),
        to: Array.isArray(to) ? to.join(", ") : to,
        subject,
        html,
        attachments,
        ...(deliveryKey
          ? {
              messageId: `<${deliveryKey}@ars.local>`,
              headers: { "X-ARS-Delivery-Key": deliveryKey },
            }
          : {}),
      });
      this.logger.log(`Email sent to ${to}: ${subject}`);
      return {
        success: true,
        messageId: result.messageId,
        response: result.response,
        accepted: result.accepted?.map(String),
        rejected: result.rejected?.map(String),
      };
    } catch (err: any) {
      this.logger.error(`Failed to send email to ${to}: ${err.message}`);
      return { success: false };
    }
  }

  async sendPasswordReset(to: string, token: string): Promise<void> {
    await this.send(
      to,
      "Réinitialisation du mot de passe — ARS ERP",
      `<p>Votre code de réinitialisation : <strong>${token}</strong></p>
       <p>Ce code expire dans 1 heure.</p>`,
    );
  }

  async sendWorkflowNotification(
    to: string,
    taskType: string,
    description: string,
  ): Promise<void> {
    await this.send(
      to,
      `[ARS ERP] Nouvelle tâche : ${taskType}`,
      `<p>${description}</p>`,
    );
  }
}
