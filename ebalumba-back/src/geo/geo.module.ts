import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Region } from './entities/region.entity';
import { LocationAlias } from './entities/location-alias.entity';
import { GeoService } from './geo.service';
import { GeoController } from './geo.controller';
import { RegionsController } from './regions.controller';
import { LocationAliasIndexService } from './location-alias-index.service';

/**
 * The region catalogue (country, state, district, community; settlements are
 * aliases of their community) and the in-memory location alias index that
 * turns place phrases into regions, with the tier rules for same-named places.
 * Serves the catalogue and point-to-region lookup (PostGIS) to clients. Regions
 * and aliases are written only by the seed steps; this module reads them.
 */
@Module({
  imports: [TypeOrmModule.forFeature([Region, LocationAlias])],
  controllers: [GeoController, RegionsController],
  providers: [GeoService, LocationAliasIndexService],
  exports: [GeoService, LocationAliasIndexService, TypeOrmModule],
})
export class GeoModule {}
