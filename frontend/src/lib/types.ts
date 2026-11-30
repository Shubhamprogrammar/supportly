// Shapes of the backend's responses (see backend/src/**/views.ts and controllers).

export type Role = "owner" | "admin" | "agent";
export type Plan = "free" | "starter" | "growth";

export interface User {
  id: string;
  email: string;
  name: string;
  isPlatformAdmin: boolean;
}

export interface AiSettings {
  assistantName: string;
  tone: "friendly" | "professional" | "concise";
  greeting: string;
  customInstructions: string;
  bannedTopics: string[];
  allowedActions: Array<"returns" | "cancellations">;
  handoffEnabled: boolean;
  memoryEnabled: boolean;
  businessHours: string | null;
  maxFailedReplies: number;
}

export interface WidgetSettings {
  color: string;
  position: "right" | "left";
  launcherText: string;
  voiceEnabled: boolean;
}

export interface Store {
  id: string;
  name: string;
  websiteUrl: string | null;
  supportEmail: string | null;
  currency: string;
  timezone: string;
  returnWindowDays: number;
  plan: Plan;
  isDemo: boolean;
  role: Role;
  aiSettings: AiSettings;
  widgetSettings: WidgetSettings;
  widgetKey: string;
  allowedDomains: string[];
  identitySecret?: string;
  createdAt: string;
}

export interface Product {
  id: string;
  sku: string;
  title: string;
  description: string;
  category: string | null;
  price: number;
  stock: number;
  inStock: boolean;
  url: string | null;
  imageUrl: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export type OrderStatus = "pending" | "confirmed" | "shipped" | "delivered" | "cancelled" | "returned";
export type PaymentStatus = "paid" | "pending" | "cod" | "refunded";

export interface Order {
  id: string;
  orderNumber: string;
  status: OrderStatus;
  placedAt: string;
  total: number;
  currency: string;
  paymentStatus: PaymentStatus;
  items: Array<{ sku: string; title: string; quantity: number; price: number }>;
  fulfillment: {
    carrier: string | null;
    trackingNumber: string | null;
    trackingUrl: string | null;
    shippedAt: string | null;
    deliveredAt: string | null;
  };
  shippingAddress: { name?: string; line1?: string; city: string; state?: string; pincode: string; country?: string } | null;
  canCancel: boolean;
  returns: Array<{ returnNumber: string; status: ReturnStatus; createdAt: string }>;
  customerId: string | null;
  customerEmail: string;
  cancelledAt: string | null;
  createdAt: string;
}

export type ReturnStatus = "requested" | "approved" | "rejected" | "received" | "refunded";

export interface ReturnRequest {
  id: string;
  returnNumber: string;
  orderId: string;
  orderNumber?: string;
  customerEmail?: string;
  itemSkus: string[] | null;
  reason: string;
  status: ReturnStatus;
  createdBy: "ai" | "agent" | "customer" | "system";
  conversationId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Customer {
  id: string;
  email: string | null;
  name: string | null;
  phone: string | null;
  verified: boolean;
  emailVerifiedAt: string | null;
  lastSeenAt: string | null;
  createdAt: string;
}

export interface Memory {
  id: string;
  content: string;
  category: string;
  created_at: string;
}

export type ConversationStatus = "ai" | "waiting_human" | "human" | "closed";

export interface HandoffSummary {
  issue: string;
  attempted: string;
  order_numbers: string[];
  sentiment: string;
  next_step: string;
  language: string;
}

export interface Conversation {
  id: string;
  customerId: string;
  channel: "chat" | "voice";
  status: ConversationStatus;
  assignedAgentId: string | null;
  subject: string | null;
  aiSummary: HandoffSummary | null;
  isTest: boolean;
  handedOffAt: string | null;
  closedAt: string | null;
  resolvedBy: "ai" | "agent" | null;
  lastMessageAt: string;
  messageCount: number;
  csat: number | null;
  createdAt: string;
  customer?: Customer;
}

export type Card = { type: string } & Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface Message {
  id: string;
  conversationId: string;
  role: "customer" | "ai" | "agent" | "system";
  content: string;
  cards: Card[];
  authorName?: string;
  createdAt: string;
}

export type TicketStatus = "open" | "pending" | "solved" | "closed";
export type Priority = "low" | "normal" | "high" | "urgent";

export interface Ticket {
  id: string;
  number: number;
  conversationId: string | null;
  customerId: string | null;
  subject: string;
  reason: string | null;
  priority: Priority;
  status: TicketStatus;
  assigneeId: string | null;
  tags: string[];
  aiSummary: HandoffSummary | null;
  requestedBy: "assistant" | "customer" | "rule" | "agent";
  solvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  customerEmail?: string | null;
  customerName?: string | null;
  assigneeName?: string | null;
  notes?: Array<{ id: string; body: string; createdAt: string; authorName: string | null }>;
}

export interface KnowledgeDocument {
  id: string;
  title: string;
  source_type: "file" | "url" | "text";
  source_ref: string | null;
  status: "processing" | "ready" | "failed";
  error: string | null;
  chunk_count: number;
  char_count: number;
  times_used: number;
  created_at: string;
  updated_at: string;
}

export interface Member {
  id: string;
  email: string;
  name: string;
  role: Role;
  joinedAt: string;
}

export interface CannedReply {
  id: string;
  title: string;
  body: string;
}

export interface Analytics {
  range: { from: string; to: string };
  totals: {
    conversations: number;
    resolvedByAi: number;
    handedOff: number;
    openWithTeam: number;
    aiResolutionRate: number | null;
    handoffRate: number | null;
    avgFirstResponseSeconds: number | null;
    avgResolutionSeconds: number | null;
    csatAverage: number | null;
    csatResponses: number;
    messages: number;
    voiceConversations: number;
    inputTokens: number;
    outputTokens: number;
    returnsCreated: number;
    returnsByAi: number;
  };
  daily: Array<{ day: string; conversations: number; handed_off: number }>;
  busiestHours: Array<{ hour: number; messages: number }>;
  aiActions: Array<{ type: string; count: number }>;
  csatDistribution: Array<{ score: number; count: number }>;
  recentHandoffs: Array<{ issue: string; priority: Priority; number: number; created_at: string }>;
  usage: { plan: Plan; conversationsThisMonth: number; limit: number };
}
