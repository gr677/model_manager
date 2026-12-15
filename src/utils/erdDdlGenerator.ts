/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { DiagramEdge, DiagramNode, ErdForeignKeyMetadata } from '../types/diagram';

export type SqlDialect = 'postgresql' | 'mysql' | 'sqlite' | 'sqlserver' | 'ansi';
export type ForeignKeyStyle = 'alter' | 'inline';
export type IdentifierQuoting = 'auto' | 'always' | 'never';

export interface GenerateDdlOptions {
  dialect: SqlDialect;
  includeDropStatements: boolean;
  includeIfNotExists: boolean;
  foreignKeyStyle: ForeignKeyStyle;
  includeComments: boolean;
  includeIndexes: boolean;
  inferMissingFkColumns: boolean;
  defaultSchema: string;
  quoteIdentifiers: IdentifierQuoting;
  pageTitle?: string;
}

export const DEFAULT_DDL_OPTIONS: GenerateDdlOptions = {
  dialect: 'postgresql',
  includeDropStatements: false,
  includeIfNotExists: true,
  foreignKeyStyle: 'alter',
  includeComments: true,
  includeIndexes: true,
  inferMissingFkColumns: true,
  defaultSchema: '',
  quoteIdentifiers: 'auto',
};

export interface DdlColumnModel {
  name: string;
  rawType: string;
  mappedType: string;
  isPk: boolean;
  isFk: boolean;
  isUnique: boolean;
  isNullable: boolean;
  defaultValue?: string;
  comment?: string;
  inferred?: boolean;
}

export interface DdlForeignKeyModel {
  constraintName: string;
  sourceTable: string;
  sourceSchema?: string;
  sourceColumns: string[];
  targetTable: string;
  targetSchema?: string;
  targetColumns: string[];
  onDelete?: string;
  onUpdate?: string;
  inferred?: boolean;
}

export interface DdlTableModel {
  nodeId: string;
  name: string;
  schema?: string;
  columns: DdlColumnModel[];
  primaryKeys: string[];
  foreignKeys: DdlForeignKeyModel[];
  uniqueColumns: string[];
  comment?: string;
}

export interface GenerateDdlResult {
  sql: string;
  tables: DdlTableModel[];
  foreignKeys: DdlForeignKeyModel[];
  warnings: string[];
  stats: {
    tableCount: number;
    columnCount: number;
    pkCount: number;
    fkCount: number;
    indexCount: number;
    dialect: SqlDialect;
  };
}

export const SQL_DIALECT_META: Record<
  SqlDialect,
  { label: string; shortLabel: string; extension: string; supportsAlterFk: boolean; supportsSchemas: boolean }
> = {
  postgresql: {
    label: 'PostgreSQL',
    shortLabel: 'Postgres 14+',
    extension: 'sql',
    supportsAlterFk: true,
    supportsSchemas: true,
  },
  mysql: {
    label: 'MySQL 8',
    shortLabel: 'MySQL',
    extension: 'sql',
    supportsAlterFk: true,
    supportsSchemas: true,
  },
  sqlite: {
    label: 'SQLite 3',
    shortLabel: 'SQLite',
    extension: 'sql',
    supportsAlterFk: false,
    supportsSchemas: false,
  },
  sqlserver: {
    label: 'SQL Server (T-SQL)',
    shortLabel: 'T-SQL',
    extension: 'sql',
    supportsAlterFk: true,
    supportsSchemas: true,
  },
  ansi: {
    label: 'ANSI SQL',
    shortLabel: 'ANSI',
    extension: 'sql',
    supportsAlterFk: true,
    supportsSchemas: true,
  },
};

const SQL_RESERVED_WORDS = new Set([
  'ADD', 'ALL', 'ALTER', 'AND', 'ANY', 'AS', 'ASC', 'AUTHORIZATION', 'BACKUP', 'BEGIN',
  'BETWEEN', 'BY', 'CASCADE', 'CASE', 'CHECK', 'COLUMN', 'COMMENT', 'CONSTRAINT', 'CREATE',
  'CROSS', 'CURRENT', 'CURRENT_DATE', 'CURRENT_TIME', 'CURRENT_TIMESTAMP', 'DATABASE',
  'DEFAULT', 'DELETE', 'DESC', 'DISTINCT', 'DROP', 'ELSE', 'END', 'ESCAPE', 'EXCEPT',
  'EXISTS', 'FALSE', 'FETCH', 'FOR', 'FOREIGN', 'FROM', 'FULL', 'FUNCTION', 'GRANT',
  'GROUP', 'HAVING', 'IF', 'IN', 'INDEX', 'INNER', 'INSERT', 'INTERSECT', 'INTO', 'IS',
  'JOIN', 'KEY', 'LEFT', 'LIKE', 'LIMIT', 'NOT', 'NULL', 'OF', 'ON', 'OR', 'ORDER',
  'OUTER', 'PRIMARY', 'PROCEDURE', 'PUBLIC', 'REFERENCES', 'REPLACE', 'RESTRICT',
  'RETURN', 'RIGHT', 'ROLLBACK', 'ROW', 'SCHEMA', 'SELECT', 'SET', 'SOME', 'TABLE',
  'THEN', 'TO', 'TOP', 'TRIGGER', 'TRUE', 'TRUNCATE', 'UNION', 'UNIQUE', 'UPDATE',
  'USER', 'USERS', 'USING', 'VALUES', 'VIEW', 'WHEN', 'WHERE', 'WITH',
]);

