import { Injectable } from '@nestjs/common';
import { CONTACT_EMAIL, type EnterpriseEnquiryBody, FIRM_SIZE_LABEL } from '@gaskiya/shared';
import type { z } from 'zod';
import { RequestContextStore } from '../common/context/request-context.js';
import { EmailService } from '../notifications/email.service.js';
import { enterpriseEnquiryTemplate } from '../notifications/email.templates.js';
import { PrismaService } from '../prisma/prisma.service.js';

type Enquiry = z.output<typeof EnterpriseEnquiryBody>;

/**
 * "Talk to us" about Enterprise. Saved, then emailed to hello@ with the enquirer as reply-to.
 * Nothing goes to the address typed in, so the form can't be used to email strangers.
 */
@Injectable()
export class EnquiriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
  ) {}

  async enterprise(body: Enquiry): Promise<{ received: true }> {
    // The hidden field: people leave it empty. Bots get the same answer and nothing happens.
    if (body.website) return { received: true };
    const ctx = RequestContextStore.get();
    const firm = ctx?.firm
      ? await this.prisma.unscoped.firm.findUniqueOrThrow({
          where: { id: ctx.firm.id },
          select: { id: true, name: true, slug: true },
        })
      : null;
    await this.prisma.unscoped.enterpriseEnquiry.create({
      data: {
        name: body.name,
        firmName: body.firmName,
        email: body.email,
        phone: body.phone,
        firmSize: body.firmSize,
        message: body.message,
        firmId: firm?.id ?? null,
        userId: firm ? (ctx?.user?.id ?? null) : null,
        ip: ctx?.ip ?? null,
      },
    });
    this.email.sendInBackground({
      to: CONTACT_EMAIL,
      firmId: firm?.id ?? null,
      email: enterpriseEnquiryTemplate({
        ...body,
        firmSize: FIRM_SIZE_LABEL[body.firmSize],
        fromFirm: firm ? { name: firm.name, slug: firm.slug } : null,
      }),
    });
    return { received: true };
  }
}
