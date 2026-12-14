import { triggerTick } from './trigger.mjs';

export default {
  /** Await the protected tick so provider failures are visible in the scheduled invocation result. */
  async scheduled(_controller, env) {
    await triggerTick({ apiOrigin: env.API_ORIGIN, secret: env.SCHEDULER_SECRET });
  },
};
