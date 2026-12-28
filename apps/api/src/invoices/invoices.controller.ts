import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import {
  CancelInvoiceBody,
  InvoiceBody,
  type InvoiceDetail,
  InvoiceRemindersBody,
  type InvoiceSettings,
  InvoiceSettingsBody,
  InvoicesQuery,
  type InvoicesResponse,
  RecordPaymentBody,
  ReversePaymentBody,
  SendInvoiceBody,
} from '@gaskiya/shared';
import type { Response } from 'express';
import type { z } from 'zod';
import { Roles } from '../common/auth/decorators.js';
import { ZodPipe } from '../common/http/zod.pipe.js';
import { renderInvoicePdf } from './invoice-pdf.js';
import { InvoiceMailService } from './invoice-mail.service.js';
import { InvoicePaymentsService } from './invoice-payments.service.js';
import { InvoiceSettingsService } from './invoice-settings.service.js';
import { InvoicesService } from './invoices.service.js';

const uuid = new ParseUUIDPipe({ version: '7', errorHttpStatusCode: 404 });

/**
 * SPEC roles: Admins and Lawyers create, send and record payments; Staff only when the Admin
 * allows them to view invoices and record payments. The service checks who may see what.
 */
@Controller('invoices')
export class InvoicesController {
  constructor(
    private readonly invoices: InvoicesService,
    private readonly payments: InvoicePaymentsService,
    private readonly settings: InvoiceSettingsService,
    private readonly mail: InvoiceMailService,
  ) {}

  @Get('settings')
  getSettings(): Promise<InvoiceSettings> {
    return this.settings.get();
  }

  @Put('settings')
  @Roles('ADMIN')
  saveSettings(
    @Body(new ZodPipe(InvoiceSettingsBody)) body: z.output<typeof InvoiceSettingsBody>,
  ): Promise<InvoiceSettings> {
    return this.settings.save(body);
  }

  @Get()
  list(
    @Query(new ZodPipe(InvoicesQuery)) query: z.output<typeof InvoicesQuery>,
  ): Promise<InvoicesResponse> {
    return this.invoices.list(query);
  }

  @Post()
  create(
    @Body(new ZodPipe(InvoiceBody)) body: z.output<typeof InvoiceBody>,
  ): Promise<InvoiceDetail> {
    return this.invoices.create(body);
  }

  @Get(':id')
  get(@Param('id', uuid) id: string): Promise<InvoiceDetail> {
    return this.invoices.get(id);
  }

  @Put(':id')
  update(
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(InvoiceBody)) body: z.output<typeof InvoiceBody>,
  ): Promise<InvoiceDetail> {
    return this.invoices.update(id, body);
  }

  /** Drafts only (Admins). Sent invoices are cancelled instead. */
  @Delete(':id')
  @Roles('ADMIN')
  @HttpCode(204)
  trash(@Param('id', uuid) id: string): Promise<void> {
    return this.invoices.trash(id);
  }

  @Post(':id/send')
  @HttpCode(200)
  send(
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(SendInvoiceBody)) body: z.output<typeof SendInvoiceBody>,
  ): Promise<InvoiceDetail> {
    return this.invoices.send(id, body.email);
  }

  @Post(':id/email')
  @HttpCode(200)
  email(@Param('id', uuid) id: string): Promise<InvoiceDetail> {
    return this.invoices.emailAgain(id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(CancelInvoiceBody)) body: z.output<typeof CancelInvoiceBody>,
  ): Promise<InvoiceDetail> {
    return this.invoices.cancel(id, body.reason);
  }

  @Post(':id/duplicate')
  duplicate(@Param('id', uuid) id: string): Promise<InvoiceDetail> {
    return this.invoices.duplicate(id);
  }

  @Put(':id/reminders')
  reminders(
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(InvoiceRemindersBody)) body: z.output<typeof InvoiceRemindersBody>,
  ): Promise<InvoiceDetail> {
    return this.invoices.setReminders(id, body.off);
  }

  @Post(':id/payments')
  recordPayment(
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(RecordPaymentBody)) body: z.output<typeof RecordPaymentBody>,
  ): Promise<InvoiceDetail> {
    return this.payments.record(id, body);
  }

  @Post(':id/payments/:paymentId/reverse')
  @HttpCode(200)
  reversePayment(
    @Param('id', uuid) id: string,
    @Param('paymentId', uuid) paymentId: string,
    @Body(new ZodPipe(ReversePaymentBody)) body: z.output<typeof ReversePaymentBody>,
  ): Promise<InvoiceDetail> {
    return this.payments.reverse(id, paymentId, body.note);
  }

  /** The PDF, for Download and Print. Same access check as the invoice page. */
  @Get(':id/pdf')
  async pdf(@Param('id', uuid) id: string, @Res() res: Response): Promise<void> {
    const inv = await this.invoices.get(id);
    const body = await renderInvoicePdf(inv, await this.mail.brand());
    const name = inv.number ?? 'draft-invoice';
    res
      .status(200)
      .set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${name}.pdf"`,
        'Cache-Control': 'private, no-store',
      })
      .send(body);
  }
}
