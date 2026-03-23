import { Queue, Worker } from "bullmq";
import nodemailer from "nodemailer";
import { PrismaClient } from "@prisma/client";
import { env } from "../config/env.js";
import { emailTemplates, type EmailTemplateName } from "../templates/emailTemplates.js";

type EmailJobData = {
  logId: string;
  tenantId: string;
  recipient: string;
  template: EmailTemplateName;
  params: Record<string, string>;
};

export class EmailQueueEngine {
  readonly queue: Queue;
  readonly deadLetterQueue: Queue;
  private worker?: Worker;
  private readonly connection: { host: string; port: number; username?: string; password?: string; db?: number };

  constructor(private readonly redisUrl: string, private readonly db: PrismaClient) {
    const redisUrlObj = new URL(this.redisUrl);
    this.connection = {
      host: redisUrlObj.hostname,
      port: Number(redisUrlObj.port || 6379),
      username: redisUrlObj.username || undefined,
      password: redisUrlObj.password || undefined,
      db: redisUrlObj.pathname ? Number(redisUrlObj.pathname.replace("/", "") || 0) : 0
    };

    this.queue = new Queue("transactional-email", { connection: this.connection });
    this.deadLetterQueue = new Queue("transactional-email-dlq", {
      connection: this.connection
    });
  }

  async start() {
    const transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      auth: {
        user: env.SMTP_USER,
        pass: env.SMTP_PASS
      }
    });

    this.worker = new Worker(
      "transactional-email",
      async (job: { data: EmailJobData; attemptsMade: number }) => {
        const templateDef = emailTemplates[job.data.template];
        const mail = await transporter.sendMail({
          from: env.SMTP_FROM,
          to: job.data.recipient,
          subject: templateDef.subject(job.data.params),
          text: templateDef.body(job.data.params)
        });

        await this.db.emailDeliveryLog.update({
          where: { id: job.data.logId },
          data: {
            status: "SENT",
            sentAt: new Date(),
            attemptCount: job.attemptsMade + 1
          }
        });

        const preview = nodemailer.getTestMessageUrl(mail);
        if (preview) {
          console.info(`Email preview URL: ${preview}`);
        }
      },
      { connection: this.connection }
    );

    this.worker.on("failed", async (job, error) => {
      if (!job) {
        return;
      }

      const attempts = job.attemptsMade + 1;
      const exhausted = attempts >= 3;

      await this.db.emailDeliveryLog.update({
        where: { id: job.data.logId },
        data: {
          status: exhausted ? "FAILED" : "PENDING",
          attemptCount: attempts,
          lastError: error.message
        }
      });

      if (exhausted) {
        await this.deadLetterQueue.add("dead-letter", { ...job.data, error: error.message }, { removeOnComplete: true });
      }
    });
  }

  async enqueue(data: Omit<EmailJobData, "logId">) {
    const log = await this.db.emailDeliveryLog.create({
      data: {
        tenantId: data.tenantId,
        recipient: data.recipient,
        template: data.template,
        status: "PENDING",
        attemptCount: 0
      }
    });

    await this.queue.add(
      "send-transactional-email",
      {
        ...data,
        logId: log.id
      },
      {
        attempts: 3,
        backoff: {
          type: "exponential",
          delay: 1000
        },
        removeOnComplete: true
      }
    );
  }

  async queueDepth() {
    const [pending, failed] = await Promise.all([
      this.queue.getWaitingCount(),
      this.deadLetterQueue.getWaitingCount()
    ]);

    return {
      pending,
      failed
    };
  }
}
