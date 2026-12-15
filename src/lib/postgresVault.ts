import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';

export interface CollectedProjectFile {
  filePath: string;
  sizeBytes: number;
  sha256: string;
  isBinary: boolean;
  contentText: string | null;
  contentBase64: string | null;
}

export interface PostgresSnapshotSummary {
  id: number;
  snapshot_code: string;
  label: string;
  total_files: number;
  total_bytes: number;
  created_by_actor: number;
  created_at: string;
}

export interface PostgresSnapshotFileMeta {
  id: number;
  file_path: string;
  size_bytes: number;
  sha256: string;
  is_binary: boolean;
  updated_at: string;
}

export interface PostgresDbBackupSummary {
  id: number;
  backup_code: string;
  source_db: string;
  sha256: string;
  size_bytes: number;
  created_at: string;
}

const IGNORED_DIRS = new Set([
  'node_modules',
  'dist',
  '.git',
  'data',
  '.playwright-cli',
  '__pycache__',
  '.venv',
  'venv',
]);

const IGNORED_FILES = new Set(['.env', '.env.local', '.env.production', '.DS_Store']);

const TEXT_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
  '.json',
  '.css',
  '.html',
  '.md',
  '.txt',
  '.yml',
  '.yaml',
  '.sql',
  '.sh',
  '.toml',
  '.example',
  '.gitignore',
]);

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!lower) return true;
  if (
    lower === 'localhost' ||
    lower === '0.0.0.0' ||
    lower === '::1' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  const parts = lower.split('.').map((p) => Number(p));
  if (parts.length === 4 && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
    const [a, b] = parts;
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  return false;
}

export function resolveSafePostgresDsn(explicitDsn?: string): {
  dsn: string;
  hostLabel: string;
  databaseName: string;
} {
  const raw = (explicitDsn || process.env.DATABASE_URL || '').trim();
  if (!raw) {
    throw new Error(
      'PostgreSQL connection string is not configured. Set DATABASE_URL in server secrets or provide a PostgreSQL URL.',
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('Invalid PostgreSQL connection URL format.');
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Error('Only postgres:// or postgresql:// connection URLs are supported.');
  }
  if (isPrivateOrLoopbackHost(parsed.hostname)) {
    throw new Error('Loopback and private network PostgreSQL hosts are blocked for security.');
  }
  const databaseName = parsed.pathname.replace(/^\//, '') || 'postgres';
  return {
    dsn: raw,
    hostLabel: parsed.hostname,
    databaseName,
  };
}

function createPgPool(dsn: string): Pool {
  const usesSsl =
    /sslmode=(require|verify-full|verify-ca|prefer)/i.test(dsn) ||
    !dsn.includes('sslmode=disable');
  return new Pool({
    connectionString: dsn,
    ssl: usesSsl ? { rejectUnauthorized: false } : undefined,
    connectionTimeoutMillis: 12000,
    idleTimeoutMillis: 5000,
    max: 3,
  });
}

export async function ensureVaultSchema(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS project_snapshots (
      id SERIAL PRIMARY KEY,
      snapshot_code TEXT UNIQUE NOT NULL,
      label TEXT NOT NULL,
      total_files INTEGER NOT NULL,
      total_bytes BIGINT NOT NULL,
      created_by_actor BIGINT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS project_files (
      id SERIAL PRIMARY KEY,
      snapshot_id INTEGER NOT NULL REFERENCES project_snapshots(id) ON DELETE CASCADE,
      file_path TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      is_binary BOOLEAN NOT NULL DEFAULT FALSE,
      content_text TEXT,
      content_base64 TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(snapshot_id, file_path)
    );

    CREATE INDEX IF NOT EXISTS idx_project_files_snapshot_path
      ON project_files(snapshot_id, file_path);

    CREATE TABLE IF NOT EXISTS premium_vault_backups (
      id SERIAL PRIMARY KEY,
      backup_code TEXT UNIQUE NOT NULL,
      source_db TEXT NOT NULL,
      sha256 TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      db_base64 TEXT NOT NULL,
      summary_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

function isTextFile(filePath: string, buf: Buffer): boolean {
  const base = path.basename(filePath).toLowerCase();
  const ext = path.extname(filePath).toLowerCase();
  if (TEXT_EXTENSIONS.has(ext) || base === '.gitignore' || base === '.env.example') {
    return true;
  }
  const sample = buf.subarray(0, Math.min(buf.length, 4096));
  return !sample.includes(0);
}

export function collectWorkspaceFiles(rootDir: string): CollectedProjectFile[] {
  const resolvedRoot = path.resolve(rootDir);
  const collected: CollectedProjectFile[] = [];

  const walk = (currentDir: string) => {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.resolve(currentDir, entry.name);
      if (!fullPath.startsWith(resolvedRoot + path.sep)) continue;

      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        walk(fullPath);
        continue;
      }

      if (!entry.isFile()) continue;
      if (IGNORED_FILES.has(entry.name)) continue;
      if (entry.name.endsWith('.db') || entry.name.endsWith('.db-wal') || entry.name.endsWith('.db-shm')) {
        continue;
      }

      const stat = fs.statSync(fullPath);
      if (stat.size > 5 * 1024 * 1024) continue;

      const buf = fs.readFileSync(fullPath);
      const relPath = path.relative(resolvedRoot, fullPath).split(path.sep).join('/');
      const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
      const textFile = isTextFile(relPath, buf);

      collected.push({
        filePath: relPath,
        sizeBytes: buf.length,
        sha256,
        isBinary: !textFile,
        contentText: textFile ? buf.toString('utf-8') : null,
        contentBase64: textFile ? null : buf.toString('base64'),
      });
    }
  };

  walk(resolvedRoot);
  return collected;
}

export async function saveProjectSnapshotToPostgres(
  rootDir: string,
  options: {
    connectionString?: string;
    label?: string;
    actorId: number;
    dbBackup?: { filename: string; bytes: Buffer; summary: Record<string, unknown> } | null;
  },
): Promise<{
  snapshot: PostgresSnapshotSummary;
  dbBackup: PostgresDbBackupSummary | null;
  hostLabel: string;
  databaseName: string;
}> {
  const { dsn, hostLabel, databaseName } = resolveSafePostgresDsn(options.connectionString);
  const files = collectWorkspaceFiles(rootDir);
  if (files.length === 0) {
    throw new Error('No workspace files found to save.');
  }

  const totalBytes = files.reduce((sum, f) => sum + f.sizeBytes, 0);
  const snapshotCode = `SNAP-${Date.now().toString(36).toUpperCase()}-${crypto
    .randomBytes(2)
    .toString('hex')
    .toUpperCase()}`;
  const label = (options.label || 'Full Project Backup').trim().slice(0, 120);

  const pool = createPgPool(dsn);
  const client = await pool.connect();
  try {
    await ensureVaultSchema(pool);
    await client.query('BEGIN');

    const snapRes = await client.query<PostgresSnapshotSummary>(
      `INSERT INTO project_snapshots (snapshot_code, label, total_files, total_bytes, created_by_actor)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, snapshot_code, label, total_files, total_bytes::int AS total_bytes, created_by_actor::bigint AS created_by_actor, created_at::text`,
      [snapshotCode, label, files.length, totalBytes, options.actorId],
    );
    const snapshot = snapRes.rows[0];

    for (const file of files) {
      await client.query(
        `INSERT INTO project_files (snapshot_id, file_path, size_bytes, sha256, is_binary, content_text, content_base64)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          snapshot.id,
          file.filePath,
          file.sizeBytes,
          file.sha256,
          file.isBinary,
          file.contentText,
          file.contentBase64,
        ],
      );
    }

    let dbBackup: PostgresDbBackupSummary | null = null;
    if (options.dbBackup) {
      const dbSha = crypto.createHash('sha256').update(options.dbBackup.bytes).digest('hex');
      const backupCode = `DB-${Date.now().toString(36).toUpperCase()}-${crypto
        .randomBytes(2)
        .toString('hex')
        .toUpperCase()}`;
      const dbRes = await client.query<PostgresDbBackupSummary>(
        `INSERT INTO premium_vault_backups (backup_code, source_db, sha256, size_bytes, db_base64, summary_json)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)
         RETURNING id, backup_code, source_db, sha256, size_bytes, created_at::text`,
        [
          backupCode,
          options.dbBackup.filename,
          dbSha,
          options.dbBackup.bytes.length,
          options.dbBackup.bytes.toString('base64'),
          JSON.stringify(options.dbBackup.summary || {}),
        ],
      );
      dbBackup = dbRes.rows[0];
    }

    await client.query('COMMIT');
    return {
      snapshot: {
        ...snapshot,
        total_bytes: Number(snapshot.total_bytes),
        created_by_actor: Number(snapshot.created_by_actor),
      },
      dbBackup,
      hostLabel,
      databaseName,
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

export async function listPostgresSnapshots(explicitDsn?: string): Promise<{
  hostLabel: string;
  databaseName: string;
  snapshots: PostgresSnapshotSummary[];
  dbBackups: PostgresDbBackupSummary[];
}> {
  const { dsn, hostLabel, databaseName } = resolveSafePostgresDsn(explicitDsn);
  const pool = createPgPool(dsn);
  try {
    await ensureVaultSchema(pool);
    const snapRes = await pool.query<PostgresSnapshotSummary>(
      `SELECT id, snapshot_code, label, total_files, total_bytes::int AS total_bytes, created_by_actor::bigint AS created_by_actor, created_at::text
       FROM project_snapshots
       ORDER BY id DESC
       LIMIT 20`,
    );
    const dbRes = await pool.query<PostgresDbBackupSummary>(
      `SELECT id, backup_code, source_db, sha256, size_bytes, created_at::text
       FROM premium_vault_backups
       ORDER BY id DESC
       LIMIT 10`,
    );
    return {
      hostLabel,
      databaseName,
      snapshots: snapRes.rows.map((r) => ({
        ...r,
        total_bytes: Number(r.total_bytes),
        created_by_actor: Number(r.created_by_actor),
      })),
      dbBackups: dbRes.rows,
    };
  } finally {
    await pool.end();
  }
}

export async function listSnapshotFilesFromPostgres(
  snapshotId: number,
  explicitDsn?: string,
): Promise<PostgresSnapshotFileMeta[]> {
  const { dsn } = resolveSafePostgresDsn(explicitDsn);
  const pool = createPgPool(dsn);
  try {
    await ensureVaultSchema(pool);
    const res = await pool.query<PostgresSnapshotFileMeta>(
      `SELECT id, file_path, size_bytes, sha256, is_binary, updated_at::text
       FROM project_files
       WHERE snapshot_id = $1
       ORDER BY file_path ASC`,
      [snapshotId],
    );
    return res.rows;
  } finally {
    await pool.end();
  }
}

export async function exportSnapshotFromPostgres(
  snapshotId: number,
  explicitDsn?: string,
  filePath?: string,
): Promise<{
  snapshot: PostgresSnapshotSummary;
  files: Array<{
    file_path: string;
    size_bytes: number;
    sha256: string;
    is_binary: boolean;
    content_text: string | null;
    content_base64: string | null;
  }>;
}> {
  const { dsn } = resolveSafePostgresDsn(explicitDsn);
  const pool = createPgPool(dsn);
  try {
    await ensureVaultSchema(pool);
    const snapRes = await pool.query<PostgresSnapshotSummary>(
      `SELECT id, snapshot_code, label, total_files, total_bytes::int AS total_bytes, created_by_actor::bigint AS created_by_actor, created_at::text
       FROM project_snapshots
       WHERE id = $1`,
      [snapshotId],
    );
    const snapshot = snapRes.rows[0];
    if (!snapshot) {
      throw new Error(`Snapshot #${snapshotId} not found in PostgreSQL.`);
    }

    const fileRes = filePath
      ? await pool.query(
          `SELECT file_path, size_bytes, sha256, is_binary, content_text, content_base64
           FROM project_files
           WHERE snapshot_id = $1 AND file_path = $2`,
          [snapshotId, filePath],
        )
      : await pool.query(
          `SELECT file_path, size_bytes, sha256, is_binary, content_text, content_base64
           FROM project_files
           WHERE snapshot_id = $1
           ORDER BY file_path ASC`,
          [snapshotId],
        );

    return {
      snapshot: {
        ...snapshot,
        total_bytes: Number(snapshot.total_bytes),
        created_by_actor: Number(snapshot.created_by_actor),
      },
      files: fileRes.rows,
    };
  } finally {
    await pool.end();
  }
}
