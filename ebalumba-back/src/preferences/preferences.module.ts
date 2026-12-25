import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UserThreatPreference } from './entities/user-threat-preference.entity';
import { UserOfficialAlertLevelPreference } from './entities/user-official-alert-level-preference.entity';
import { UserSignalKindPreference } from './entities/user-signal-kind-preference.entity';
import { PreferencesService } from './preferences.service';
import { PreferencesController } from './preferences.controller';

/**
 * Per-installation notification preferences (official alert levels, hazard
 * types, signal kinds), stored for the client, which applies them to the
 * announcements it makes. Read and replaced as a whole; the defaults of a new
 * installation are written here too, so the preference tables have one owner.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      UserThreatPreference,
      UserOfficialAlertLevelPreference,
      UserSignalKindPreference,
    ]),
  ],
  controllers: [PreferencesController],
  providers: [PreferencesService],
  exports: [PreferencesService],
})
export class PreferencesModule {}
