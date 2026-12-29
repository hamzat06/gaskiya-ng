import { Prisma } from '../../generated/prisma/client.js';
import { RequestContextStore } from '../common/context/request-context.js';

/**
 * Firm isolation (CLAUDE.md "Firm isolation is mandatory").
 *
 * Every query made through the scoped client on a firm-owned model gets `firm_id` from the
 * request's active firm. There is no way to pass a different firm: a mismatching firmId throws.
 *
 * Model groups:
 * - FIRM_OWNED: have a firm_id column. Reads/updates/deletes are filtered by it, creates have it
 *   filled in, and changing it is refused.
 * - Firm: the tenant row itself. Filtered by `id`. Create and delete are refused (sign-up and
 *   closing a firm use the unscoped client in their own services).
 * - SHARED (User, Court, Judge, RefreshToken, EmailCode): not filtered. A query that starts on a
 *   shared model may not reach into firm-owned data through relations (include, select, _count,
 *   where, orderBy, nested writes), because that path has no firm filter. Use the unscoped client
 *   in auth/users code when that is really needed.
 *
 * Nested writes: firm-owned children reference their parent through (firm_id, parent_id), so a
 * nested create inherits the parent's firm and Postgres rejects any mismatch. `connect`,
 * `connectOrCreate`, `set` and `disconnect` on relations are refused in the scoped client: write
 * the foreign-key scalars instead (unchecked inputs), which the composite keys then verify.
 */

export const FIRM_OWNED_MODELS = new Set<string>([
  'Membership',
  'Invite',
  'Client',
  'Case',
  'CaseParty',
  'CaseAssignment',
  'Hearing',
  'CaseNote',
  'Document',
  'DocumentText',
  'Invoice',
  'InvoiceItem',
  'Payment',
  'Subscription',
  'BillingCheckout',
  'SubscriptionPayment',
  'NotificationPreference',
  'NotificationLog',
  'PushSubscription',
  'CaseLink',
  'CaseLinkCode',
  'CaseLinkVisit',
  'AuditLog',
  'DataImport',
  'DataExport',
  'PendingUpload',
  'StoragePack',
]);

export const SHARED_MODELS = new Set<string>([
  'User',
  'Court',
  'Judge',
  'RefreshToken',
  'EmailCode',
  'BackupCode',
  'TrustedDevice',
]);

/** Operational tables the app's firm code must never touch. Only the unscoped client may. */
export const SYSTEM_MODELS = new Set<string>([
  'InspectorEntry',
  'BillingEvent',
  'SessionFirm',
  'EnterpriseEnquiry',
  // Operator console (Gaskiya staff): read and written only by the ops module and its CLI.
  'OperatorUser',
  'OperatorRefreshToken',
  'OperatorAuditLog',
  // Whole-platform KPI history for the console (no firm data).
  'MetricSnapshot',
  'BackupRun',
  // The weekly storage check's results (counts and firm ids only).
  'StorageCheck',
]);

const INSERT_ONLY_MODELS = new Set<string>(['AuditLog', 'OperatorAuditLog']);

const READ_OPS = new Set([
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'count',
  'aggregate',
  'groupBy',
]);
const WHERE_WRITE_OPS = new Set([
  'update',
  'updateMany',
  'updateManyAndReturn',
  'delete',
  'deleteMany',
]);
const CREATE_OPS = new Set(['create', 'createMany', 'createManyAndReturn']);
const FORBIDDEN_RELATION_WRITES = new Set(['connect', 'connectOrCreate', 'set', 'disconnect']);

export class FirmScopeError extends Error {
  constructor(message: string) {
    super(`[firm-scope] ${message}`);
    this.name = 'FirmScopeError';
  }
}

/** model -> relation field -> target model, from Prisma's runtime data model. */
export type RelationMap = Map<string, Map<string, string>>;

interface RuntimeDataModel {
  models: Record<string, { fields: { name: string; kind: string; type: string }[] }>;
}

export function buildRelationMap(client: unknown): RelationMap {
  const dm = (client as { _runtimeDataModel?: RuntimeDataModel })._runtimeDataModel;
  if (!dm?.models) {
    // Fail at boot, not silently at query time, if a Prisma upgrade moves this.
    throw new FirmScopeError('Prisma runtime data model not found; cannot build relation map');
  }
  const map: RelationMap = new Map();
  for (const [model, def] of Object.entries(dm.models)) {
    const rel = new Map<string, string>();
    for (const f of def.fields) if (f.kind === 'object') rel.set(f.name, f.type);
    map.set(model, rel);
  }
  for (const model of map.keys()) {
    if (
      model !== 'Firm' &&
      !FIRM_OWNED_MODELS.has(model) &&
      !SHARED_MODELS.has(model) &&
      !SYSTEM_MODELS.has(model)
    ) {
      // A new model must be classified before the app will start.
      throw new FirmScopeError(`Model ${model} is not classified as firm-owned or shared`);
    }
  }
  return map;
}

const isFirmData = (model: string) => model === 'Firm' || FIRM_OWNED_MODELS.has(model);
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof Date);

/**
 * Walks a query's arguments and refuses any path that goes from a shared model into firm data,
 * and any relation connect/set/disconnect. Also checks nested create data carries no foreign firmId.
 */
