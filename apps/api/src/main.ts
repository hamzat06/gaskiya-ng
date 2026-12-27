import './instrument.js';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { env } from './config/env.js';
import { configureApp } from './configure-app.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { rawBody: true }); // Paystack webhook signatures
  configureApp(app);
  await app.listen(env().PORT, '::');
}

void bootstrap();
