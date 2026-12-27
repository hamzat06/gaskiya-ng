import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { type CaseNote, type CaseNotesResponse, NoteBody } from '@gaskiya/shared';
import type { z } from 'zod';
import { ZodPipe } from '../common/http/zod.pipe.js';
import { NotesService } from './notes.service.js';

const uuid = new ParseUUIDPipe({ version: '7', errorHttpStatusCode: 404 });

/** SPEC roles: every role adds notes on cases they can see. */
@Controller()
export class NotesController {
  constructor(private readonly notes: NotesService) {}

  @Get('cases/:id/notes')
  list(@Param('id', uuid) caseId: string): Promise<CaseNotesResponse> {
    return this.notes.list(caseId);
  }

  @Post('cases/:id/notes')
  create(
    @Param('id', uuid) caseId: string,
    @Body(new ZodPipe(NoteBody)) body: z.output<typeof NoteBody>,
  ): Promise<CaseNote> {
    return this.notes.create(caseId, body);
  }

  @Put('notes/:id')
  update(
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(NoteBody)) body: z.output<typeof NoteBody>,
  ): Promise<CaseNote> {
    return this.notes.update(id, body);
  }
}
