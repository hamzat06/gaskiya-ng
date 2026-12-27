import { Controller, Get, Query } from '@nestjs/common';
import {
  ConflictQuery,
  type ConflictResponse,
  SearchQuery,
  type SearchResponse,
} from '@gaskiya/shared';
import type { z } from 'zod';
import { ZodPipe } from '../common/http/zod.pipe.js';
import { SearchService } from './search.service.js';

/** Every role may search and run a conflict check (SPEC roles table). */
@Controller()
export class SearchController {
  constructor(private readonly search: SearchService) {}

  @Get('search')
  find(
    @Query(new ZodPipe(SearchQuery)) query: z.output<typeof SearchQuery>,
  ): Promise<SearchResponse> {
    return this.search.search(query.q);
  }

  @Get('conflicts')
  conflicts(
    @Query(new ZodPipe(ConflictQuery)) query: z.output<typeof ConflictQuery>,
  ): Promise<ConflictResponse> {
    return this.search.conflicts(query.name);
  }
}
