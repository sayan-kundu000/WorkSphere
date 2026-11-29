import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const IGNORE_DIRS = new Set([
  'node_modules',
  '.next',
  '.venv',
  '.pglite-data',
  '.git',
  '__pycache__',
  '.pytest_cache',
  'test-results',
  'playwright-report',
  'dist',
  'coverage',
  'output',
]);

const IGNORE_FILES = new Set(['.env', '.env.local', '.env.development.local', '.env.production.local']);

function collectFiles(dir, base = '') {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? `${base}/${entry.name}` : entry.name;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (IGNORE_DIRS.has(entry.name)) continue;
      results.push(...collectFiles(abs, rel));
    } else {
      if (IGNORE_FILES.has(entry.name) || entry.name.endsWith('.log')) continue;
      results.push({ rel, abs });
    }
  }
  return results;
}

async function ghFetch(url, token, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'User-Agent': 'WorkSphere-Deployer',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(options.headers ?? {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`GitHub API ${res.status} on ${url}: ${JSON.stringify(body)}`);
  }
  return body;
}

async function main() {
  const repoSlug = process.argv[2] || process.env.GITHUB_REPO;
  const commitMsg = process.argv[3] || 'feat: WorkSphere multi-tenant platform, tests, CI/CD, and 37-page PDF documentation';
  const token = process.env.GITHUB_TOKEN;

  if (!repoSlug || !token) {
    console.error('Usage: GITHUB_TOKEN=<pat> node scripts/push-to-github.mjs <owner/repo> [commit message]');
    process.exit(1);
  }

  const [owner, repo] = repoSlug.split('/');
  if (!owner || !repo) throw new Error('Repository must be in owner/repo format');

  const baseUrl = `https://api.github.com/repos/${owner}/${repo}`;
  let repoInfo;
  try {
    repoInfo = await ghFetch(baseUrl, token);
  } catch (err) {
    if (String(err.message).includes('404')) {
      console.log(`Repository ${owner}/${repo} not found; creating it...`);
      repoInfo = await ghFetch('https://api.github.com/user/repos', token, {
        method: 'POST',
        body: JSON.stringify({
          name: repo,
          description: 'WorkSphere Multi-Tenant Project Management & Workflow Automation Platform',
          private: false,
        }),
      });
    } else {
      throw err;
    }
  }
  const branch = repoInfo.default_branch || 'main';

  let parentSha = null;
  let baseTreeSha = null;
  try {
    const refData = await ghFetch(`${baseUrl}/git/ref/heads/${branch}`, token);
    parentSha = refData.object.sha;
    const commitData = await ghFetch(`${baseUrl}/git/commits/${parentSha}`, token);
    baseTreeSha = commitData.tree.sha;
  } catch {
    // Empty repository with no initial commit
  }

  const files = collectFiles(rootDir);
  console.log(`Uploading ${files.length} repository files to ${owner}/${repo} (${branch})...`);

  const treeEntries = [];
  for (const file of files) {
    const buf = fs.readFileSync(file.abs);
    const blob = await ghFetch(`${baseUrl}/git/blobs`, token, {
      method: 'POST',
      body: JSON.stringify({ content: buf.toString('base64'), encoding: 'base64' }),
    });
    treeEntries.push({ path: file.rel, mode: '100644', type: 'blob', sha: blob.sha });
  }

  const treePayload = baseTreeSha ? { base_tree: baseTreeSha, tree: treeEntries } : { tree: treeEntries };
  const tree = await ghFetch(`${baseUrl}/git/trees`, token, {
    method: 'POST',
    body: JSON.stringify(treePayload),
  });

  const commitPayload = {
    message: commitMsg,
    tree: tree.sha,
    ...(parentSha ? { parents: [parentSha] } : {}),
  };
  const commit = await ghFetch(`${baseUrl}/git/commits`, token, {
    method: 'POST',
    body: JSON.stringify(commitPayload),
  });

  if (parentSha) {
    await ghFetch(`${baseUrl}/git/refs/heads/${branch}`, token, {
      method: 'PATCH',
      body: JSON.stringify({ sha: commit.sha }),
    });
  } else {
    await ghFetch(`${baseUrl}/git/refs`, token, {
      method: 'POST',
      body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: commit.sha }),
    });
  }

  console.log(`SUCCESS: Pushed commit ${commit.sha} to https://github.com/${owner}/${repo}/tree/${branch}`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
