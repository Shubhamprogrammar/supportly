import type { AiSettings, WidgetSettings } from '../db/schema.js';

export const DEFAULT_AI_SETTINGS: AiSettings = {
  assistantName: 'Assistant',
  tone: 'friendly',
  greeting: 'Hi! I can help with your orders, returns and questions about our products.',
  customInstructions: '',
  bannedTopics: [],
  allowedActions: ['returns', 'cancellations'],
  handoffEnabled: true,
  memoryEnabled: true,
  businessHours: null,
  maxFailedReplies: 2,
};

export const DEFAULT_WIDGET_SETTINGS: WidgetSettings = {
  color: '#4f46e5',
  position: 'right',
  launcherText: 'Chat with us',
  voiceEnabled: true,
};

/** Monthly AI conversation allowance per plan (test chats don't count). */
export const PLAN_LIMITS = {
  free: { conversations: 100, seats: 2, label: 'Free', priceMonthly: 0 },
  starter: { conversations: 1000, seats: 5, label: 'Starter', priceMonthly: 29 },
  growth: { conversations: 10000, seats: 25, label: 'Growth', priceMonthly: 99 },
} as const;
