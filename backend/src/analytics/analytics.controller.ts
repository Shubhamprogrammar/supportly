import { Controller, Get, Module, Query, UseGuards } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { ConversationsModule } from '../conversations/conversations.module.js';
import { ConversationsService } from '../conversations/conversations.service.js';
import type { Database } from '../db/database.js';
import type { Store } from '../db/schema.js';
import { PLAN_LIMITS } from '../stores/defaults.js';
import { CurrentStore, StoreAccessGuard, StoreRole } from '../stores/store-access.guard.js';

const rangeSchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

/** Rows of a raw query (node-postgres returns one result, or several for multi-statement SQL). */
function rows<T = Record<string, unknown>>(result: unknown): T[] {
  const r = Array.isArray(result) ? result[result.length - 1] : result;
  return ((r as { rows?: T[] }).rows ?? []) as T[];
}

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/** Support metrics for one store over a date range (test chats excluded). */
@Controller('stores/:storeId/analytics')
@UseGuards(StoreAccessGuard)
export class AnalyticsController {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly conversations: ConversationsService,
  ) {}

  @Get()
  @StoreRole('agent')
  async overview(@CurrentStore() store: Store, @Query({ schema: rangeSchema }) range: { from?: Date; to?: Date }) {
    const to = range.to ?? new Date();
    const from = range.from ?? new Date(to.getTime() - 30 * 86_400_000);
    const scope = sql`c.store_id = ${store.id} and c.is_test = false and c.created_at >= ${from} and c.created_at < ${to}`;

    const [totals] = rows(
      await this.db.execute(sql`
        select
          count(*)::int as conversations,
          count(*) filter (where c.handed_off_at is null)::int as resolved_by_ai,
          count(*) filter (where c.handed_off_at is not null)::int as handed_off,
          count(*) filter (where c.status in ('waiting_human', 'human'))::int as open_with_team,
          avg(extract(epoch from (c.first_agent_reply_at - c.handed_off_at))) filter (where c.first_agent_reply_at is not null) as avg_first_response_seconds,
          avg(extract(epoch from (c.closed_at - c.created_at))) filter (where c.closed_at is not null) as avg_resolution_seconds,
          avg(c.csat) as csat_average,
          count(c.csat)::int as csat_responses,
          coalesce(sum(c.input_tokens), 0)::bigint as input_tokens,
          coalesce(sum(c.output_tokens), 0)::bigint as output_tokens,
          coalesce(sum(c.message_count), 0)::int as messages,
          count(*) filter (where c.channel = 'voice')::int as voice_conversations
        from conversations c where ${scope}`),
    );

    const daily = rows(
      await this.db.execute(sql`
        select to_char(date_trunc('day', c.created_at at time zone ${store.timezone}), 'YYYY-MM-DD') as day,
               count(*)::int as conversations,
               count(*) filter (where c.handed_off_at is not null)::int as handed_off
        from conversations c where ${scope}
        group by 1 order by 1`),
    );

    const hours = rows(
      await this.db.execute(sql`
        select extract(hour from m.created_at at time zone ${store.timezone})::int as hour, count(*)::int as messages
        from messages m join conversations c on c.id = m.conversation_id
        where ${scope} and m.role = 'customer'
        group by 1 order by 1`),
    );

    const actions = rows(
      await this.db.execute(sql`
        select card->>'type' as type, count(*)::int as count
        from messages m join conversations c on c.id = m.conversation_id,
             jsonb_array_elements(m.cards) card
        where ${scope} and m.role = 'ai'
        group by 1 order by 2 desc`),
    );

    const csat = rows(
      await this.db.execute(sql`
        select c.csat as score, count(*)::int as count from conversations c
        where ${scope} and c.csat is not null group by 1 order by 1`),
    );

    const topics = rows(
      await this.db.execute(sql`
        select coalesce(t.ai_summary->>'issue', t.subject) as issue, t.priority, t.number, t.created_at
        from tickets t where t.store_id = ${store.id} and t.created_at >= ${from} and t.created_at < ${to}
        order by t.created_at desc limit 10`),
    );

    const [returnsRow] = rows(
      await this.db.execute(sql`
        select count(*)::int as total, count(*) filter (where created_by = 'ai')::int as by_ai
        from return_requests where store_id = ${store.id} and created_at >= ${from} and created_at < ${to}`),
    );

    const conversations = Number(totals.conversations) || 0;
    return {
      range: { from, to },
      totals: {
        conversations,
        resolvedByAi: Number(totals.resolved_by_ai),
        handedOff: Number(totals.handed_off),
        openWithTeam: Number(totals.open_with_team),
        aiResolutionRate: conversations ? Number(totals.resolved_by_ai) / conversations : null,
        handoffRate: conversations ? Number(totals.handed_off) / conversations : null,
        avgFirstResponseSeconds: num(totals.avg_first_response_seconds),
        avgResolutionSeconds: num(totals.avg_resolution_seconds),
        csatAverage: num(totals.csat_average),
        csatResponses: Number(totals.csat_responses),
        messages: Number(totals.messages),
        voiceConversations: Number(totals.voice_conversations),
        inputTokens: Number(totals.input_tokens),
        outputTokens: Number(totals.output_tokens),
        returnsCreated: Number(returnsRow.total),
        returnsByAi: Number(returnsRow.by_ai),
      },
      daily,
      busiestHours: hours,
      aiActions: actions,
      csatDistribution: csat,
      recentHandoffs: topics,
      usage: {
        plan: store.plan,
        conversationsThisMonth: await this.conversations.monthlyUsage(store.id),
        limit: PLAN_LIMITS[store.plan].conversations,
      },
    };
  }
}

@Module({ imports: [ConversationsModule], controllers: [AnalyticsController] })
export class AnalyticsModule {}
