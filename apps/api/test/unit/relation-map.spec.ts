import { describe, expect, it } from 'vitest';
import { buildRelationMap } from '../../src/prisma/firm-scope.extension.js';
import { unscoped } from '../helpers/db.js';

describe('buildRelationMap', () => {
  it('classifies every model in the schema', () => {
    const map = buildRelationMap(unscoped);
    expect(map.get('Case')?.get('client')).toBe('Client');
    expect(map.get('Court')?.get('cases')).toBe('Case');
  });

  it('refuses to start when a model is not classified', () => {
    const fake = { _runtimeDataModel: { models: { NewThing: { fields: [] } } } };
    expect(() => buildRelationMap(fake)).toThrow(/NewThing is not classified/);
  });

  it('refuses to start when Prisma no longer exposes the data model', () => {
    expect(() => buildRelationMap({})).toThrow(/runtime data model not found/);
  });
});