function sanitizeIdentifier(raw: string, fallback = 'unnamed'): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return fallback;
  // Strip outer quotes if user typed them into the label
  const stripped = trimmed.replace(/^[`"\[]+|[`"\]]+$/g, '').trim();
  const normalized = stripped
    .replace(/\s+/g, '_')
    .replace(/[^A-Za-z0-9_$]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!normalized) return fallback;
  if (/^[0-9]/.test(normalized)) return `t_${normalized}`;
  return normalized;
}

function splitQualifiedName(rawName: string): { schema?: string; name: string } {
  const cleaned = (rawName || '').trim();
  const dotIdx = cleaned.indexOf('.');
  if (dotIdx > 0 && dotIdx < cleaned.length - 1) {
    const schemaPart = sanitizeIdentifier(cleaned.slice(0, dotIdx), '');
    const tablePart = sanitizeIdentifier(cleaned.slice(dotIdx + 1), 'entity');
    return { schema: schemaPart || undefined, name: tablePart };
  }
  return { name: sanitizeIdentifier(cleaned, 'entity') };
}

function quoteIdent(ident: string, dialect: SqlDialect, mode: IdentifierQuoting): string {
  const needsQuotes =
    mode === 'always' ||
    (mode === 'auto' &&
      (SQL_RESERVED_WORDS.has(ident.toUpperCase()) || !/^[A-Za-z_][A-Za-z0-9_$]*$/.test(ident)));

  if (!needsQuotes) {
    return ident;
  }

  switch (dialect) {
    case 'mysql':
      return `\`${ident.replace(/`/g, '``')}\``;
    case 'sqlserver':
      return `[${ident.replace(/\]/g, ']]')}]`;
    case 'postgresql':
    case 'sqlite':
    case 'ansi':
    default:
      return `"${ident.replace(/"/g, '""')}"`;
  }
}

function formatTableRef(
  table: { name: string; schema?: string },
  options: GenerateDdlOptions
): string {
  const meta = SQL_DIALECT_META[options.dialect];
  const effectiveSchema = meta.supportsSchemas ? table.schema || options.defaultSchema.trim() : '';
  const quotedTable = quoteIdent(table.name, options.dialect, options.quoteIdentifiers);
  if (effectiveSchema) {
    return `${quoteIdent(effectiveSchema, options.dialect, options.quoteIdentifiers)}.${quotedTable}`;
  }
  return quotedTable;
}

function escapeSqlString(str: string): string {
  return str.replace(/'/g, "''");
}

function singularizeName(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('ies') && lower.length > 4) {
    return name.slice(0, -3) + 'y';
  }
  if (lower.endsWith('ses') || lower.endsWith('xes') || lower.endsWith('ches') || lower.endsWith('shes')) {
    return name.slice(0, -2);
  }
  if (lower.endsWith('s') && !lower.endsWith('ss') && lower.length > 2) {
    return name.slice(0, -1);
  }
  return name;
}

/**
 * Maps a column data type string into the target SQL dialect while preserving explicit parameters like VARCHAR(120) or NUMERIC(12, 2).
 */
export function mapColumnTypeToDialect(
  rawType: string,
  dialect: SqlDialect,
  isPk = false
): { sqlType: string; extraKeyword?: string } {
  const trimmed = (rawType || 'VARCHAR(255)').trim();
  const upper = trimmed.toUpperCase();

  // Extract base type & optional parenthesized length/precision e.g. VARCHAR(255)
  const parenMatch = trimmed.match(/^([A-Za-z0-9_\s]+?)(\s*\([^)]+\))(.*)$/);
  const baseUpper = (parenMatch ? parenMatch[1] : trimmed).trim().toUpperCase().replace(/\s+/g, ' ');
  const params = parenMatch ? parenMatch[2].trim() : '';
  const tail = parenMatch ? parenMatch[3].trim() : '';

  if (dialect === 'postgresql') {
    if (baseUpper === 'NVARCHAR' || baseUpper === 'VARCHAR2') return { sqlType: `VARCHAR${params || '(255)'}` };
    if (baseUpper === 'UNIQUEIDENTIFIER') return { sqlType: 'UUID' };
    if (baseUpper === 'DATETIME' || baseUpper === 'DATETIME2') return { sqlType: 'TIMESTAMPTZ' };
    if (baseUpper === 'BIT') return { sqlType: 'BOOLEAN' };
    if (baseUpper === 'JSON') return { sqlType: 'JSONB' };
    if (baseUpper === 'TINYINT' || baseUpper === 'SMALLINT') return { sqlType: 'SMALLINT' };
    if (baseUpper === 'INT' || baseUpper === 'INTEGER') return { sqlType: 'INTEGER' };
    return { sqlType: trimmed };
  }

  if (dialect === 'mysql') {
    if (baseUpper === 'SERIAL') return { sqlType: 'INT', extraKeyword: 'AUTO_INCREMENT' };
    if (baseUpper === 'BIGSERIAL') return { sqlType: 'BIGINT', extraKeyword: 'AUTO_INCREMENT' };
    if (baseUpper === 'SMALLSERIAL') return { sqlType: 'SMALLINT', extraKeyword: 'AUTO_INCREMENT' };
    if (baseUpper === 'UUID' || baseUpper === 'UNIQUEIDENTIFIER') return { sqlType: 'CHAR(36)' };
    if (baseUpper === 'TIMESTAMPTZ' || baseUpper === 'TIMESTAMP WITH TIME ZONE' || baseUpper === 'DATETIME2') {
      return { sqlType: 'DATETIME' };
    }
    if (baseUpper === 'JSONB') return { sqlType: 'JSON' };
    if (baseUpper === 'BYTEA' || baseUpper === 'VARBINARY') return { sqlType: 'LONGBLOB' };
    if (baseUpper === 'INTEGER') return { sqlType: `INT${params}` };
    if (baseUpper === 'NUMERIC') return { sqlType: `DECIMAL${params || '(12, 2)'}` };
    if (baseUpper === 'TEXT' && isPk) return { sqlType: 'VARCHAR(255)' };
    return { sqlType: trimmed };
  }

  if (dialect === 'sqlite') {
    if (baseUpper === 'SERIAL' || baseUpper === 'BIGSERIAL' || baseUpper === 'SMALLSERIAL') {
      return { sqlType: 'INTEGER' };
    }
    if (
      baseUpper === 'INT' ||
      baseUpper === 'INTEGER' ||
      baseUpper === 'BIGINT' ||
      baseUpper === 'SMALLINT' ||
      baseUpper === 'TINYINT' ||
      baseUpper === 'BOOLEAN' ||
      baseUpper === 'BOOL' ||
      baseUpper === 'BIT'
    ) {
      return { sqlType: 'INTEGER' };
    }
    if (
      baseUpper === 'FLOAT' ||
      baseUpper === 'DOUBLE' ||
      baseUpper === 'DOUBLE PRECISION' ||
      baseUpper === 'REAL' ||
      baseUpper === 'DECIMAL' ||
      baseUpper === 'NUMERIC'
    ) {
      return { sqlType: 'REAL' };
    }
    if (baseUpper === 'BLOB' || baseUpper === 'BYTEA' || baseUpper === 'VARBINARY') {
      return { sqlType: 'BLOB' };
    }
    return { sqlType: 'TEXT' };
  }

  if (dialect === 'sqlserver') {
    if (baseUpper === 'SERIAL') return { sqlType: 'INT', extraKeyword: 'IDENTITY(1,1)' };
    if (baseUpper === 'BIGSERIAL') return { sqlType: 'BIGINT', extraKeyword: 'IDENTITY(1,1)' };
    if (baseUpper === 'SMALLSERIAL') return { sqlType: 'SMALLINT', extraKeyword: 'IDENTITY(1,1)' };
    if (baseUpper === 'UUID') return { sqlType: 'UNIQUEIDENTIFIER' };
    if (baseUpper === 'BOOLEAN' || baseUpper === 'BOOL') return { sqlType: 'BIT' };
    if (baseUpper === 'TIMESTAMPTZ' || baseUpper === 'TIMESTAMP WITH TIME ZONE' || baseUpper === 'TIMESTAMP') {
      return { sqlType: 'DATETIME2' };
    }
    if (baseUpper === 'TEXT') return { sqlType: 'NVARCHAR(MAX)' };
    if (baseUpper === 'VARCHAR') return { sqlType: `NVARCHAR${params || '(255)'}` };
    if (baseUpper === 'JSON' || baseUpper === 'JSONB') return { sqlType: 'NVARCHAR(MAX)' };
    if (baseUpper === 'BYTEA') return { sqlType: 'VARBINARY(MAX)' };
    if (baseUpper === 'INTEGER') return { sqlType: 'INT' };
    return { sqlType: tail ? `${baseUpper}${params} ${tail}` : trimmed };
  }

  // ANSI SQL
  if (baseUpper === 'SERIAL' || baseUpper === 'BIGSERIAL') {
    return { sqlType: baseUpper === 'BIGSERIAL' ? 'BIGINT' : 'INTEGER', extraKeyword: 'GENERATED BY DEFAULT AS IDENTITY' };
  }
  if (baseUpper === 'UUID' || baseUpper === 'UNIQUEIDENTIFIER') return { sqlType: 'CHAR(36)' };
  if (baseUpper === 'TIMESTAMPTZ') return { sqlType: 'TIMESTAMP WITH TIME ZONE' };
  if (baseUpper === 'JSONB' || baseUpper === 'JSON') return { sqlType: 'CLOB' };
  if (upper === 'INT') return { sqlType: 'INTEGER' };
  return { sqlType: trimmed };
}

