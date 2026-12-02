import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const cloud = process.env.CLOUDINARY_CLOUD_NAME;
const apiKey = process.env.CLOUDINARY_API_KEY;
const apiSecret = process.env.CLOUDINARY_API_SECRET;

if (!cloud || !apiKey || !apiSecret) {
  throw new Error(
    'Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET in GitHub Actions secrets.',
  );
}

const supported = new Set([
  '.avif', '.bmp', '.gif', '.heic', '.heif', '.jpeg', '.jpg', '.png', '.svg',
  '.tif', '.tiff', '.webp', '.mov', '.mp4', '.m4v', '.webm',
]);
const videoExtensions = new Set(['.mov', '.mp4', '.m4v', '.webm']);
const zeroSha = /^0+$/;

function runGit(args, encoding = 'utf8') {
  return execFileSync('git', args, { encoding, maxBuffer: 20 * 1024 * 1024 });
}

function mediaPath(file) {
  return file.startsWith('assets/') && supported.has(path.extname(file).toLowerCase());
}

function assetRelativePath(file) {
  return file.slice('assets/'.length).replaceAll('\\', '/');
}

function publicId(file) {
  // Match cdn() in app.js: preserve the repository path beneath assets/.
  const relative = assetRelativePath(file).replace(/\.[^/.]+$/, '');
  return `home/assets/${relative}`;
}

function assetFolder(file) {
  const directory = path.posix.dirname(assetRelativePath(file));
  return directory === '.' ? 'home/assets' : `home/assets/${directory}`;
}

function resourceType(file) {
  return videoExtensions.has(path.extname(file).toLowerCase()) ? 'video' : 'image';
}

function sign(params) {
  const canonical = Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join('&');
  return createHash('sha1').update(canonical + apiSecret).digest('hex');
}

async function cloudinaryPost(resource, action, params, file) {
  const endpoint = `https://api.cloudinary.com/v1_1/${cloud}/${resource}/${action}`;
  const form = new FormData();
  for (const [key, value] of Object.entries(params)) form.append(key, String(value));
  form.append('api_key', apiKey);
  form.append('signature', sign(params));
  if (file) {
    const bytes = await readFile(file);
    form.append('file', new Blob([bytes]), path.basename(file));
  }

  const response = await fetch(endpoint, { method: 'POST', body: form });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`${resource}/${action} failed (${response.status}): ${JSON.stringify(body)}`);
  }
  return body;
}

async function upload(file) {
  const type = resourceType(file);
  const params = {
    folder: assetFolder(file),
    invalidate: 'true',
    overwrite: 'true',
    public_id: path.posix.basename(file, path.posix.extname(file)),
    timestamp: Math.floor(Date.now() / 1000),
  };
  const result = await cloudinaryPost(type, 'upload', params, file);
  console.log(`Uploaded ${file} -> ${type}/${result.public_id}`);
}

async function remove(file) {
  const type = resourceType(file);
  const params = {
    invalidate: 'true',
    public_id: publicId(file),
    timestamp: Math.floor(Date.now() / 1000),
  };
  const result = await cloudinaryPost(type, 'destroy', params);
  if (result.result !== 'ok' && result.result !== 'not found') {
    throw new Error(`Could not remove ${type}/${params.public_id}: ${JSON.stringify(result)}`);
  }
  console.log(`Removed ${type}/${params.public_id} (result: ${result.result})`);
}

function trackedAssets(ref) {
  const output = runGit(['ls-tree', '-r', '--name-only', '-z', ref, '--', 'assets/'], 'buffer');
  return output.toString('utf8').split('\0').filter((file) => file && mediaPath(file));
}

function changedAssets(before, after) {
  const output = runGit(
    ['diff', '--name-status', '-z', '--no-renames', before, after, '--', 'assets/'],
    'buffer',
  );
  const fields = output.toString('utf8').split('\0').filter(Boolean);
  const changes = [];
  for (let i = 0; i < fields.length;) {
    const status = fields[i++];
    const file = fields[i++];
    if (!file || !mediaPath(file)) continue;
    if (status === 'D') changes.push({ action: 'delete', file });
    else changes.push({ action: 'upload', file });
  }
  return changes;
}

const event = process.env.EVENT_NAME;
const currentFiles = trackedAssets('HEAD');
const currentFileSet = new Set(currentFiles);
const currentObjects = new Set(currentFiles.map((file) => `${resourceType(file)}/${publicId(file)}`));
let changes;
if (event === 'workflow_dispatch') {
  const after = process.env.AFTER_SHA || 'HEAD';
  changes = trackedAssets(after).map((file) => ({ action: 'upload', file }));
  console.log(`Manual full sync: ${changes.length} tracked media files.`);
} else {
  const before = process.env.BEFORE_SHA || '';
  const after = process.env.AFTER_SHA || 'HEAD';
  if (!before || zeroSha.test(before)) {
    changes = trackedAssets(after).map((file) => ({ action: 'upload', file }));
    console.log(`Initial push: uploading ${changes.length} tracked media files.`);
  } else {
    changes = changedAssets(before, after);
  }
}

for (const change of changes) {
  const key = `${resourceType(change.file)}/${publicId(change.file)}`;
  if (change.action === 'delete') {
    if (currentObjects.has(key)) {
      console.log(`Keeping ${key}; a current tracked asset still uses this Cloudinary ID.`);
      continue;
    }
    await remove(change.file);
  } else {
    if (!currentFileSet.has(change.file)) {
      console.log(`Skipping stale upload ${change.file}; it is no longer in current main.`);
      continue;
    }
    // Workflow checks out the latest main, so rapid or out-of-order runs upload current bytes.
    await upload(change.file);
  }
}

console.log(`Cloudinary sync complete: ${changes.length} change(s).`);


