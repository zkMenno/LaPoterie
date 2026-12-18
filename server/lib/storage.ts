import fs from 'node:fs';
import path from 'node:path';

export interface UploadPaths {
  dataDir: string;
  tmpDir: string;
  modelsDir: string;
  thumbsDir: string;
}

export function initUploadPaths(dbPath: string, uploadsRoot?: string): UploadPaths {
  const dataDir = path.dirname(path.resolve(dbPath));
  const root = uploadsRoot ? path.resolve(uploadsRoot) : path.join(dataDir, 'uploads');
  const tmpDir = path.join(root, '.tmp');
  const modelsDir = path.join(root, 'small', 'models');
  const thumbsDir = path.join(root, 'small', 'thumbs');

  fs.mkdirSync(tmpDir, { recursive: true });
  fs.mkdirSync(modelsDir, { recursive: true });
  fs.mkdirSync(thumbsDir, { recursive: true });

  return { dataDir, tmpDir, modelsDir, thumbsDir };
}

export function safeUnlink(filePath: string | null | undefined): void {
  if (!filePath) return;
  try {
    fs.unlinkSync(filePath);
  } catch {
    // ignore missing or already removed temp files
  }
}
