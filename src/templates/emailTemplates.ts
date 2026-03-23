export type EmailTemplateName = "invite-user" | "api-key-rotated" | "rate-limit-warning";

export const emailTemplates: Record<EmailTemplateName, { subject: (params: Record<string, string>) => string; body: (params: Record<string, string>) => string }> = {
  "invite-user": {
    subject: ({ tenantName }) => `You were invited to ${tenantName}`,
    body: ({ recipientName, tenantName }) => `Hello ${recipientName},\n\nYou have been invited to tenant ${tenantName}.\n\nRegards,\nVelozity Platform`
  },
  "api-key-rotated": {
    subject: ({ tenantName }) => `API key rotated for ${tenantName}`,
    body: ({ ownerName }) => `Hello ${ownerName},\n\nYour tenant API key was rotated. Old key remains valid for 15 minutes.\n\nRegards,\nVelozity Platform`
  },
  "rate-limit-warning": {
    subject: ({ tenantName }) => `Rate limit warning for ${tenantName}`,
    body: ({ usagePercent }) => `Your tenant has reached ${usagePercent}% of the global per-minute request budget.`
  }
};
