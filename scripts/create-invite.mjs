import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDb } from '../server/src/shared/db.js';
import { generateOpaqueToken, hashToken } from '../server/src/shared/crypto.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const requireFromServer = createRequire(new URL('../server/package.json', import.meta.url));
const dotenv = requireFromServer('dotenv');

dotenv.config({ path: path.resolve(__dirname, '../server/.env') });

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--email' && argv[i + 1]) {
      args.email = argv[++i];
    } else if (argv[i] === '--days' && argv[i + 1]) {
      args.days = Number(argv[++i]);
    }
  }
  return args;
}

async function main() {
  const { email, days = 7 } = parseArgs(process.argv.slice(2));
  if (!email || !email.includes('@')) {
    console.error('Usage: node scripts/create-invite.mjs --email user@example.com [--days 7]');
    process.exit(1);
  }
  if (!Number.isFinite(days) || days < 1 || days > 30) {
    console.error('Error: --days must be between 1 and 30');
    process.exit(1);
  }
  if (!process.env.DATABASE_URL) {
    console.error('Error: DATABASE_URL is required (check server/.env or environment)');
    process.exit(1);
  }

  const normalizedEmail = email.trim().toLowerCase();
  const rawToken = generateOpaqueToken(24);
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);

  const db = createDb({ connectionString: process.env.DATABASE_URL });
  try {
    const invite = await db.prisma.invite.create({
      data: {
        tokenHash,
        allowedEmail: normalizedEmail,
        expiresAt,
      },
      select: { id: true, allowedEmail: true, expiresAt: true },
    });

    console.log('Invite created:');
    console.log(`  id:      ${invite.id}`);
    console.log(`  email:   ${invite.allowedEmail}`);
    console.log(`  expires: ${invite.expiresAt.toISOString()}`);
    console.log(`  token:   ${rawToken}`);
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error('Failed to create invite:', err.message);
  process.exit(1);
});
