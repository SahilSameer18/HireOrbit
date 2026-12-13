import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const IGNORED_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'generated', '.vite']);
const CODE_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx']);

const BANNED_SEND_PATTERNS = [
  { label: 'Gmail messages.send call', regex: /\bmessages\.send\b/ },
  { label: 'Gmail drafts.send call', regex: /\bdrafts\.send\b/ },
  { label: 'Gmail write/send OAuth scope', regex: /googleapis\.com\/auth\/gmail\.(send|compose|modify)\b/ },
];

const LOGGER_CALL_REGEX = /\b(?:logger|console)\.(?:fatal|error|warn|info|debug|trace|log)\s*\(([\s\S]{0,400}?)\)/g;
const RAW_MAIL_LOG_FIELD_REGEX = /\b(emailBody|rawBody|rawEmail|mailBody|snippet|subject)\b/;

function walkCodeFiles(dir, files = []) {
  if (!fs.existsSync(dir)) return files;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkCodeFiles(fullPath, files);
    } else if (CODE_EXTENSIONS.has(path.extname(entry.name))) {
      files.push(fullPath);
    }
  }
  return files;
}

function checkCodeSafety() {
  const failures = [];
  const scanRoots = ['server/src', 'client/src', 'extension', 'scheduler', 'packages'].map((p) =>
    path.join(ROOT_DIR, p),
  );

  for (const root of scanRoots) {
    for (const filePath of walkCodeFiles(root)) {
      const rel = path.relative(ROOT_DIR, filePath).replace(/\\/g, '/');
      const content = fs.readFileSync(filePath, 'utf8');

      for (const pattern of BANNED_SEND_PATTERNS) {
        if (pattern.regex.test(content)) {
          failures.push(`${rel}: forbidden ${pattern.label}`);
        }
      }

      if (rel.startsWith('server/src/') && rel !== 'server/src/shared/logger.js') {
        for (const match of content.matchAll(LOGGER_CALL_REGEX)) {
          if (RAW_MAIL_LOG_FIELD_REGEX.test(match[1])) {
            failures.push(`${rel}: logger/console call references raw mail field (${match[1].trim()})`);
          }
        }
      }
    }
  }

  return failures;
}

function checkGitTrackedSecrets() {
  const failures = [];
  const gitignorePath = path.join(ROOT_DIR, '.gitignore');
  const gitignore = fs.existsSync(gitignorePath) ? fs.readFileSync(gitignorePath, 'utf8') : '';

  for (const requiredRule of ['tests/fixtures/private/', 'spikes/**/private/', '.env', '.dev.vars']) {
    if (!gitignore.includes(requiredRule)) {
      failures.push(`.gitignore missing required rule: ${requiredRule}`);
    }
  }

  if (!fs.existsSync(path.join(ROOT_DIR, '.git'))) {
    return failures;
  }

  const tracked = execFileSync('git', ['ls-files'], { cwd: ROOT_DIR, encoding: 'utf8' })
    .split(/\r?\n/)
    .filter(Boolean);

  for (const file of tracked) {
    if (
      file.startsWith('tests/fixtures/private/') ||
      /^spikes\/.*\/private\//.test(file) ||
      /(^|\/)\.env(\.|$)/.test(file) && !file.endsWith('.env.example') ||
      /(^|\/)\.dev\.vars(\.|$)/.test(file) ||
      /(^|\/)client_secret.*\.json$/.test(file) ||
      /(^|\/).*token.*\.json$/.test(file)
    ) {
      failures.push(`Git is tracking a private/secret file: ${file}`);
    }
  }

  return failures;
}

const errors = [...checkCodeSafety(), ...checkGitTrackedSecrets()];
if (errors.length > 0) {
  console.error('Static security checks FAILED:');
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log('Static security checks passed.');
