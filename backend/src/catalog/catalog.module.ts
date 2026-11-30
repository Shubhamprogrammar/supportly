import { Module } from '@nestjs/common';
import { CatalogController } from './catalog.controller.js';
import { CatalogService } from './catalog.service.js';
import { DemoDataService } from './demo-data.service.js';
import { OrdersService } from './orders.service.js';

@Module({
  controllers: [CatalogController],
  providers: [CatalogService, OrdersService, DemoDataService],
  exports: [CatalogService, OrdersService, DemoDataService],
})
export class CatalogModule {}
