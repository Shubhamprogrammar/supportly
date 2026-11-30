import { z } from 'zod';

const trimmed = (max: number) => z.string().trim().max(max);
const domain = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^(\*\.)?[a-z0-9.-]+(:\d+)?$/, 'Use a host name like shop.example.com');

export const createStoreSchema = z.object({
  name: trimmed(120).min(1),
  websiteUrl: z.url().max(500).optional(),
  supportEmail: z.email().max(320).optional(),
  currency: z.string().trim().toUpperCase().length(3).default('INR'),
  timezone: trimmed(64).default('Asia/Kolkata'),
  withDemoData: z.boolean().default(false),
});

export const updateStoreSchema = z
  .object({
    name: trimmed(120).min(1),
    websiteUrl: z.url().max(500).nullable(),
    supportEmail: z.email().max(320).nullable(),
    currency: z.string().trim().toUpperCase().length(3),
    timezone: trimmed(64),
    returnWindowDays: z.number().int().min(0).max(365),
    allowedDomains: z.array(domain).max(20),
  })
  .partial();

export const aiSettingsSchema = z
  .object({
    assistantName: trimmed(40).min(1),
    tone: z.enum(['friendly', 'professional', 'concise']),
    greeting: trimmed(300),
    customInstructions: trimmed(4000),
    bannedTopics: z.array(trimmed(200).min(1)).max(30),
    allowedActions: z.array(z.enum(['returns', 'cancellations'])).max(2),
    handoffEnabled: z.boolean(),
    memoryEnabled: z.boolean(),
    businessHours: trimmed(200).nullable(),
    maxFailedReplies: z.number().int().min(0).max(10),
  })
  .partial();

export const widgetSettingsSchema = z
  .object({
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    position: z.enum(['right', 'left']),
    launcherText: trimmed(40).min(1),
    voiceEnabled: z.boolean(),
  })
  .partial();

export const inviteSchema = z.object({
  email: z.email().max(320).transform((v) => v.toLowerCase()),
  role: z.enum(['admin', 'agent']),
});

export const roleSchema = z.object({ role: z.enum(['owner', 'admin', 'agent']) });
