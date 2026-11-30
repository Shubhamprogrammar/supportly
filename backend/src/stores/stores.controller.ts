import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { z } from 'zod';
import type { StaffUser } from '../auth/auth.types.js';
import { config } from '../config.js';
import type { Role, Store } from '../db/schema.js';
import { CurrentStore, StoreAccessGuard, StoreRole } from './store-access.guard.js';
import {
  aiSettingsSchema,
  createStoreSchema,
  inviteSchema,
  roleSchema,
  updateStoreSchema,
  widgetSettingsSchema,
} from './stores.schemas.js';
import { StoresService, storeView } from './stores.service.js';

const uuid = z.uuid();

@Controller()
export class StoresController {
  constructor(private readonly stores: StoresService) {}

  @Get('stores')
  list(@CurrentUser() user: StaffUser) {
    return this.stores.listMine(user);
  }

  @Post('stores')
  create(@CurrentUser() user: StaffUser, @Body({ schema: createStoreSchema }) body: z.infer<typeof createStoreSchema>) {
    return this.stores.create(user, body);
  }

  @Post('invites/:token/accept')
  @HttpCode(200)
  accept(@CurrentUser() user: StaffUser, @Param('token', { schema: z.string().min(10).max(100) }) token: string) {
    return this.stores.acceptInvite(user, token);
  }
}

@Controller('stores/:storeId')
@UseGuards(StoreAccessGuard)
export class StoreController {
  constructor(private readonly stores: StoresService) {}

  @Get()
  @StoreRole('agent')
  get(@CurrentStore() store: Store, @CurrentStore('role') role: Role) {
    return storeView(store, role);
  }

  @Patch()
  @StoreRole('admin')
  async update(
    @CurrentStore() store: Store,
    @CurrentUser() user: StaffUser,
    @Body({ schema: updateStoreSchema }) body: z.infer<typeof updateStoreSchema>,
    @CurrentStore('role') role: Role,
  ) {
    return storeView(await this.stores.update(store, user, body), role);
  }

  @Patch('ai-settings')
  @StoreRole('admin')
  async aiSettings(
    @CurrentStore() store: Store,
    @CurrentUser() user: StaffUser,
    @Body({ schema: aiSettingsSchema }) body: z.infer<typeof aiSettingsSchema>,
    @CurrentStore('role') role: Role,
  ) {
    return storeView(await this.stores.updateAiSettings(store, user, body), role);
  }

  @Patch('widget-settings')
  @StoreRole('admin')
  async widgetSettings(
    @CurrentStore() store: Store,
    @Body({ schema: widgetSettingsSchema }) body: z.infer<typeof widgetSettingsSchema>,
    @CurrentStore('role') role: Role,
  ) {
    return storeView(await this.stores.updateWidgetSettings(store, body), role);
  }

  /** The snippet to paste into the store's website. */
  @Get('install')
  @StoreRole('agent')
  install(@CurrentStore() store: Store) {
    const origin = config().WEB_ORIGIN;
    return {
      widgetKey: store.widgetKey,
      snippet: `<script src="${origin}/widget/loader.js" data-key="${store.widgetKey}" async></script>`,
      identityExample:
        'window.SupportWidget = { identity: { email, name, hash } } // hash = HMAC-SHA256(identitySecret, email), computed on your server',
    };
  }

  @Post('rotate/:what')
  @StoreRole('owner')
  @HttpCode(200)
  async rotate(
    @CurrentStore() store: Store,
    @CurrentUser() user: StaffUser,
    @Param('what', { schema: z.enum(['widgetKey', 'identitySecret']) }) what: 'widgetKey' | 'identitySecret',
  ) {
    return storeView(await this.stores.rotate(store, user, what), 'owner');
  }

  @Delete()
  @StoreRole('owner')
  @HttpCode(204)
  remove(@CurrentStore() store: Store, @CurrentUser() user: StaffUser) {
    return this.stores.remove(store, user);
  }

  // --- team ---

  @Get('members')
  @StoreRole('agent')
  members(@CurrentStore() store: Store) {
    return this.stores.members(store);
  }

  @Post('members')
  @StoreRole('admin')
  invite(
    @CurrentStore() store: Store,
    @CurrentUser() user: StaffUser,
    @Body({ schema: inviteSchema }) body: z.infer<typeof inviteSchema>,
  ) {
    return this.stores.invite(store, user, body.email, body.role);
  }

  @Delete('invites/:inviteId')
  @StoreRole('admin')
  @HttpCode(204)
  revokeInvite(@CurrentStore() store: Store, @Param('inviteId', { schema: uuid }) inviteId: string) {
    return this.stores.revokeInvite(store, inviteId);
  }

  @Patch('members/:userId')
  @StoreRole('owner')
  @HttpCode(204)
  changeRole(
    @CurrentStore() store: Store,
    @CurrentUser() user: StaffUser,
    @Param('userId', { schema: uuid }) userId: string,
    @Body({ schema: roleSchema }) body: z.infer<typeof roleSchema>,
  ) {
    return this.stores.changeRole(store, user, userId, body.role);
  }

  @Delete('members/:userId')
  @StoreRole('admin')
  @HttpCode(204)
  removeMember(@CurrentStore() store: Store, @CurrentUser() user: StaffUser, @Param('userId', { schema: uuid }) userId: string) {
    return this.stores.removeMember(store, user, userId);
  }
}
