import { useState } from 'react';
import { Check, CheckCircle2, Code2, Copy, Download, Terminal } from 'lucide-react';
import type { BotIntegrationResponse } from '../services/api';

interface BotCodeIntegrationViewProps {
  data: BotIntegrationResponse | null;
  loading: boolean;
  onNotify: (kind: 'success' | 'error', text: string) => void;
}

type ExportFileName =
  | 'bot_integrated.py'
  | 'premium_system.py'
  | 'pg_vault_sync.py'
  | 'requirements.txt';

export function BotCodeIntegrationView({
  data,
  loading,
  onNotify,
}: BotCodeIntegrationViewProps) {
  const [activeFile, setActiveFile] = useState<ExportFileName>('bot_integrated.py');
  const [copied, setCopied] = useState(false);

  if (loading && !data) {
    return (
      <div className="h-72 rounded-lg border border-slate-200 bg-white animate-pulse" />
    );
  }

  if (!data) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
        Unable to load integrated Python sources.
      </div>
    );
  }

  const code = data.files[activeFile];
  const lineCount = code.split('\n').length;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      onNotify('success', `Copied ${activeFile} to clipboard.`);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify('error', 'Clipboard copy not permitted in this context.');
    }
  };

  const handleDownload = (filename: ExportFileName) => {
    const content = data.files[filename];
    const mime = filename.endsWith('.txt')
      ? 'text/plain;charset=utf-8'
      : 'text/x-python;charset=utf-8';
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    onNotify('success', `Downloaded ${filename}.`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold tracking-tight text-slate-900">
            Integrated Python Telegram Bot Export
          </h2>
          <p className="mt-0.5 text-sm text-slate-500">
            Production-ready merge of your Noon OTP bot, PremiumManager, and psycopg2 PostgreSQL Project & DB Vault.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleDownload('bot_integrated.py')}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-4 w-4" />
            bot_integrated.py
          </button>
          <button
            type="button"
            onClick={() => handleDownload('premium_system.py')}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-4 w-4" />
            premium_system.py
          </button>
          <button
            type="button"
            onClick={() => handleDownload('pg_vault_sync.py')}
            className="inline-flex items-center gap-1.5 rounded-md bg-indigo-600 px-3 py-2 text-xs font-medium text-white hover:bg-indigo-700"
          >
            <Download className="h-4 w-4" />
            pg_vault_sync.py (psycopg2)
          </button>
          <button
            type="button"
            onClick={() => handleDownload('requirements.txt')}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-4 w-4" />
            requirements.txt
          </button>
        </div>
      </div>

      {/* Integration Checkpoints */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {data.checkpoints.map((cp) => (
          <div key={cp.id} className="rounded-lg border border-slate-200 bg-white p-4">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              <h3 className="font-display text-sm font-semibold text-slate-900">
                {cp.title}
              </h3>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600">{cp.description}</p>
          </div>
        ))}
      </div>

      {/* Run Instructions */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-5 py-3.5 text-xs text-slate-700">
        <div className="flex items-center gap-2">
          <Terminal className="h-4 w-4 text-slate-500" />
          <span>Install dependencies & run bot or psycopg2 backup with environment secrets:</span>
        </div>
        <code className="rounded bg-slate-100 px-2.5 py-1 font-mono-tabular text-slate-900">
          pip install -r requirements.txt && TELEGRAM_BOT_TOKEN=... python3 bot_integrated.py
        </code>
      </div>

      {/* Code Viewer */}
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                'bot_integrated.py',
                'premium_system.py',
                'pg_vault_sync.py',
                'requirements.txt',
              ] as const
            ).map((filename) => (
              <button
                key={filename}
                type="button"
                onClick={() => setActiveFile(filename)}
                className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 font-mono-tabular text-xs font-medium transition-colors ${
                  activeFile === filename
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-200/70'
                }`}
              >
                <Code2 className="h-3.5 w-3.5" />
                {filename}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-3">
            <span className="font-mono-tabular text-xs text-slate-500">
              {lineCount} lines
            </span>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copy File
                </>
              )}
            </button>
          </div>
        </div>

        <pre className="max-h-[480px] overflow-auto bg-slate-950 p-4 font-mono-tabular text-xs leading-relaxed text-slate-100">
          <code>{code}</code>
        </pre>
      </div>
    </div>
  );
}
