import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { MAX_FOUNDING_FIRMS } from '@gaskiya/shared';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { markFounding } from '../../src/billing/founding.js';
import { env } from '../../src/config/env.js';
import { configureApp } from '../../src/configure-app.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers } from '../helpers/firms.js';

let app: INestApplication;
let h: ReturnType<typeof firmHelpers>;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  h = firmHelpers(app);
  await resetDatabase();
});
afterEach(() => {
  env().FOUNDING_OFFER_PUBLIC = 'false';
});
afterAll(async () => {
  await app?.close();
});

const places = () => request(app.getHttpServer()).get('/public/founding-places');

describe('Founding places on the pricing page', () => {
  it('says nothing while the offer isn’t public (the default)', async () => {
    const res = await places();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ placesLeft: null });
  });

  it('when public: only the number of places left, to anyone, no sign-in', async () => {
    env().FOUNDING_OFFER_PUBLIC = 'true';
    const used = await unscoped.firm.count({ where: { isFoundingMember: true } });
    expect((await places()).body).toEqual({ placesLeft: MAX_FOUNDING_FIRMS - used });
    const f = await h.newFirm();
    await markFounding(unscoped, f.slug);
    const res = await places();
    expect(res.body).toEqual({ placesLeft: MAX_FOUNDING_FIRMS - used - 1 });
    expect(Object.keys(res.body)).toEqual(['placesLeft']);
  });
});
