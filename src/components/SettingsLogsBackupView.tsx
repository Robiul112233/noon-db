import { useCallback, useEffect, useState } from 'react';
import {
  BellRing,
  CloudUpload,
  Database,
  Download,
  FileCode2,
  FileSpreadsheet,
  FolderArchive,
  RefreshCw,
  Save,
} from 'lucide-react';
import {
  premiumApi,
  type PostgresSnapshotFileMeta,
  type PostgresVaultStatusResponse,
} from '../services/api';
import type { AuditLogEntry } from '../types/premium';

interface SettingsLogsBackupViewProps {
  actorId: number;
  settings: Record<string, string>;
  notifications: Array<{
    id: number;
    user_id: number;
    sub_code: string;
    reminder_type: string;
    sent_at: string;
  }>;
  auditLogs: AuditLogEntry[];
  onRefresh: () => Promise<void>;
  onNotify: (kind: 'success' | 'error', text: string) => void;
}

export function SettingsLogsBackupView({
  actorId,
  settings,
  notifications,
  auditLogs,
  onRefresh,
  onNotify,
}: SettingsLogsBackupViewProps) {
  const [form, setForm] = useState<Record<string, string>>(settings);
  const [saving, setSaving] = useState(false);

  // PostgreSQL Vault state (never stores credentials in localStorage)
  const [pgVault, setPgVault] = useState<PostgresVaultStatusResponse | null>(null);
  const [pgDsnInput, setPgDsnInput] = useState('');
  const [pgLabel, setPgLabel] = useState('Full Project + SQLite Backup');
  const [pgSyncing, setPgSyncing] = useState(false);
  const [pgLoading, setPgLoading] = useState(false);
  const [activeSnapshotId, setActiveSnapshotId] = useState<number | null>(null);
  const [snapshotFiles, setSnapshotFiles] = useState<PostgresSnapshotFileMeta[]>([]);

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  const loadPgStatus = useCallback(async () => {
    setPgLoading(true);
    try {
      const status = pgDsnInput.trim()
        ? await premiumApi.listPgVaultSnapshots(actorId, pgDsnInput.trim())
        : await premiumApi.getPgVaultStatus(actorId);
      setPgVault(status);
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'Unable to reach PostgreSQL vault.',
      );
    } finally {
      setPgLoading(false);
    }
  }, [actorId, pgDsnInput, onNotify]);

  useEffect(() => {
    void premiumApi
      .getPgVaultStatus(actorId)
      .then((s) => setPgVault(s))
      .catch(() => undefined);
  }, [actorId]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await premiumApi.updateSettings(actorId, form);
      onNotify('success', 'Subscription and billing settings saved to SQLite.');
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to update settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleRunExpiryCheck = async () => {
    try {
      const res = await premiumApi.runExpiryNotificationPass(actorId);
      onNotify(
        'success',
        res.sent.length > 0
          ? `Dispatched ${res.sent.length} expiry/quota alert(s).`
          : 'Expiry check complete — no new reminders due right now.',
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to run expiry pass.');
    }
  };

  const handleDownloadCsv = async () => {
    try {
      await premiumApi.downloadOwnerFile(
        actorId,
        '/api/premium/owner/export/csv',
        'premium_payments_report.csv',
      );
      onNotify('success', 'Downloaded payments CSV report.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'CSV export failed.');
    }
  };

  const handleDownloadBackup = async () => {
    try {
      await premiumApi.downloadOwnerFile(
        actorId,
        '/api/premium/owner/backup',
        'premium_backup.db',
      );
      onNotify('success', 'SQLite VACUUM INTO backup downloaded.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Backup download failed.');
    }
  };

  const handleSyncToPostgres = async (e: React.FormEvent) => {
    e.preventDefault();
    setPgSyncing(true);
    try {
      const res = await premiumApi.syncPgVault(actorId, {
        connectionString: pgDsnInput.trim() || undefined,
        label: pgLabel.trim() || 'Full Project + SQLite Backup',
        includeDbBackup: true,
      });
      onNotify(
        'success',
        `Saved ${res.snapshot.total_files} project files (${(res.snapshot.total_bytes / 1024).toFixed(1)} KB) to ${res.databaseName} (${res.snapshot.snapshot_code}).`,
      );
      await loadPgStatus();
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'PostgreSQL vault sync failed.',
      );
    } finally {
      setPgSyncing(false);
    }
  };

  const handleInspectSnapshot = async (snapshotId: number) => {
    if (activeSnapshotId === snapshotId) {
      setActiveSnapshotId(null);
      setSnapshotFiles([]);
      return;
    }
    try {
      const res = await premiumApi.listPgVaultSnapshotFiles(
        actorId,
        snapshotId,
        pgDsnInput.trim() || undefined,
      );
      setActiveSnapshotId(snapshotId);
      setSnapshotFiles(res.files);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to list snapshot files.');
    }
  };

  const handleDownloadPgFile = async (snapshotId: number, filePath?: string) => {
    try {
      const res = await premiumApi.downloadPgVaultSnapshot(actorId, snapshotId, {
        connectionString: pgDsnInput.trim() || undefined,
        filePath,
      });
      if (filePath && res.files.length === 1) {
        const f = res.files[0];
        let blob: Blob;
        if (f.is_binary && f.content_base64) {
          const binary = atob(f.content_base64);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i += 1) {
            bytes[i] = binary.charCodeAt(i);
          }
          blob = new Blob([bytes], { type: 'application/octet-stream' });
        } else {
          blob = new Blob([f.content_text || ''], { type: 'text/plain;charset=utf-8' });
        }
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filePath.split('/').pop() || 'file.txt';
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
        onNotify('success', `Restored ${filePath} from PostgreSQL.`);
      } else {
        const blob = new Blob([JSON.stringify(res, null, 2)], {
          type: 'application/json;charset=utf-8',
        });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `${res.snapshot.snapshot_code}_full_project.json`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
        onNotify(
          'success',
          `Exported ${res.files.length} files from ${res.snapshot.snapshot_code}.`,
        );
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Download from PostgreSQL failed.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold tracking-tight text-slate-900">
            Settings, Alerts, Exports & Backup
          </h2>
          <p className="mt-0.5 text-sm text-slate-500">
            Configure billing hooks, free trials, referral thresholds, and download SQLite/CSV exports.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleRunExpiryCheck}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <BellRing className="h-4 w-4 text-amber-600" />
            Run Expiry Check
          </button>
          <button
            type="button"
            onClick={handleDownloadCsv}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={handleDownloadBackup}
            className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800"
          >
            <Download className="h-4 w-4" />
            Backup SQLite (.db)
          </button>
        </div>
      </div>

      {/* Settings Form */}
      <form
        onSubmit={handleSaveSettings}
        className="space-y-5 rounded-lg border border-slate-200 bg-white p-5"
      >
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-indigo-600" />
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Runtime Policy Settings
            </h3>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-md bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label className="block text-xs font-medium text-slate-700">
              Daily Quota Billing Point
            </label>
            <select
              value={form.billing_point || 'on_otp_verified'}
              onChange={(e) => setForm({ ...form, billing_point: e.target.value })}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
            >
              <option value="on_otp_verified">on_otp_verified (Strict OTP Success)</option>
              <option value="on_phone_submit">on_phone_submit (Attempt Billing)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              Quota Reset Timezone
            </label>
            <input
              type="text"
              value={form.timezone || 'UTC'}
              onChange={(e) => setForm({ ...form, timezone: e.target.value })}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono-tabular text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              Upgrade Proration
            </label>
            <select
              value={form.proration_enabled || '1'}
              onChange={(e) => setForm({ ...form, proration_enabled: e.target.value })}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
            >
              <option value="1">Enabled (Credit remaining days)</option>
              <option value="0">Disabled (Full plan charge)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              Free Trial Policy
            </label>
            <select
              value={form.trial_enabled || '1'}
              onChange={(e) => setForm({ ...form, trial_enabled: e.target.value })}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
            >
              <option value="1">Enabled (One-time per user)</option>
              <option value="0">Disabled</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              Trial Tier / Days / Daily Limit
            </label>
            <div className="mt-1 grid grid-cols-3 gap-2">
              <input
                type="text"
                value={form.trial_plan_code || 'SILVER'}
                onChange={(e) => setForm({ ...form, trial_plan_code: e.target.value.toUpperCase() })}
                className="rounded-md border border-slate-300 px-2.5 py-2 font-mono-tabular text-xs text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
              <input
                type="number"
                value={form.trial_duration_days || '2'}
                onChange={(e) => setForm({ ...form, trial_duration_days: e.target.value })}
                className="rounded-md border border-slate-300 px-2.5 py-2 font-mono-tabular text-xs text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
              <input
                type="number"
                value={form.trial_daily_limit || '20'}
                onChange={(e) => setForm({ ...form, trial_daily_limit: e.target.value })}
                className="rounded-md border border-slate-300 px-2.5 py-2 font-mono-tabular text-xs text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              Referral Required / Reward Days
            </label>
            <div className="mt-1 grid grid-cols-2 gap-2">
              <input
                type="number"
                value={form.referral_required_count || '3'}
                onChange={(e) => setForm({ ...form, referral_required_count: e.target.value })}
                className="rounded-md border border-slate-300 px-3 py-2 font-mono-tabular text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
              <input
                type="number"
                value={form.referral_reward_days || '3'}
                onChange={(e) => setForm({ ...form, referral_reward_days: e.target.value })}
                className="rounded-md border border-slate-300 px-3 py-2 font-mono-tabular text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>
          </div>
        </div>

        <div className="rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
          Automatic API Gateways, Manual Payment Methods, Currency Limits, Confirmation Messages, and Refund Policies are configured under <span className="font-semibold text-slate-900">Payment Management</span>.
        </div>
      </form>

      {/* PostgreSQL Project File Vault & Cloud Backup */}
      <div className="space-y-4 rounded-lg border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <CloudUpload className="h-4 w-4 text-indigo-600" />
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900">
                PostgreSQL Project File Vault &amp; Cloud Backup (Neon / psycopg2)
              </h3>
              <p className="text-xs text-slate-500">
                Saves every workspace source file and live SQLite snapshot into PostgreSQL so your project files are never lost.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {pgVault?.configured && pgVault.hostLabel && (
              <span className="rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-mono-tabular text-[11px] font-medium text-emerald-800">
                {pgVault.databaseName} @ {pgVault.hostLabel}
              </span>
            )}
            <button
              type="button"
              onClick={loadPgStatus}
              disabled={pgLoading}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${pgLoading ? 'animate-spin' : ''}`} />
              Check Snapshots
            </button>
          </div>
        </div>

        <form onSubmit={handleSyncToPostgres} className="grid grid-cols-1 gap-3 md:grid-cols-12">
          <div className="md:col-span-6">
            <label className="block text-xs font-medium text-slate-700">
              PostgreSQL URL (optional if DATABASE_URL env is set)
            </label>
            <input
              type="password"
              value={pgDsnInput}
              onChange={(e) => setPgDsnInput(e.target.value)}
              placeholder="postgresql://user:pass@host/db?sslmode=require"
              autoComplete="off"
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono-tabular text-xs text-slate-900 focus:border-indigo-600 focus:outline-none"
            />
          </div>
          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-slate-700">
              Snapshot Label
            </label>
            <input
              type="text"
              value={pgLabel}
              onChange={(e) => setPgLabel(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-indigo-600 focus:outline-none"
            />
          </div>
          <div className="flex items-end md:col-span-3">
            <button
              type="submit"
              disabled={pgSyncing}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              <CloudUpload className="h-3.5 w-3.5" />
              {pgSyncing ? 'Syncing Files...' : 'Save Full Project to PG'}
            </button>
          </div>
        </form>

        {pgVault && pgVault.snapshots.length > 0 && (
          <div className="space-y-3">
            <div className="overflow-x-auto rounded-md border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="px-3.5 py-2">Snapshot</th>
                    <th className="px-3.5 py-2">Label</th>
                    <th className="px-3.5 py-2 text-right">Files</th>
                    <th className="px-3.5 py-2 text-right">Size</th>
                    <th className="px-3.5 py-2">Created</th>
                    <th className="px-3.5 py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pgVault.snapshots.map((snap) => (
                    <tr key={snap.id} className="hover:bg-slate-50/60">
                      <td className="px-3.5 py-2 font-mono-tabular font-semibold text-slate-900">
                        {snap.snapshot_code}
                      </td>
                      <td className="px-3.5 py-2 text-slate-700">{snap.label}</td>
                      <td className="px-3.5 py-2 text-right font-mono-tabular text-slate-900">
                        {snap.total_files}
                      </td>
                      <td className="px-3.5 py-2 text-right font-mono-tabular text-slate-600">
                        {(snap.total_bytes / 1024).toFixed(1)} KB
                      </td>
                      <td className="px-3.5 py-2 font-mono-tabular text-slate-500">
                        {snap.created_at.slice(0, 19).replace('T', ' ')}
                      </td>
                      <td className="px-3.5 py-2 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleInspectSnapshot(snap.id)}
                            className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <FileCode2 className="h-3 w-3" />
                            {activeSnapshotId === snap.id ? 'Hide Files' : 'Browse Files'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDownloadPgFile(snap.id)}
                            className="inline-flex items-center gap-1 rounded bg-slate-900 px-2 py-1 text-[11px] font-medium text-white hover:bg-slate-800"
                          >
                            <FolderArchive className="h-3 w-3" />
                            Export JSON
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {activeSnapshotId !== null && snapshotFiles.length > 0 && (
              <div className="max-h-60 overflow-y-auto rounded-md border border-slate-200 bg-slate-50 p-3">
                <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Saved Files in Snapshot #{activeSnapshotId} ({snapshotFiles.length})
                </div>
                <div className="divide-y divide-slate-200/70">
                  {snapshotFiles.map((f) => (
                    <div
                      key={f.id}
                      className="flex items-center justify-between gap-2 py-1.5 text-xs"
                    >
                      <span className="truncate font-mono-tabular text-slate-800">
                        {f.file_path}
                      </span>
                      <div className="flex shrink-0 items-center gap-3">
                        <span className="font-mono-tabular text-[11px] text-slate-500">
                          {(f.size_bytes / 1024).toFixed(1)} KB
                        </span>
                        <button
                          type="button"
                          onClick={() => handleDownloadPgFile(activeSnapshotId, f.file_path)}
                          className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                        >
                          Download
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Sent Expiry Reminders & Full Audit Log */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white lg:col-span-5">
          <div className="border-b border-slate-200 px-5 py-3.5">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Dispatched Expiry Alerts ({notifications.length})
            </h3>
          </div>
          <div className="divide-y divide-slate-100">
            {notifications.map((n) => (
              <div key={n.id} className="flex items-center justify-between px-5 py-3 text-xs">
                <div>
                  <div className="font-mono-tabular font-semibold text-slate-900">
                    UID {n.user_id} · {n.reminder_type}
                  </div>
                  <div className="font-mono-tabular text-slate-500">{n.sub_code}</div>
                </div>
                <span className="font-mono-tabular text-slate-500">
                  {n.sent_at.slice(0, 16).replace('T', ' ')}
                </span>
              </div>
            ))}
            {notifications.length === 0 && (
              <div className="px-5 py-6 text-center text-xs text-slate-500">
                No expiry alerts dispatched yet. Click Run Expiry Check above.
              </div>
            )}
          </div>
        </div>

        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white lg:col-span-7">
          <div className="border-b border-slate-200 px-5 py-3.5">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Owner Audit Log ({auditLogs.length})
            </h3>
          </div>
          <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
            {auditLogs.map((log) => (
              <div key={log.id} className="px-5 py-2.5 text-xs">
                <div className="flex items-center justify-between font-mono-tabular">
                  <span className="font-semibold text-slate-900">{log.action_type}</span>
                  <span className="text-slate-500">
                    Actor {log.actor_id} · {log.created_at.slice(0, 19).replace('T', ' ')}
                  </span>
                </div>
                <div className="mt-0.5 break-all font-mono-tabular text-slate-600">
                  {log.related_ref || '—'} · {log.old_value ? `${log.old_value} → ` : ''}
                  {log.new_value || log.result}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
