import { applicationDefault, deleteApp, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

export const FIREBASE_PROJECT = 'zertainity-staging';

export async function withStagingAuth(run) {
  if (process.env.FIREBASE_AUTH_EMULATOR_HOST) {
    throw new Error('The staging smoke test requires live Firebase Auth');
  }
  const app = initializeApp({
    projectId: FIREBASE_PROJECT,
    credential: applicationDefault(),
  }, 'zertainity-staging-smoke');
  try {
    return await run(getAuth(app));
  } finally {
    await deleteApp(app);
  }
}
