import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import 'dotenv/config';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createDb } from '../src/shared/db.js';
import { createSecretBox, hashToken } from '../src/shared/crypto.js';
import { createCaptureService } from '../src/modules/capture/capture.service.js';
import { createConversationService } from '../src/modules/conversations/conversation.service.js';
import { resolveRequestsFromOutbound } from '../src/modules/conversations/conversation-request.service.js';
import { createReviewService } from '../src/modules/review/review.service.js';
import { createAuditService } from '../src/modules/audit/audit.service.js';
import { createJobService } from '../src/jobs/job.service.js';
import { enqueueCoalescedSyncJob } from '../src/modules/integrations/gmail/gmail.queue.js';
import { createGmailService } from '../src/modules/integrations/gmail/gmail.service.js';
import { createGmailSyncService } from '../src/modules/integrations/gmail/gmail.sync.js';
import { triggerTick } from '../../scheduler/trigger.mjs';

const hasDb = Boolean(process.env.DATABASE_URL);
if (process.env.REQUIRE_DB_TESTS === '1' && !hasDb) {
  throw new Error('REQUIRE_DB_TESTS=1 requires DATABASE_URL');
}

test(
  'Phase 2 integrity regressions preserve causal requests, review decisions, leases, OAuth fencing and bounded reads',
  { skip: !hasDb && 'DATABASE_URL not set' },
  async (t) => {
    const db = createDb({ connectionString: process.env.DATABASE_URL });
    const suffix = crypto.randomUUID();
    const userIds = [];
    const tickNonces = [];
    const heartbeatKey = `integrity-${suffix}`;
    const schedulerSecret = crypto.randomBytes(32).toString('hex');
    const env = loadEnv({
      ...process.env,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      GMAIL_ENABLED: 'false',
      SCHEDULER_ENABLED: 'true',
      SCHEDULER_SECRET: schedulerSecret,
    });
    const app = createApp({
      env,
      db,
      getSchedulerUserIds: () => userIds,
      schedulerHeartbeatKey: heartbeatKey,
    });
    const captureService = createCaptureService({ db });
    const bridge = createConversationService({ db, captureService });
    const reviewService = createReviewService({ db });
    const auditService = createAuditService({ db });

    t.after(async () => {
      await db.prisma.job.deleteMany({ where: { userId: { in: userIds } } });
      await db.prisma.schedulerHeartbeat.deleteMany({ where: { key: heartbeatKey } });
      await db.prisma.schedulerNonce.deleteMany({ where: { nonce: { in: tickNonces } } });
      await db.prisma.user.deleteMany({ where: { id: { in: userIds } } });
      await db.close();
    });

    /** Create owner-only synthetic sessions; no real account or provider data is used. */
    async function owner(label) {
      const user = await db.prisma.user.create({
        data: { email: `integrity-${label}-${suffix}@example.test`, passwordHash: 'test-only' },
      });
      userIds.push(user.id);
      const token = crypto.randomBytes(32).toString('hex');
      const csrf = crypto.randomBytes(24).toString('hex');
      const session = await db.prisma.session.create({
        data: {
          userId: user.id,
          tokenHash: hashToken(token),
          expiresAt: new Date(Date.now() + 86400000),
        },
      });
      return { user, session, csrf, cookie: `hireorbit_session=${token}; hireorbit_csrf=${csrf}` };
    }

    const actor = await owner('a');
    const stranger = await owner('b');
    const userId = actor.user.id;
    const connection = await db.prisma.integrationConnection.create({
      data: {
        userId,
        kind: 'GMAIL',
        externalAccountKey: `mailbox-${suffix}@example.test`,
        status: 'DISCONNECTED',
      },
    });
    const applications = [];

    for (const roleTitle of ['Frontend Engineer', 'Backend Engineer']) {
      const result = await captureService.ingest({
        userId,
        envelope: {
          schemaVersion: 1,
          captureId: crypto.randomUUID(),
          captureSource: 'MANUAL',
          channel: 'CAREERS_PAGE',
          kind: 'LISTING_SAVED',
          occurredAt: new Date().toISOString(),
          fields: { company: 'Integrity Studio', roleTitle },
          evidence: { type: 'USER_CONFIRMED' },
        },
      });
      applications.push(result.applicationId);
    }

    /** Ingest a normalized synthetic message through the real capture bridge. */
    async function ingest({
      threadId = crypto.randomUUID(),
      eventKind = 'RECRUITER_REPLY',
      role = 'Frontend Engineer',
      ruleState = 'SHADOW',
      isSent = false,
      hints = {},
      dateCandidate = null,
    } = {}) {
      return bridge.ingestParsedGmailMessage({
        userId,
        connectionId: connection.id,
        messageId: crypto.randomUUID(),
        threadId,
        parsed: {
          disposition: 'EVENT',
          eventKind,
          ruleKey: 'recruiter-reply-v1',
          ruleVersion: 1,
          ruleState,
          isSent,
          occurredAt: new Date().toISOString(),
          senderEmail: 'recruiter@example.test',
          fields: { company: 'Integrity Studio', roleTitle: role },
          dateCandidate,
          requestHints: { requests: [], resolvedKeys: [], ...hints },
        },
      });
    }

    /** Resolve the actual Review item with the latest application version and optional confirmed timing. */
    async function approve(result, applicationId = applications[0], timing) {
      const review = await db.prisma.reviewItem.findUnique({
        where: {
          captureEventId_userId: { captureEventId: result.captureResult.captureEventId, userId },
        },
      });
      const application = await db.prisma.application.findUnique({ where: { id: applicationId } });
      return reviewService.resolve({
        userId,
        id: review.id,
        resolution: {
          decision: 'ATTACH',
          expectedVersion: review.version,
          applicationId,
          expectedApplicationVersion: application.version,
          ...(timing ? { timing } : {}),
        },
      });
    }

    await t.test(
      'Review attaches and corrects one existing request task without duplicates; deadline confirmation stays open',
      async () => {
        const result = await ingest({
          eventKind: 'INTERVIEW_INVITED',
          hints: {
            requests: [
              {
                requestKind: 'INTERVIEW_CONFIRMATION',
                requestKey: 'interview:slot',
                title: 'Confirm interview',
              },
            ],
          },
        });
        let req = await db.prisma.conversationRequest.findFirst({
          where: { userId, originEventId: result.captureResult.captureEventId },
        });
        let task = await db.prisma.actionTask.findFirst({
          where: { userId, conversationRequestId: req.id },
        });
        assert.equal(req.applicationId, null);
        assert.equal(task.type, 'CONFIRM_DETAILS');
        const approved = await approve(result, applications[0], {
          confirmed: true,
          dueAt: '2026-12-25T05:30:00.000Z',
          timezone: 'Asia/Kolkata',
        });
        req = await db.prisma.conversationRequest.findUnique({ where: { id: req.id } });
        task = await db.prisma.actionTask.findUnique({ where: { id: task.id } });
        assert.equal(task.type, 'INTERVIEW');
        assert.equal(task.applicationId, applications[0]);
        assert.equal(req.actualDueAt.toISOString(), '2026-12-25T05:30:00.000Z');
        assert.equal(
          await db.prisma.actionTask.count({
            where: { userId, originEventId: result.captureResult.captureEventId },
          }),
          1,
        );

        const body = {
          expectedVersion: req.version,
          timing: { confirmed: true, dueDate: '2026-12-26', timezone: 'Asia/Kolkata' },
        };
        assert.equal(
          (
            await request(app)
              .patch(`/api/v1/requests/${req.id}/timing`)
              .set('Cookie', actor.cookie)
              .send(body)
          ).status,
          403,
        );
        assert.equal(
          (
            await request(app)
              .patch(`/api/v1/requests/${req.id}/timing`)
              .set('Cookie', stranger.cookie)
              .set('X-CSRF-Token', stranger.csrf)
              .send(body)
          ).status,
          404,
        );
        const changed = await request(app)
          .patch(`/api/v1/requests/${req.id}/timing`)
          .set('Cookie', actor.cookie)
          .set('X-CSRF-Token', actor.csrf)
          .send(body);
        assert.equal(changed.status, 200);
        assert.equal(changed.body.request.state, 'OPEN');
        assert.equal(changed.body.request.dueDate, '2026-12-26');
        assert.equal(
          (
            await request(app)
              .patch(`/api/v1/requests/${req.id}/timing`)
              .set('Cookie', actor.cookie)
              .set('X-CSRF-Token', actor.csrf)
              .send(body)
          ).status,
          409,
        );
        await assert.rejects(
          auditService.undo({ userId, id: approved.auditId }),
          /changed after this decision/,
        );
        assert.equal(
          (await db.prisma.auditLog.findUnique({ where: { id: approved.auditId } })).revertedAt,
          null,
        );
        task = await db.prisma.actionTask.findUnique({ where: { id: task.id } });
        const done = await request(app)
          .post(`/api/v1/tasks/${task.id}/done`)
          .set('Cookie', actor.cookie)
          .set('X-CSRF-Token', actor.csrf)
          .send({ expectedGeneration: task.generation });
        assert.equal(done.status, 200);
        assert.equal(
          (await db.prisma.conversationRequest.findUnique({ where: { id: req.id } })).state,
          'RESOLVED',
        );
      },
    );

    await t.test(
      'Ignore cancels request work; undo restores it and preserves the same causal task',
      async () => {
        const result = await ingest({
          eventKind: 'ASSESSMENT_REQUESTED',
          hints: {
            requests: [{ requestKind: 'ASSESSMENT_REQUIRED', requestKey: 'assessment:main' }],
          },
        });
        const captureId = result.captureResult.captureEventId;
        const review = await db.prisma.reviewItem.findUnique({
          where: { captureEventId_userId: { captureEventId: captureId, userId } },
        });
        const ignored = await reviewService.resolve({
          userId,
          id: review.id,
          resolution: { decision: 'IGNORE', expectedVersion: review.version },
        });
        const req = await db.prisma.conversationRequest.findFirst({
          where: { userId, originEventId: captureId },
        });
        assert.equal(req.state, 'CANCELLED');
        assert.equal(
          (
            await db.prisma.actionTask.findFirst({
              where: { userId, conversationRequestId: req.id },
            })
          ).state,
          'CANCELLED',
        );
        await auditService.undo({ userId, id: ignored.auditId });
        assert.equal(
          (await db.prisma.conversationRequest.findUnique({ where: { id: req.id } })).state,
          'OPEN',
        );
        assert.equal(
          (
            await db.prisma.actionTask.findFirst({
              where: { userId, conversationRequestId: req.id },
            })
          ).state,
          'OPEN',
        );
        assert.equal(
          await db.prisma.actionTask.count({ where: { userId, conversationRequestId: req.id } }),
          1,
        );
      },
    );

    await t.test(
      'disabled evidence cannot opt a contact out; explicit Review approval applies the policy',
      async () => {
        const contact = await db.prisma.contact.create({
          data: { userId, name: 'Synthetic recruiter', email: 'recruiter@example.test' },
        });
        const result = await ingest({
          ruleState: 'DISABLED',
          hints: { noFollowUpRequested: true },
        });
        assert.equal(
          (await db.prisma.contact.findUnique({ where: { id: contact.id } })).noFollowUp,
          false,
        );
        await approve(result);
        assert.equal(
          (await db.prisma.contact.findUnique({ where: { id: contact.id } })).noFollowUp,
          true,
        );
      },
    );

    await t.test(
      'undo of an approved interview cancels its request work and removes unsupported thread evidence',
      async () => {
        const result = await ingest({
          eventKind: 'INTERVIEW_INVITED',
          hints: {
            requests: [{ requestKind: 'INTERVIEW_CONFIRMATION', requestKey: 'interview:slot' }],
          },
        });
        const approved = await approve(result, applications[0], {
          confirmed: true,
          dueDate: '2026-12-28',
          timezone: 'Asia/Kolkata',
        });
        await auditService.undo({ userId, id: approved.auditId });
        const req = await db.prisma.conversationRequest.findFirst({
          where: { userId, originEventId: result.captureResult.captureEventId },
        });
        assert.equal(req.state, 'CANCELLED');
        assert.equal(
          (
            await db.prisma.actionTask.findFirst({
              where: { userId, conversationRequestId: req.id },
            })
          ).state,
          'CANCELLED',
        );
        assert.equal(
          await db.prisma.applicationThread.count({
            where: { userId, conversationId: result.conversationId },
          }),
          0,
        );
      },
    );

    await t.test(
      'a disabled outbound message waits for Review and its resolution can be undone safely',
      async () => {
        const threadId = crypto.randomUUID();
        const incoming = await ingest({
          threadId,
          hints: {
            requests: [{ requestKind: 'REPLY_REQUIRED', requestKey: 'reply:availability' }],
          },
        });
        await approve(incoming);
        const req = await db.prisma.conversationRequest.findFirst({
          where: { userId, originEventId: incoming.captureResult.captureEventId },
        });
        const outgoing = await ingest({
          threadId,
          eventKind: 'FOLLOWUP_SENT',
          isSent: true,
          ruleState: 'DISABLED',
          hints: { resolvedKeys: ['reply:availability'] },
        });
        assert.equal(
          (await db.prisma.conversationRequest.findUnique({ where: { id: req.id } })).state,
          'OPEN',
        );
        const approved = await approve(outgoing);
        assert.equal(
          (await db.prisma.conversationRequest.findUnique({ where: { id: req.id } })).state,
          'RESOLVED',
        );
        await auditService.undo({ userId, id: approved.auditId });
        assert.equal(
          (await db.prisma.conversationRequest.findUnique({ where: { id: req.id } })).state,
          'OPEN',
        );
        assert.equal(
          (
            await db.prisma.actionTask.findFirst({
              where: { userId, conversationRequestId: req.id },
            })
          ).state,
          'OPEN',
        );
        assert.equal(
          await db.prisma.applicationThread.count({
            where: { userId, conversationId: incoming.conversationId },
          }),
          1,
        );
      },
    );

    await t.test(
      'outbound resolution is role-scoped, chronological and unambiguous within each topic',
      async () => {
        const threadId = crypto.randomUUID();
        const hints = {
          requests: [{ requestKind: 'REPLY_REQUIRED', requestKey: 'reply:availability' }],
        };
        const first = await ingest({ threadId, hints });
        await approve(first);
        const second = await ingest({ threadId, role: 'Backend Engineer', hints });
        await approve(second, applications[1]);
        const reqA = await db.prisma.conversationRequest.findFirst({
          where: { userId, originEventId: first.captureResult.captureEventId },
        });
        const reqB = await db.prisma.conversationRequest.findFirst({
          where: { userId, originEventId: second.captureResult.captureEventId },
        });
        const origin = await db.prisma.captureEvent.findUnique({
          where: { id: reqA.originEventId },
        });
        const base = {
          userId,
          conversationId: reqA.conversationId,
          applicationId: applications[0],
          resolvedKeys: ['reply:availability'],
          resolutionEventId: 'synthetic-reply',
          now: new Date(),
        };
        assert.equal(
          await db.prisma.$transaction((tx) =>
            resolveRequestsFromOutbound(tx, {
              ...base,
              occurredAt: new Date(origin.occurredAt.getTime() - 1000),
            }),
          ),
          0,
        );
        assert.equal(
          await db.prisma.$transaction((tx) =>
            resolveRequestsFromOutbound(tx, { ...base, occurredAt: new Date(Date.now() + 1000) }),
          ),
          1,
        );
        assert.equal(
          (await db.prisma.conversationRequest.findUnique({ where: { id: reqB.id } })).state,
          'OPEN',
        );
        const pairA = await ingest({ threadId, hints });
        await approve(pairA);
        const pairB = await ingest({ threadId, hints });
        await approve(pairB);
        assert.equal(
          await db.prisma.$transaction((tx) =>
            resolveRequestsFromOutbound(tx, { ...base, occurredAt: new Date(Date.now() + 1000) }),
          ),
          0,
        );
      },
    );

    await t.test(
      'completion retains a push arriving after the sync cursor commit; expired leases cannot write',
      async () => {
        await db.prisma.integrationConnection.update({
          where: { id: connection.id },
          data: { status: 'CONNECTED' },
        });
        await db.prisma.gmailConnection.create({
          data: {
            connectionId: connection.id,
            userId,
            syncGeneration: 1,
            requestedGeneration: 1,
            processedGeneration: 1,
          },
        });
        const job = await db.prisma.job.create({
          data: {
            userId,
            connectionId: connection.id,
            type: 'GMAIL_SYNC',
            dedupKey: `gmail-sync:${connection.id}`,
            state: 'LEASED',
            fenceToken: 1,
            leaseUntil: new Date(Date.now() + 60000),
          },
        });
        const jobs = createJobService({ db });
        await db.prisma.$transaction(async (tx) => {
          await tx.gmailConnection.update({
            where: { connectionId: connection.id },
            data: { requestedGeneration: { increment: 1 } },
          });
          await enqueueCoalescedSyncJob(tx, {
            userId,
            connectionId: connection.id,
            syncGeneration: 1,
          });
        });
        assert.equal((await jobs.completeJob({ jobId: job.id, fenceToken: 1 })).requeued, true);
        assert.equal((await db.prisma.job.findUnique({ where: { id: job.id } })).state, 'PENDING');
        await db.prisma.job.update({
          where: { id: job.id },
          data: { state: 'LEASED', leaseUntil: new Date(Date.now() - 1000) },
        });
        assert.equal((await jobs.completeJob({ jobId: job.id, fenceToken: 1 })).committed, false);
        assert.equal(await jobs.renewLease({ jobId: job.id, fenceToken: 1 }), false);
        assert.equal((await jobs.requeueJob({ jobId: job.id, fenceToken: 1 })).committed, false);
        const box = createSecretBox({ key: crypto.randomBytes(32).toString('hex'), keyVersion: 1 });
        await db.prisma.gmailConnection.update({
          where: { connectionId: connection.id },
          data: {
            historyId: '10',
            syncCursorMeta: { backfillDone: true },
            encryptedRefreshToken: box.encrypt({
              plaintext: 'synthetic',
              purpose: 'gmail_refresh_token',
              context: { userId, connectionId: connection.id },
            }),
          },
        });
        const messageId = `expired-lease-${suffix}`;
        const sync = createGmailSyncService({
          db,
          env: { ...env, MAX_SYNC_MESSAGES_PER_RUN: 2 },
          secretBox: box,
          gmailClient: {
            refreshAccessToken: async () => ({ accessToken: 'synthetic' }),
            listHistory: async () => ({
              historyId: '100',
              history: [{ id: '20', messages: [{ id: messageId }] }],
            }),
            getMessage: async () => ({}),
          },
        });
        assert.equal((await sync.runSyncJob(job)).fenced, true);
        assert.equal(
          await db.prisma.sourceReceipt.count({ where: { userId, externalEventKey: messageId } }),
          0,
        );
        assert.equal(
          (await db.prisma.gmailConnection.findUnique({ where: { connectionId: connection.id } }))
            .historyId,
          '10',
        );
        await db.prisma.job.delete({ where: { id: job.id } });
        await db.prisma.gmailConnection.update({
          where: { connectionId: connection.id },
          data: { encryptedRefreshToken: null },
        });
      },
    );

    await t.test(
      'an untargeted OAuth callback consumed before disconnect cannot reconnect the mailbox',
      async () => {
        let state;
        let release;
        let entered;
        const exchangeEntered = new Promise((resolve) => {
          entered = resolve;
        });
        const wait = new Promise((resolve) => {
          release = resolve;
        });
        const service = createGmailService({
          db,
          env: {
            ...env,
            GOOGLE_CLIENT_ID: 'synthetic',
            GOOGLE_CLIENT_SECRET: 'synthetic',
            GOOGLE_REDIRECT_URI: 'https://hireorbit.example/callback',
          },
          secretBox: createSecretBox({
            key: crypto.randomBytes(32).toString('hex'),
            keyVersion: 1,
          }),
          gmailClient: {
            buildAuthorizationUrl: (options) => {
              state = options.state;
              return 'https://accounts.google.com/';
            },
            exchangeCode: async () => {
              entered();
              await wait;
              return { accessToken: 'synthetic', refreshToken: 'synthetic' };
            },
            fetchProfile: async () => ({
              emailAddress: connection.externalAccountKey,
              historyId: '100',
            }),
          },
        });
        await service.initiateConnect({ userId, sessionId: actor.session.id });
        const callback = service.handleCallback({
          userId,
          sessionId: actor.session.id,
          query: { state, code: 'synthetic' },
        });
        const rejected = assert.rejects(
          callback,
          (error) => error.code === 'STALE_CONNECTION_GENERATION',
        );
        await exchangeEntered;
        await service.disconnect({ userId, connectionId: connection.id });
        release();
        await rejected;
        assert.equal(
          (await db.prisma.integrationConnection.findUnique({ where: { id: connection.id } }))
            .status,
          'DISCONNECTED',
        );
        assert.equal(
          (await db.prisma.gmailConnection.findUnique({ where: { connectionId: connection.id } }))
            .encryptedRefreshToken,
          null,
        );
      },
    );

    await t.test(
      'conversation and request reads paginate with owner, query and cursor boundaries',
      async () => {
        const conversations = Array.from({ length: 26 }, (_, index) => ({
          id: crypto.randomUUID(),
          userId,
          connectionId: connection.id,
          externalThreadId: `bounded-${index}`,
          lastMessageAt: new Date(),
          createdAt: new Date(Date.now() + index),
        }));
        await db.prisma.conversation.createMany({ data: conversations });
        await db.prisma.applicationThread.createMany({
          data: conversations.map((item) => ({
            userId,
            applicationId: applications[0],
            conversationId: item.id,
          })),
        });
        await db.prisma.conversationRequest.createMany({
          data: Array.from({ length: 26 }, (_, index) => ({
            userId,
            applicationId: applications[0],
            conversationId: conversations[25].id,
            requestKind: 'REPLY_REQUIRED',
            requestKey: `topic:${index}`,
            originEventId: `synthetic-bounded-${index}`,
          })),
        });
        const first = await request(app)
          .get(`/api/v1/applications/${applications[0]}/conversations?limit=2`)
          .set('Cookie', actor.cookie);
        assert.equal(first.status, 200);
        assert.equal(first.body.conversations.length, 2);
        assert.ok(first.body.nextCursor);
        assert.equal(first.body.conversations[0].requests.length, 25);
        assert.ok(first.body.conversations[0].requestsNextCursor);
        const second = await request(app)
          .get(
            `/api/v1/applications/${applications[0]}/conversations?limit=2&cursor=${first.body.nextCursor}`,
          )
          .set('Cookie', actor.cookie);
        assert.equal(second.status, 200);
        assert.notEqual(
          first.body.conversations[0].conversationId,
          second.body.conversations[0].conversationId,
        );
        assert.equal(
          (
            await request(app)
              .get(`/api/v1/applications/${applications[0]}/conversations?limit=101`)
              .set('Cookie', actor.cookie)
          ).status,
          400,
        );
        assert.equal(
          (
            await request(app)
              .get(`/api/v1/applications/${applications[0]}/conversations`)
              .set('Cookie', stranger.cookie)
          ).status,
          404,
        );
      },
    );

    await t.test(
      'the deployable trigger calls the actual protected tick and a later tick tolerates a missed run',
      async () => {
        const nonces = tickNonces;
        const fetchImpl = async (_url, options) => {
          nonces.push(options.headers['x-scheduler-nonce']);
          const response = await request(app)
            .post('/api/v1/internal/jobs/tick')
            .set(options.headers)
            .send({});
          return {
            ok: response.status === 200,
            status: response.status,
            json: async () => response.body,
          };
        };
        const first = await triggerTick({
          apiOrigin: 'https://hireorbit.example',
          secret: schedulerSecret,
          fetchImpl,
        });
        assert.equal(first.failed, 0);
        const second = await triggerTick({
          apiOrigin: 'https://hireorbit.example',
          secret: schedulerSecret,
          fetchImpl,
        });
        assert.equal(second.failed, 0);
        assert.equal(new Set(nonces).size, 2);
        const heartbeat = await db.prisma.schedulerHeartbeat.findUnique({
          where: { key: heartbeatKey },
        });
        assert.ok(heartbeat.lastSuccessAt);
        await db.prisma.schedulerNonce.deleteMany({ where: { nonce: { in: nonces } } });
      },
    );
  },
);
