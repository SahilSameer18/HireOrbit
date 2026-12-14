import { triggerTick } from '../scheduler/trigger.mjs';

// Load server/.env with Node's --env-file flag; credentials never enter command arguments or logs.
try {
  const local = process.argv.includes('--local');
  const apiOrigin = process.env.API_ORIGIN || (local ? `http://127.0.0.1:${process.env.PORT || 3000}` : '');
  const result = await triggerTick({ apiOrigin, secret: process.env.SCHEDULER_SECRET, allowLocalHttp: local });
  console.log(JSON.stringify(result));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
