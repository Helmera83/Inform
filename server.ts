import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {fetchAndParseRssFeed, generateCoverSpec, lookupOgImage} from './lib/rssCore';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

app.use(express.json({limit: '1mb'}));

// --- API Routes ---

app.get('/api/health', (_req, res) => {
  res.json({ok: true});
});

app.get('/api/rss', async (req, res) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  if (!rawUrl) {
    res.status(400).json({error: 'Missing feed url parameter.'});
    return;
  }

  try {
    const feed = await fetchAndParseRssFeed(rawUrl);
    res.json(feed);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to fetch RSS feed.';
    res.status(502).json({error: message});
  }
});

app.get('/api/og-image', async (req, res) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  if (!rawUrl) {
    res.status(400).json({error: 'Missing url parameter.'});
    return;
  }

  try {
    const imageUrl = await lookupOgImage(rawUrl);
    res.json({imageUrl});
  } catch {
    res.json({imageUrl: null});
  }
});

app.post('/api/generate-cover', async (req, res) => {
  const title = typeof req.body?.title === 'string' ? req.body.title : '';
  const excerpt = typeof req.body?.excerpt === 'string' ? req.body.excerpt : '';
  const category = typeof req.body?.category === 'string' ? req.body.category : 'Editorial';

  const result = await generateCoverSpec({title, excerpt, category});
  res.status(result.status).json(result.body);
});

// --- Vite Middleware / Static Serving ---

async function start() {
  if (!isProduction) {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });

    // Vite 8 still injects /@vite/client with a fallback WebSocket port (24678)
    // in middlewareMode even when hmr/ws are false. Neutralize the WS transport
    // client-side while preserving updateStyle/removeStyle/createHotContext exports.
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result?.code) {
          next();
          return;
        }
        const patched = result.code
          .replace(
            'transport.connect(createHMRHandler(handleMessage));',
            '/* HMR WebSocket disabled in middleware mode */'
          )
          .replace(
            'setupForwardConsoleHandler(transport, forwardConsole);',
            '/* Forward console disabled in middleware mode */'
          )
          .replace(
            'else throw new SendBeforeConnectError("send was called before connect");',
            'else return;'
          )
          .replace('wsTransport.send(data);', '/* HMR WebSocket disabled */');
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.send(patched);
      } catch (err) {
        next(err);
      }
    });

    app.get('/dev-sw.js', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(
        `self.addEventListener('install',()=>self.skipWaiting());` +
          `self.addEventListener('activate',(e)=>e.waitUntil(` +
          `caches.keys().then((ks)=>Promise.all(ks.filter((k)=>k.startsWith('workbox-')).map((k)=>caches.delete(k))))` +
          `.then(()=>self.registration.unregister())));`
      );
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname);
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Folio server listening on http://localhost:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
