import './instrument.js';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { env } from './config/env.js';
import { assertNoTestFirms } from './config/test-firm-check.js';
import { assertNoTestPasswordAccounts } from './config/test-password-check.js';
import { configureApp } from './configure-app.js';
import { PrismaService } from './prisma/prisma.service.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { rawBody: true }); // Paystack webhook signatures
  try {
    await assertNoTestPasswordAccounts(app.get(PrismaService).unscoped);
    await assertNoTestFirms(app.get(PrismaService).unscoped);
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    await app.close();
    process.exit(1);
  }
  configureApp(app);
  await app.listen(env().PORT, '::');
}

void bootstrap();
