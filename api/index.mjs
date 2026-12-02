let appPromise;

async function getApp() {
  if (!appPromise) {
    appPromise = (async () => {
      const [{ createApp }, { assertSupabaseConfigured }] = await Promise.all([
        import('../server/dist/app.js'),
        import('../server/dist/config/env.js'),
      ]);
      assertSupabaseConfigured();
      return createApp();
    })();
  }
  return appPromise;
}

export default async function handler(req, res) {
  try {
    const app = await getApp();
    return app(req, res);
  } catch (err) {
    appPromise = undefined;
    console.error('[Vercel API Error]', err);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        error: err instanceof Error ? err.message : 'Server initialization failed',
      })
    );
  }
}