function isManyMarker(marker?: string, cardinality?: string): boolean {
  if (marker && (marker.includes('many') || marker === 'crow-foot')) return true;
  if (cardinality && (cardinality.includes('*') || cardinality.toLowerCase().includes('n') || cardinality.toLowerCase().includes('m'))) {
    return true;
  }
  return false;
}

function isOneMarker(marker?: string, cardinality?: string): boolean {
  if (marker && (marker.includes('one') || marker === 'crow-foot-one')) return true;
  if (cardinality && (cardinality === '1' || cardinality === '1..1' || cardinality === '0..1')) {
    return true;
  }
  return false;
}

/**
 * Generates SQL DDL from ERD diagram nodes and edges.
 */
export function generateDdlFromErd(
  nodes: DiagramNode[],
  edges: DiagramEdge[],
  partialOptions: Partial<GenerateDdlOptions> = {}
): GenerateDdlResult {
  const options: GenerateDdlOptions = { ...DEFAULT_DDL_OPTIONS, ...partialOptions };
  const warnings: string[] = [];

  const entityNodes = nodes.filter(n => n.type === 'erd-entity');
  const relationNodes = nodes.filter(n => n.type === 'erd-relation');

  if (entityNodes.length === 0) {
    return {
      sql: `-- No ERD entity tables found on this page.\n-- Add ERD Entity Table nodes or import SQL to generate DDL.\n`,
      tables: [],
      foreignKeys: [],
      warnings: ['No ERD entity tables found on the current diagram.'],
      stats: {
        tableCount: 0,
        columnCount: 0,
        pkCount: 0,
        fkCount: 0,
        indexCount: 0,
        dialect: options.dialect,
      },
    };
  }

  // 1. Build initial table models
  const tableByNodeId = new Map<string, DdlTableModel>();
  const usedTableKeys = new Map<string, number>();

  for (const node of entityNodes) {
    const rawName = (node.data?.tableName || node.label || 'entity').trim();
    const { schema: parsedSchema, name: baseName } = splitQualifiedName(rawName);
    const schema = (node.data?.schema ? sanitizeIdentifier(String(node.data.schema), '') : '') || parsedSchema;

    const dedupKey = `${(schema || '').toLowerCase()}.${baseName.toLowerCase()}`;
    const count = usedTableKeys.get(dedupKey) || 0;
    usedTableKeys.set(dedupKey, count + 1);
    const finalName = count > 0 ? `${baseName}_${count + 1}` : baseName;
    if (count > 0) {
      warnings.push(`Duplicate table name "${baseName}" detected; renamed second table to "${finalName}".`);
    }

    const rawFields: any[] = Array.isArray(node.data?.fields) ? node.data.fields : [];
    const seenCols = new Set<string>();
    const columns: DdlColumnModel[] = [];

    rawFields.forEach((f, idx) => {
      const colName = sanitizeIdentifier(f?.name || `col_${idx + 1}`, `col_${idx + 1}`);
      if (seenCols.has(colName.toLowerCase())) {
        warnings.push(`Duplicate column "${colName}" in table "${finalName}" was skipped.`);
        return;
      }
      seenCols.add(colName.toLowerCase());

      const isPk = !!f?.isPk;
      const isFk = !!f?.isFk;
      const isUnique = !!(f?.isUnique || f?.unique);
      // PKs are always NOT NULL; otherwise respect explicit isNullable flag (defaulting nullable true unless explicitly false)
      const isNullable = isPk ? false : f?.isNullable !== undefined ? !!f.isNullable : true;
      const rawType = (f?.type || 'VARCHAR(255)').toString().trim() || 'VARCHAR(255)';
      const mapped = mapColumnTypeToDialect(rawType, options.dialect, isPk);

      columns.push({
        name: colName,
        rawType,
        mappedType: mapped.sqlType,
        isPk,
        isFk,
        isUnique,
        isNullable,
        defaultValue: f?.defaultValue ? String(f.defaultValue).trim() : undefined,
        comment: f?.comment ? String(f.comment).trim() : undefined,
      });
    });

    if (columns.length === 0) {
      warnings.push(`Table "${finalName}" has no columns defined.`);
    }

    const commentText =
      (typeof node.data?.comment === 'string' && node.data.comment.trim()) ||
      (typeof node.documentation?.description === 'string' && node.documentation.description.trim()) ||
      undefined;

    const tableModel: DdlTableModel = {
      nodeId: node.id,
      name: finalName,
      schema: schema || undefined,
      columns,
      primaryKeys: columns.filter(c => c.isPk).map(c => c.name),
      foreignKeys: [],
      uniqueColumns: columns.filter(c => c.isUnique && !c.isPk).map(c => c.name),
      comment: commentText,
    };

    tableByNodeId.set(node.id, tableModel);
  }

  // 2. Flatten direct entity-to-entity edges AND 2-hop edges passing through an erd-relation diamond
  interface NormalizedRelEdge {
    sourceNodeId: string;
    targetNodeId: string;
    label?: string;
    markerStart?: string;
    markerEnd?: string;
    cardinality?: { source?: string; target?: string };
    erdForeignKey?: ErdForeignKeyMetadata;
  }

  const normalizedEdges: NormalizedRelEdge[] = [];
  const relationNodeIds = new Set(relationNodes.map(n => n.id));

  for (const edge of edges) {
    if (tableByNodeId.has(edge.sourceNodeId) && tableByNodeId.has(edge.targetNodeId)) {
      normalizedEdges.push({
        sourceNodeId: edge.sourceNodeId,
        targetNodeId: edge.targetNodeId,
        label: edge.label,
        markerStart: edge.markerStart,
        markerEnd: edge.markerEnd,
        cardinality: edge.cardinality,
        erdForeignKey: edge.erdForeignKey,
      });
    }
  }

  // Check 2-hop through erd-relation diamond nodes
  for (const relNodeId of relationNodeIds) {
    const connected = edges.filter(
      e =>
        (e.sourceNodeId === relNodeId && tableByNodeId.has(e.targetNodeId)) ||
        (e.targetNodeId === relNodeId && tableByNodeId.has(e.sourceNodeId))
    );
    if (connected.length === 2) {
      const [e1, e2] = connected;
      const t1Id = e1.sourceNodeId === relNodeId ? e1.targetNodeId : e1.sourceNodeId;
      const t2Id = e2.sourceNodeId === relNodeId ? e2.targetNodeId : e2.sourceNodeId;
      const t1Marker = e1.sourceNodeId === relNodeId ? e1.markerEnd : e1.markerStart;
      const t2Marker = e2.sourceNodeId === relNodeId ? e2.markerEnd : e2.markerStart;
      const t1Card = e1.sourceNodeId === relNodeId ? e1.cardinality?.target : e1.cardinality?.source;
      const t2Card = e2.sourceNodeId === relNodeId ? e2.cardinality?.target : e2.cardinality?.source;
      const relNode = relationNodes.find(r => r.id === relNodeId);
      normalizedEdges.push({
        sourceNodeId: t1Id,
        targetNodeId: t2Id,
        label: relNode?.label,
        markerStart: t1Marker,
        markerEnd: t2Marker,
        cardinality: { source: t1Card, target: t2Card },
      });
    }
  }

  // 3. Extract Foreign Keys from relationships
  const allForeignKeys: DdlForeignKeyModel[] = [];
  const usedConstraintNames = new Set<string>();
  const uniqueFkSignatures = new Set<string>();

  const reserveConstraintName = (base: string): string => {
    let candidate = sanitizeIdentifier(base, 'fk_constraint');
    if (!usedConstraintNames.has(candidate.toLowerCase())) {
      usedConstraintNames.add(candidate.toLowerCase());
      return candidate;
    }
    let idx = 2;
    while (usedConstraintNames.has(`${candidate}_${idx}`.toLowerCase())) {
      idx++;
    }
    const final = `${candidate}_${idx}`;
    usedConstraintNames.add(final.toLowerCase());
    return final;
  };

  for (const edge of normalizedEdges) {
    const srcTable = tableByNodeId.get(edge.sourceNodeId);
    const tgtTable = tableByNodeId.get(edge.targetNodeId);
    if (!srcTable || !tgtTable) continue;

    // 3a. Lossless structured FK metadata path (from DDL import or Inspector FK editor)
    const metaFk = edge.erdForeignKey;
    if (metaFk && metaFk.childColumns.length > 0 && metaFk.parentColumns.length > 0) {
      const resolvedChild =
        (metaFk.childNodeId && tableByNodeId.get(metaFk.childNodeId)) || tgtTable;
      const resolvedParent =
        (metaFk.parentNodeId && tableByNodeId.get(metaFk.parentNodeId)) || srcTable;

      const resolvedChildCols = metaFk.childColumns
        .map(rawCol => {
          const sanitized = sanitizeIdentifier(rawCol, '');
          if (!sanitized) return '';
          const match = resolvedChild.columns.find(
            c => c.name.toLowerCase() === sanitized.toLowerCase()
          );
          if (match) {
            match.isFk = true;
            return match.name;
          }
          return sanitized;
        })
        .filter(Boolean);

      const resolvedParentCols = metaFk.parentColumns
        .map(rawCol => {
          const sanitized = sanitizeIdentifier(rawCol, '');
          if (!sanitized) return '';
          const match = resolvedParent.columns.find(
            c => c.name.toLowerCase() === sanitized.toLowerCase()
          );
          return match ? match.name : sanitized;
        })
        .filter(Boolean);

      if (resolvedChildCols.length > 0 && resolvedParentCols.length > 0) {
        const alignedParentCols =
          resolvedChildCols.length === resolvedParentCols.length
            ? resolvedParentCols
            : resolvedParentCols.slice(0, resolvedChildCols.length);

        const sig = `${resolvedChild.name.toLowerCase()}(${resolvedChildCols.join(',').toLowerCase()})->${resolvedParent.name.toLowerCase()}(${alignedParentCols.join(',').toLowerCase()})`;
        if (!uniqueFkSignatures.has(sig)) {
          uniqueFkSignatures.add(sig);
          const rawConstraintBase =
            metaFk.constraintName?.trim() ||
            (edge.label && /^[A-Za-z_][A-Za-z0-9_]*$/.test(edge.label.trim())
              ? edge.label.trim()
              : `fk_${resolvedChild.name}_${resolvedChildCols[0]}`);

          const fkModel: DdlForeignKeyModel = {
            constraintName: reserveConstraintName(rawConstraintBase),
            sourceTable: resolvedChild.name,
            sourceSchema: resolvedChild.schema,
            sourceColumns: resolvedChildCols,
            targetTable: resolvedParent.name,
            targetSchema: resolvedParent.schema,
            targetColumns: alignedParentCols,
            onDelete: metaFk.onDelete,
            onUpdate: metaFk.onUpdate,
            inferred: false,
          };

          resolvedChild.foreignKeys.push(fkModel);
          allForeignKeys.push(fkModel);
        }
        continue;
      }
    }

    // Check explicit "fk_col ➔ pk_col" or "fk_col -> pk_col" label produced by erdSqlParser or manual edits
    const arrowMatch = edge.label?.match(/^\s*([A-Za-z0-9_]+)\s*(?:➔|->|=>)\s*([A-Za-z0-9_]+)\s*$/);
    const leftCol = arrowMatch ? arrowMatch[1] : undefined;
    const rightCol = arrowMatch ? arrowMatch[2] : undefined;

    const srcIsMany = isManyMarker(edge.markerStart, edge.cardinality?.source);
    const tgtIsMany = isManyMarker(edge.markerEnd, edge.cardinality?.target);
    const srcIsOne = isOneMarker(edge.markerStart, edge.cardinality?.source);
    const tgtIsOne = isOneMarker(edge.markerEnd, edge.cardinality?.target);

    if (srcIsMany && tgtIsMany && srcTable.nodeId !== tgtTable.nodeId) {
      warnings.push(
        `Many-to-many relationship between "${srcTable.name}" and "${tgtTable.name}" requires an associative/junction table in relational DDL.`
      );
      continue;
    }

    // Determine child (FK holder) and parent (PK holder)
    let childTable: DdlTableModel = tgtTable;
    let parentTable: DdlTableModel = srcTable;
    let fkColHint: string | undefined = leftCol;
    let pkColHint: string | undefined = rightCol;

    if (srcIsMany && !tgtIsMany) {
      childTable = srcTable;
      parentTable = tgtTable;
    } else if (tgtIsMany && !srcIsMany) {
      childTable = tgtTable;
      parentTable = srcTable;
    } else if (tgtIsOne && !srcIsOne) {
      childTable = srcTable;
      parentTable = tgtTable;
    } else if (srcIsOne && !tgtIsOne) {
      childTable = tgtTable;
      parentTable = srcTable;
    } else if (leftCol && rightCol) {
      // Disambiguate using column ownership + PK/FK flags
      const leftOnSrc = srcTable.columns.find(c => c.name.toLowerCase() === leftCol.toLowerCase());
      const leftOnTgt = tgtTable.columns.find(c => c.name.toLowerCase() === leftCol.toLowerCase());
      if (leftOnSrc?.isFk && !leftOnTgt?.isFk) {
        childTable = srcTable;
        parentTable = tgtTable;
      } else {
        childTable = tgtTable;
        parentTable = srcTable;
      }
    } else {
      // Fallback: whichever table already has an FK column referencing the parent's name/PK
      const parentSingular = singularizeName(parentTable.name).toLowerCase();
      const srcSingular = singularizeName(srcTable.name).toLowerCase();
      const tgtHasMatchingFk = tgtTable.columns.some(
        c => c.isFk && (c.name.toLowerCase().includes(parentSingular) || c.name.toLowerCase().includes(srcTable.name.toLowerCase()))
      );
      const srcHasMatchingFk = srcTable.columns.some(
        c => c.isFk && (c.name.toLowerCase().includes(srcSingular) || c.name.toLowerCase().includes(tgtTable.name.toLowerCase()))
      );
      if (srcHasMatchingFk && !tgtHasMatchingFk) {
        childTable = srcTable;
        parentTable = tgtTable;
      }
    }

    // Resolve parent PK column(s)
    let parentPkCols: string[] = [];
    if (pkColHint) {
      const found = parentTable.columns.find(c => c.name.toLowerCase() === pkColHint.toLowerCase());
      if (found) parentPkCols = [found.name];
    }
    if (parentPkCols.length === 0) {
      if (parentTable.primaryKeys.length > 0) {
        parentPkCols = [...parentTable.primaryKeys];
      } else if (parentTable.columns.length > 0) {
        const idCol = parentTable.columns.find(c => c.name.toLowerCase() === 'id');
        parentPkCols = [idCol ? idCol.name : parentTable.columns[0].name];
      } else {
        parentPkCols = ['id'];
      }
    }

    // Resolve child FK column(s)
    let childFkCols: string[] = [];
    if (fkColHint) {
      const found = childTable.columns.find(c => c.name.toLowerCase() === fkColHint.toLowerCase());
      if (found) childFkCols = [found.name];
    }

    if (childFkCols.length === 0) {
      const parentSingular = singularizeName(parentTable.name).toLowerCase();
      const parentNameLower = parentTable.name.toLowerCase();
      const primaryPkName = parentPkCols[0]?.toLowerCase() || 'id';

      // Look for existing FK-flagged columns that best match the parent table
      const fkCandidates = childTable.columns.filter(c => c.isFk);
      const exactMatches = fkCandidates.filter(c => {
        const cn = c.name.toLowerCase();
        return (
          cn === `${parentSingular}_id` ||
          cn === `${parentNameLower}_id` ||
          cn === primaryPkName ||
          cn === `${parentSingular}_${primaryPkName}` ||
          cn.startsWith(`${parentSingular}_`)
        );
      });

      if (exactMatches.length > 0) {
        if (parentPkCols.length > 1 && exactMatches.length >= parentPkCols.length) {
          childFkCols = exactMatches.slice(0, parentPkCols.length).map(c => c.name);
        } else {
          childFkCols = [exactMatches[0].name];
        }
      } else {
        // Also look at non-FK-flagged columns that clearly follow naming conventions like customer_id
        const conventionMatch = childTable.columns.find(c => {
          const cn = c.name.toLowerCase();
          return (
            !c.isPk &&
            (cn === `${parentSingular}_id` ||
              cn === `${parentNameLower}_id` ||
              (primaryPkName !== 'id' && cn === primaryPkName))
          );
        });
        if (conventionMatch) {
          childFkCols = [conventionMatch.name];
          conventionMatch.isFk = true;
        }
      }
    }

    let inferred = false;
    if (childFkCols.length === 0) {
      if (options.inferMissingFkColumns) {
        const parentSingular = singularizeName(parentTable.name).toLowerCase();
        const inferredName = sanitizeIdentifier(`${parentSingular}_id`, 'ref_id');
        const parentColModel = parentTable.columns.find(
          c => c.name.toLowerCase() === (parentPkCols[0] || '').toLowerCase()
        );
        // Map SERIAL -> INTEGER for FK columns
        let inferredRawType = parentColModel?.rawType || 'INTEGER';
        if (/^SERIAL$/i.test(inferredRawType)) inferredRawType = 'INTEGER';
        else if (/^BIGSERIAL$/i.test(inferredRawType)) inferredRawType = 'BIGINT';
        else if (/^SMALLSERIAL$/i.test(inferredRawType)) inferredRawType = 'SMALLINT';

        const mapped = mapColumnTypeToDialect(inferredRawType, options.dialect, false);
        const existingSameName = childTable.columns.find(
          c => c.name.toLowerCase() === inferredName.toLowerCase()
        );
        if (!existingSameName) {
          childTable.columns.push({
            name: inferredName,
            rawType: inferredRawType,
            mappedType: mapped.sqlType,
            isPk: false,
            isFk: true,
            isUnique: false,
            isNullable: isOneMarker(edge.markerStart, edge.cardinality?.source) ? false : true,
            inferred: true,
          });
        } else {
          existingSameName.isFk = true;
        }
        childFkCols = [inferredName];
        inferred = true;
        warnings.push(
          `Inferred foreign key column "${childTable.name}.${inferredName}" referencing "${parentTable.name}.${parentPkCols[0]}" from relationship connector.`
        );
      } else {
        warnings.push(
          `Skipped FK between "${parentTable.name}" and "${childTable.name}": no matching FK column on "${childTable.name}".`
        );
        continue;
      }
    }

    // Ensure FK and PK column counts align cleanly
    const alignedTargetCols =
      childFkCols.length === parentPkCols.length
        ? parentPkCols
        : parentPkCols.slice(0, childFkCols.length);
    if (alignedTargetCols.length === 0) continue;

    const sig = `${childTable.name.toLowerCase()}(${childFkCols.join(',').toLowerCase()})->${parentTable.name.toLowerCase()}(${alignedTargetCols.join(',').toLowerCase()})`;
    if (uniqueFkSignatures.has(sig)) continue;
    uniqueFkSignatures.add(sig);

    // Use edge label as constraint name if it looks like a constraint identifier (not an arrow label)
    const rawConstraintBase =
      edge.label && !arrowMatch && /^[A-Za-z_][A-Za-z0-9_]*$/.test(edge.label.trim())
        ? edge.label.trim()
        : `fk_${childTable.name}_${childFkCols[0]}`;

    const fkModel: DdlForeignKeyModel = {
      constraintName: reserveConstraintName(rawConstraintBase),
      sourceTable: childTable.name,
      sourceSchema: childTable.schema,
      sourceColumns: childFkCols,
      targetTable: parentTable.name,
      targetSchema: parentTable.schema,
      targetColumns: alignedTargetCols,
      inferred,
    };

    childTable.foreignKeys.push(fkModel);
    allForeignKeys.push(fkModel);
  }

  // 4. Topological sort of tables (parents before children)
  const orderedTables: DdlTableModel[] = [];
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const tableByLowerName = new Map<string, DdlTableModel>();
  for (const t of tableByNodeId.values()) {
    tableByLowerName.set(t.name.toLowerCase(), t);
  }

  const visitTable = (tbl: DdlTableModel) => {
    const key = tbl.name.toLowerCase();
    if (visited.has(key) || visiting.has(key)) return;
    visiting.add(key);
    for (const fk of tbl.foreignKeys) {
      const parent = tableByLowerName.get(fk.targetTable.toLowerCase());
      if (parent && parent.name.toLowerCase() !== key) {
        visitTable(parent);
      }
    }
    visiting.delete(key);
    visited.add(key);
    orderedTables.push(tbl);
  };

  for (const tbl of tableByNodeId.values()) {
    visitTable(tbl);
  }

  // 5. Render SQL DDL
  const meta = SQL_DIALECT_META[options.dialect];
  const effectiveFkStyle: ForeignKeyStyle = meta.supportsAlterFk ? options.foreignKeyStyle : 'inline';
  const lines: string[] = [];

  lines.push('-- ============================================================================');
  lines.push(`-- Generated SQL DDL (${meta.label})`);
  if (options.pageTitle) {
    lines.push(`-- Diagram: ${options.pageTitle}`);
  }
  lines.push(`-- Tables: ${orderedTables.length} | Foreign Keys: ${allForeignKeys.length}`);
  lines.push('-- ============================================================================');
  lines.push('');

  // Optional schema creation for PostgreSQL when schemas are explicitly used
  if (options.dialect === 'postgresql') {
    const customSchemas = Array.from(
      new Set(
        orderedTables
          .map(t => t.schema || options.defaultSchema.trim())
          .filter((s): s is string => !!s && s.toLowerCase() !== 'public')
      )
    );
    if (customSchemas.length > 0) {
      for (const s of customSchemas) {
        lines.push(`CREATE SCHEMA IF NOT EXISTS ${quoteIdent(s, options.dialect, options.quoteIdentifiers)};`);
      }
      lines.push('');
    }
  }

  // Optional DROP TABLE statements (reverse dependency order)
  if (options.includeDropStatements) {
    lines.push('-- ----------------------------------------------------------------------------');
    lines.push('-- Drop Existing Tables (reverse dependency order)');
    lines.push('-- ----------------------------------------------------------------------------');
    for (const tbl of [...orderedTables].reverse()) {
      const tRef = formatTableRef(tbl, options);
      if (options.dialect === 'postgresql') {
        lines.push(`DROP TABLE IF EXISTS ${tRef} CASCADE;`);
      } else if (options.dialect === 'sqlserver') {
        lines.push(`DROP TABLE IF EXISTS ${tRef};`);
      } else {
        lines.push(`DROP TABLE IF EXISTS ${tRef};`);
      }
    }
    lines.push('');
  }

  // CREATE TABLE statements
  lines.push('-- ----------------------------------------------------------------------------');
  lines.push('-- Table Definitions');
  lines.push('-- ----------------------------------------------------------------------------');
  lines.push('');

  let totalColumns = 0;
  let totalPks = 0;
  let totalIndexes = 0;

  for (const tbl of orderedTables) {
    const tRef = formatTableRef(tbl, options);
    totalColumns += tbl.columns.length;
    totalPks += tbl.primaryKeys.length;

    if (options.includeComments && tbl.comment && options.dialect !== 'postgresql') {
      lines.push(`-- ${tbl.name}: ${tbl.comment.replace(/\r?\n/g, ' ')}`);
    }

    if (options.includeIfNotExists && options.dialect !== 'sqlserver') {
      lines.push(`CREATE TABLE IF NOT EXISTS ${tRef} (`);
    } else if (options.includeIfNotExists && options.dialect === 'sqlserver') {
      lines.push(`IF OBJECT_ID(N'${escapeSqlString(tRef)}', N'U') IS NULL`);
      lines.push(`CREATE TABLE ${tRef} (`);
    } else {
      lines.push(`CREATE TABLE ${tRef} (`);
    }

    const bodyLines: string[] = [];
    const singlePk = tbl.primaryKeys.length === 1;

    for (const col of tbl.columns) {
      const mapped = mapColumnTypeToDialect(col.rawType, options.dialect, col.isPk);
      const qCol = quoteIdent(col.name, options.dialect, options.quoteIdentifiers);
      const parts: string[] = [qCol, mapped.sqlType];

      if (mapped.extraKeyword) {
        parts.push(mapped.extraKeyword);
      }

      if (options.dialect === 'sqlite' && col.isPk && singlePk && mapped.sqlType === 'INTEGER') {
        parts.push('PRIMARY KEY');
        if (/SERIAL|AUTO/i.test(col.rawType)) {
          parts.push('AUTOINCREMENT');
        }
      } else {
        if (!col.isNullable || col.isPk) {
          parts.push('NOT NULL');
        }
        if (col.defaultValue) {
          parts.push(`DEFAULT ${col.defaultValue}`);
        }
        if (col.isUnique && !col.isPk) {
          parts.push('UNIQUE');
        }
      }

      if (options.dialect === 'mysql' && options.includeComments && col.comment) {
        parts.push(`COMMENT '${escapeSqlString(col.comment)}'`);
      }

      let line = `    ${parts.join(' ')}`;
      if (col.inferred) {
        line += '';
      }
      bodyLines.push(line);
    }

    // Primary key constraint (unless already emitted inline for SQLite INTEGER PK)
    const sqliteSingleIntPk =
      options.dialect === 'sqlite' &&
      singlePk &&
      tbl.columns.some(c => c.isPk && mapColumnTypeToDialect(c.rawType, 'sqlite', true).sqlType === 'INTEGER');

    if (tbl.primaryKeys.length > 0 && !sqliteSingleIntPk) {
      const pkColsQuoted = tbl.primaryKeys
        .map(c => quoteIdent(c, options.dialect, options.quoteIdentifiers))
        .join(', ');
      const pkName = quoteIdent(`pk_${tbl.name}`, options.dialect, options.quoteIdentifiers);
      if (options.dialect === 'sqlite') {
        bodyLines.push(`    PRIMARY KEY (${pkColsQuoted})`);
      } else {
        bodyLines.push(`    CONSTRAINT ${pkName} PRIMARY KEY (${pkColsQuoted})`);
      }
    }

    const formatRefActions = (fk: DdlForeignKeyModel): string => {
      const clauses: string[] = [];
      const adaptAction = (act: string): string => {
        const norm = act.trim().replace(/\s+/g, ' ').toUpperCase();
        if (options.dialect === 'sqlserver' && norm === 'RESTRICT') {
          return 'NO ACTION';
        }
        return norm;
      };
      if (fk.onDelete) clauses.push(`ON DELETE ${adaptAction(fk.onDelete)}`);
      if (fk.onUpdate) clauses.push(`ON UPDATE ${adaptAction(fk.onUpdate)}`);
      return clauses.length > 0 ? ` ${clauses.join(' ')}` : '';
    };

    // Inline Foreign Keys (when inline mode or SQLite)
    if (effectiveFkStyle === 'inline' && tbl.foreignKeys.length > 0) {
      for (const fk of tbl.foreignKeys) {
        const srcCols = fk.sourceColumns
          .map(c => quoteIdent(c, options.dialect, options.quoteIdentifiers))
          .join(', ');
        const tgtCols = fk.targetColumns
          .map(c => quoteIdent(c, options.dialect, options.quoteIdentifiers))
          .join(', ');
        const parentRef = formatTableRef(
          { name: fk.targetTable, schema: fk.targetSchema },
          options
        );
        const cName = quoteIdent(fk.constraintName, options.dialect, options.quoteIdentifiers);
        const actionClause = formatRefActions(fk);
        bodyLines.push(
          `    CONSTRAINT ${cName} FOREIGN KEY (${srcCols}) REFERENCES ${parentRef} (${tgtCols})${actionClause}`
        );
      }
    }

    if (bodyLines.length === 0) {
      bodyLines.push(`    ${quoteIdent('id', options.dialect, options.quoteIdentifiers)} INTEGER`);
    }

    lines.push(bodyLines.join(',\n'));

    if (options.dialect === 'mysql') {
      const tableCommentClause =
        options.includeComments && tbl.comment
          ? ` COMMENT='${escapeSqlString(tbl.comment)}'`
          : '';
      lines.push(`) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4${tableCommentClause};`);
    } else {
      lines.push(');');
    }
    lines.push('');
  }

  // ALTER TABLE Foreign Key Constraints (when alter mode)
  if (effectiveFkStyle === 'alter' && allForeignKeys.length > 0) {
    lines.push('-- ----------------------------------------------------------------------------');
    lines.push('-- Foreign Key Constraints');
    lines.push('-- ----------------------------------------------------------------------------');
    lines.push('');
    for (const fk of allForeignKeys) {
      const childRef = formatTableRef({ name: fk.sourceTable, schema: fk.sourceSchema }, options);
      const parentRef = formatTableRef({ name: fk.targetTable, schema: fk.targetSchema }, options);
      const srcCols = fk.sourceColumns
        .map(c => quoteIdent(c, options.dialect, options.quoteIdentifiers))
        .join(', ');
      const tgtCols = fk.targetColumns
        .map(c => quoteIdent(c, options.dialect, options.quoteIdentifiers))
        .join(', ');
      const cName = quoteIdent(fk.constraintName, options.dialect, options.quoteIdentifiers);
      const clauses: string[] = [];
      const adaptAction = (act: string): string => {
        const norm = act.trim().replace(/\s+/g, ' ').toUpperCase();
        if (options.dialect === 'sqlserver' && norm === 'RESTRICT') {
          return 'NO ACTION';
        }
        return norm;
      };
      if (fk.onDelete) clauses.push(`ON DELETE ${adaptAction(fk.onDelete)}`);
      if (fk.onUpdate) clauses.push(`ON UPDATE ${adaptAction(fk.onUpdate)}`);
      const actionSuffix = clauses.length > 0 ? `\n    ${clauses.join('\n    ')}` : '';

      lines.push(`ALTER TABLE ${childRef}`);
      lines.push(`    ADD CONSTRAINT ${cName} FOREIGN KEY (${srcCols})`);
      lines.push(`    REFERENCES ${parentRef} (${tgtCols})${actionSuffix};`);
      lines.push('');
    }
  }

  // Secondary Indexes for Foreign Keys
  if (options.includeIndexes) {
    const indexLines: string[] = [];
    const seenIndexNames = new Set<string>();

    for (const tbl of orderedTables) {
      const tRef = formatTableRef(tbl, options);
      for (const fk of tbl.foreignKeys) {
        // Skip index if FK columns exactly equal the table's PK (already indexed)
        const fkLower = fk.sourceColumns.map(c => c.toLowerCase()).join(',');
        const pkLower = tbl.primaryKeys.map(c => c.toLowerCase()).join(',');
        if (fkLower === pkLower) continue;

        let idxName = sanitizeIdentifier(`idx_${tbl.name}_${fk.sourceColumns.join('_')}`, 'idx_fk');
        if (seenIndexNames.has(idxName.toLowerCase())) {
          let i = 2;
          while (seenIndexNames.has(`${idxName}_${i}`.toLowerCase())) i++;
          idxName = `${idxName}_${i}`;
        }
        seenIndexNames.add(idxName.toLowerCase());

        const qIdx = quoteIdent(idxName, options.dialect, options.quoteIdentifiers);
        const qCols = fk.sourceColumns
          .map(c => quoteIdent(c, options.dialect, options.quoteIdentifiers))
          .join(', ');

        if (options.dialect === 'postgresql' || options.dialect === 'sqlite') {
          indexLines.push(`CREATE INDEX IF NOT EXISTS ${qIdx} ON ${tRef} (${qCols});`);
        } else {
          indexLines.push(`CREATE INDEX ${qIdx} ON ${tRef} (${qCols});`);
        }
        totalIndexes++;
      }
    }

    if (indexLines.length > 0) {
      lines.push('-- ----------------------------------------------------------------------------');
      lines.push('-- Foreign Key Indexes');
      lines.push('-- ----------------------------------------------------------------------------');
      lines.push('');
      lines.push(...indexLines);
      lines.push('');
    }
  }

  // PostgreSQL COMMENT ON statements
  if (options.includeComments && options.dialect === 'postgresql') {
    const commentLines: string[] = [];
    for (const tbl of orderedTables) {
      const tRef = formatTableRef(tbl, options);
      if (tbl.comment) {
        commentLines.push(`COMMENT ON TABLE ${tRef} IS '${escapeSqlString(tbl.comment)}';`);
      }
      for (const col of tbl.columns) {
        if (col.comment) {
          const qCol = quoteIdent(col.name, options.dialect, options.quoteIdentifiers);
          commentLines.push(`COMMENT ON COLUMN ${tRef}.${qCol} IS '${escapeSqlString(col.comment)}';`);
        }
      }
    }
    if (commentLines.length > 0) {
      lines.push('-- ----------------------------------------------------------------------------');
      lines.push('-- Table & Column Comments');
      lines.push('-- ----------------------------------------------------------------------------');
      lines.push('');
      lines.push(...commentLines);
      lines.push('');
    }
  }

  return {
    sql: lines.join('\n'),
    tables: orderedTables,
    foreignKeys: allForeignKeys,
    warnings,
    stats: {
      tableCount: orderedTables.length,
      columnCount: totalColumns,
      pkCount: totalPks,
      fkCount: allForeignKeys.length,
      indexCount: totalIndexes,
      dialect: options.dialect,
    },
  };
}
