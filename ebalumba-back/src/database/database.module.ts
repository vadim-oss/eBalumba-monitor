import { DynamicModule, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppConfig } from '../common/config/app-config.service';
import { postgresDataSourceOptions } from './database-options';

/**
 * PostgreSQL connection (TypeORM) configured from `AppConfig`. The schema is
 * owned by the migrations in `./migrations`; the application applies them in
 * the database bootstrap phase, never through `synchronize`.
 */
@Module({})
export class DatabaseModule {
  static forRoot(): DynamicModule {
    return {
      module: DatabaseModule,
      imports: [
        TypeOrmModule.forRootAsync({
          inject: [AppConfig],
          useFactory: (appConfig: AppConfig) => ({
            ...postgresDataSourceOptions({
              host: appConfig.db.host(),
              port: appConfig.db.port(),
              user: appConfig.db.user(),
              password: appConfig.db.password(),
              database: appConfig.db.name(),
            }),
          }),
        }),
      ],
    };
  }
}
