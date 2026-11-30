import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { StoreController, StoresController } from './stores.controller.js';
import { StoresService } from './stores.service.js';

@Module({
  imports: [CatalogModule],
  controllers: [StoresController, StoreController],
  providers: [StoresService],
  exports: [StoresService],
})
export class StoresModule {}
