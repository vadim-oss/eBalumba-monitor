import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Installation } from './entities/installation.entity';
import { Region } from '../geo/entities/region.entity';
import { PreferencesModule } from '../preferences/preferences.module';
import { InstallationService } from './installation.service';
import {
  InstallationController,
  LocationController,
} from './installation.controller';

/**
 * Client installations (platform, home/current community, location mode);
 * their default notification preferences are written by `PreferencesModule`
 * on creation. An installation is an anonymous, device-scoped identity: the
 * routes are anonymous, there is no account and no credential, and the
 * installation id is the only client identity (anyone holding it can update
 * that installation). Nothing on the server is filtered by it.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([Installation, Region]),
    PreferencesModule,
  ],
  controllers: [InstallationController, LocationController],
  providers: [InstallationService],
  exports: [InstallationService],
})
export class InstallationModule {}