export function assertSafeArgs(
  relations: RelationMap,
  model: string,
  args: unknown,
  firmId: string,
): void {
  const visit = (current: string, node: unknown, path: string, inData: boolean): void => {
    if (Array.isArray(node)) {
      node.forEach((n, i) => visit(current, n, `${path}[${i}]`, inData));
      return;
    }
    if (!isObject(node)) return;
    const rels = relations.get(current);

    for (const [key, value] of Object.entries(node)) {
      if (value === undefined) continue;
      const here = path ? `${path}.${key}` : key;

      if (inData && key === 'firmId' && isFirmData(current) && value !== firmId) {
        throw new FirmScopeError(`${here}: firmId does not match the active firm`);
      }
      const target = rels?.get(key);
      if (target) {
        if (inData && isObject(value)) {
          for (const op of Object.keys(value)) {
            if (FORBIDDEN_RELATION_WRITES.has(op)) {
              throw new FirmScopeError(`${here}.${op}: write the foreign-key field instead`);
            }
          }
        }
        if (!isFirmData(current) && isFirmData(target)) {
          throw new FirmScopeError(
            `${here}: ${current} is shared; it cannot reach firm data (${target}) in the scoped client`,
          );
        }
        visit(target, value, here, inData);
        continue;
      }

      if (
        key === '_count' ||
        key === 'select' ||
        key === 'include' ||
        key === 'where' ||
        key === 'orderBy'
      ) {
        visit(current, value, here, inData && key !== 'where');
        continue;
      }
      if (
        key === 'AND' ||
        key === 'OR' ||
        key === 'NOT' ||
        key === 'some' ||
        key === 'every' ||
        key === 'none' ||
        key === 'is' ||
        key === 'isNot'
      ) {
        visit(current, value, here, false);
        continue;
      }
      if (['data', 'create', 'update', 'createMany', 'upsert', 'updateMany'].includes(key)) {
        visit(current, value, here, true);
        continue;
      }
      // Scalar filters/values: nothing to check.
    }
  };

  visit(model, args, '', false);
}

function withFirmWhere(where: unknown, column: 'firmId' | 'id', firmId: string) {
  const base = isObject(where) ? where : {};
  if (column in base && base[column] !== undefined && base[column] !== firmId) {
    // The caller filtered on the column too (another firm's id, or an {in: [...]} filter).
    // Keep their condition alongside ours so a foreign id matches nothing.
    const and = base.AND === undefined ? [] : Array.isArray(base.AND) ? base.AND : [base.AND];
    return { ...base, [column]: firmId, AND: [...and, { [column]: base[column] }] };
  }
  return { ...base, [column]: firmId };
}

function withFirmData(data: unknown, firmId: string): Record<string, unknown> {
  if (!isObject(data)) throw new FirmScopeError('create data must be an object');
  if ('firm' in data)
    throw new FirmScopeError('use firmId-free unchecked input; firm is set automatically');
  if ('firmId' in data && data.firmId !== firmId) {
    throw new FirmScopeError('firmId does not match the active firm');
  }
  return { ...data, firmId };
}

function refuseFirmIdChange(data: unknown, firmId: string) {
  if (isObject(data) && 'firmId' in data && data.firmId !== firmId) {
    throw new FirmScopeError('firm_id can never be changed');
  }
}

export function firmScopeExtension(relations: RelationMap) {
  return Prisma.defineExtension({
    name: 'firm-scope',
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          const a = (args ?? {}) as Record<string, unknown>;

          if (SYSTEM_MODELS.has(model)) {
            throw new FirmScopeError(`${model} is a system table; the scoped client cannot use it`);
          }

          if (SHARED_MODELS.has(model)) {
            // No firm filter, but no path into firm data either. firmId only matters for nested
            // data checks, which the walker refuses before it gets there.
            assertSafeArgs(relations, model, a, RequestContextStore.firmId() ?? '');
            return query(a);
          }

          const firmId = RequestContextStore.firmId();
          if (!firmId) {
            throw new FirmScopeError(
              `${model}.${operation} needs an active firm. Use the unscoped client only in auth, sign-up or system code.`,
            );
          }
          assertSafeArgs(relations, model, a, firmId);

          if (
            INSERT_ONLY_MODELS.has(model) &&
            !READ_OPS.has(operation) &&
            !CREATE_OPS.has(operation)
          ) {
            throw new FirmScopeError(`${model} is insert-only`);
          }

          if (model === 'Firm') {
            if (
              CREATE_OPS.has(operation) ||
              operation === 'upsert' ||
              operation.startsWith('delete')
            ) {
              throw new FirmScopeError(`Firm.${operation} is not allowed in the scoped client`);
            }
            if (isObject(a.data) && 'id' in a.data)
              throw new FirmScopeError('Firm id can never be changed');
            return query({ ...a, where: withFirmWhere(a.where, 'id', firmId) });
          }

          if (READ_OPS.has(operation) || WHERE_WRITE_OPS.has(operation)) {
            if (WHERE_WRITE_OPS.has(operation)) refuseFirmIdChange(a.data, firmId);
            return query({ ...a, where: withFirmWhere(a.where, 'firmId', firmId) });
          }

          if (operation === 'create') {
            return query({ ...a, data: withFirmData(a.data, firmId) });
          }
          if (operation === 'createMany' || operation === 'createManyAndReturn') {
            const rows = Array.isArray(a.data) ? a.data : [a.data];
            return query({ ...a, data: rows.map((r) => withFirmData(r, firmId)) });
          }
          if (operation === 'upsert') {
            refuseFirmIdChange(a.update, firmId);
            return query({
              ...a,
              where: withFirmWhere(a.where, 'firmId', firmId),
              create: withFirmData(a.create, firmId),
            } as typeof args);
          }

          throw new FirmScopeError(`Unhandled operation ${model}.${operation}`);
        },
      },
    },
  });
}
