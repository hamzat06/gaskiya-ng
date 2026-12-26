import { EventEmitter } from 'node:events';

/**
 * Decouples recorders from the inspector's storage. Prisma (query events) and other low-level
 * code emit here without depending on the Nest module, which avoids a PrismaService <->
 * InspectorService cycle. Nothing listens when the inspector is off.
 */
export interface QueryEvent {
  sql: string;
  durationMs: number;
}

export const inspectorBus = new EventEmitter<{ query: [QueryEvent] }>();
inspectorBus.setMaxListeners(5);
