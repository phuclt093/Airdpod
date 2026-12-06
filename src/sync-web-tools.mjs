import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT_DIR } from './store.mjs';
import { TOOLS_DIR, listTools } from './runner.mjs';

export const PUBLIC_TOOLS_DIR = path.join(ROOT_DIR, 'public', 'tools');
export const TOOLS_MANIFEST_PATH = path.join(ROOT_DIR, 'public', 'data', 'tools-manifest.json');

export async function isBrowserCompatibleTool(fullPath, def) {
  if (def.web === false) return false;
  const src = await fs.readFile(fullPath, 'utf8');
  // Nếu tool import module Node hoặc file ngoài thư mục tools/ thì chỉ chạy ở Local/Actions
  if (/^\s*import\s+.*from\s+['"](?:node:|\.\.)/m.test(src)) return false;
  if (/\bprocess\.env\b/.test(src)) return false;
  return true;
}

export async function syncWebTools({ toolsDir = TOOLS_DIR, outDir = PUBLIC_TOOLS_DIR, manifestPath = TOOLS_MANIFEST_PATH } = {}) {
  const tools = await listTools(toolsDir);
  await fs.mkdir(outDir, { recursive: true });
  await fs.mkdir(path.dirname(manifestPath), { recursive: true });

  // Xóa file cũ trong public/tools/ không còn tồn tại trong tools/
  const existing = await fs.readdir(outDir).catch(() => []);
  const keepFiles = new Set();

  const manifestItems = [];
  for (const t of tools) {
    if (t.loadError) continue;
    const webOk = await isBrowserCompatibleTool(t.fullPath, t);
    if (webOk) {
      await fs.copyFile(t.fullPath, path.join(outDir, t.file));
      keepFiles.add(t.file);
    }
    manifestItems.push({
      id: t.id,
      file: t.file,
      name: t.name,
      category: t.category,
      description: t.description,
      params: t.params || [],
      capabilities: t.capabilities,
      web: webOk,
      updatedAt: t.updatedAt,
    });
  }

  for (const name of existing) {
    if (name.endsWith('.mjs') && !keepFiles.has(name)) {
      await fs.unlink(path.join(outDir, name)).catch(() => {});
    }
  }

  const manifest = {
    generatedAt: new Date().toISOString(),
    total: manifestItems.length,
    webRunnable: manifestItems.filter((x) => x.web).length,
    tools: manifestItems,
  };
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');

  // Danh mục faucet dùng chung (không chứa key) → web đọc để dựng Faucet Hub & nút xin gas ở Tool Studio
  try {
    const reg = await fs.readFile(path.join(ROOT_DIR, 'config', 'faucets.json'), 'utf8');
    await fs.writeFile(path.join(path.dirname(manifestPath), 'faucets.json'), reg, 'utf8');
  } catch {
    // chưa có config/faucets.json
  }
  return manifest;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const manifest = await syncWebTools();
  console.log(
    `[Airdpod Web Tools] Đã đóng gói ${manifest.webRunnable}/${manifest.total} tool chạy trực tiếp trên GitHub Pages -> public/data/tools-manifest.json`,
  );
  for (const t of manifest.tools) {
    const runtime = t.capabilities?.browserOnly ? '[BROWSER ONLY]' : t.web ? '[WEB + LOCAL]' : '[LOCAL ONLY]';
    console.log(`  - ${t.id.padEnd(24)} ${runtime} ${t.name}`);
  }
}
