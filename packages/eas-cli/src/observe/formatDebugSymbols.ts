import chalk from 'chalk';

import { AppDebugSymbolsUploadFragment, AppDebugSymbolsUploadSource } from '../graphql/generated';
import renderTextTable from '../utils/renderTextTable';
import { sanitizeTerminalText } from '../utils/terminalText';
import { formatTimestamp } from './formatUtils';

export interface ObserveDebugSymbolsUploadJson {
  id: string;
  filename: string;
  status: string;
  symbolCount: number | null;
  errorMessage: string | null;
}

export interface ObserveDebugSymbolsUploadListItemJson extends ObserveDebugSymbolsUploadJson {
  sizeBytes: number;
  source: string;
  uploadedBy: string | null;
  createdAt: string;
}

export function buildObserveDebugSymbolsUploadJson(
  upload: AppDebugSymbolsUploadFragment
): ObserveDebugSymbolsUploadJson {
  return {
    id: upload.id,
    filename: upload.filename,
    status: upload.status,
    symbolCount: upload.symbolCount ?? null,
    errorMessage: upload.errorMessage ?? null,
  };
}

export function formatDebugSymbolsUploadedBy(upload: AppDebugSymbolsUploadFragment): string {
  if (upload.uploadedBy) {
    return sanitizeTerminalText(upload.uploadedBy.displayName);
  }
  return upload.source === AppDebugSymbolsUploadSource.EasBuild ? 'EAS Build' : '-';
}

export function buildObserveDebugSymbolsUploadsJson(
  uploads: AppDebugSymbolsUploadFragment[]
): ObserveDebugSymbolsUploadListItemJson[] {
  return uploads.map(upload => {
    const uploadedBy = formatDebugSymbolsUploadedBy(upload);
    return {
      ...buildObserveDebugSymbolsUploadJson(upload),
      sizeBytes: Number(upload.sizeBytes),
      source: upload.source,
      uploadedBy: uploadedBy === '-' ? null : uploadedBy,
      createdAt: upload.createdAt,
    };
  });
}

export function buildObserveDebugSymbolsUploadsTable(
  uploads: AppDebugSymbolsUploadFragment[]
): string {
  if (uploads.length === 0) {
    return chalk.yellow('No debug symbols uploads found.');
  }
  const headers = ['Created', 'File Name', 'Status', 'Symbols', 'Source', 'Uploaded By'];
  const rows = uploads.map(upload => [
    formatTimestamp(upload.createdAt),
    sanitizeTerminalText(upload.filename),
    upload.status,
    upload.symbolCount === null || upload.symbolCount === undefined
      ? '-'
      : String(upload.symbolCount),
    upload.source,
    formatDebugSymbolsUploadedBy(upload),
  ]);
  return renderTextTable(headers, rows);
}
