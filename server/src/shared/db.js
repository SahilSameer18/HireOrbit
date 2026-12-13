import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.ts';

/**
 * Create a bounded PostgreSQL/Neon Prisma client using Prisma 7's pg driver adapter.
 * Passes PoolConfig directly so prisma.$disconnect() disposes the underlying pool.
 */
export function createDb({ connectionString, max = 5, connectionTimeoutMillis = 10_000 } = {}) {
  if (!connectionString || typeof connectionString !== 'string') {
    throw new Error('createDb requires a non-empty DATABASE_URL connectionString');
  }

  const adapter = new PrismaPg({
    connectionString,
    max,
    connectionTimeoutMillis,
  });

  const prisma = new PrismaClient({ adapter });

  async function checkHealth() {
    try {
      await prisma.$queryRaw`SELECT 1`;
      return { ok: true };
    } catch {
      return { ok: false };
    }
  }

  async function close() {
    await prisma.$disconnect();
  }

  return { prisma, checkHealth, close };
}
