/// <reference types="@sveltejs/kit" />
/// <reference lib="webworker" />
import { build, files, version } from '$service-worker';

declare const self: ServiceWorkerGlobalScope;

const CACHE = `kairos-${version}`;
const APP_SHELL = '/';
const DEV = import.meta.env.DEV;

// Never intercepted: the PocketBase API, its admin UI, and the build version file the
// update checker reads. A cached version file would hide new deployments.
const NETWORK_ONLY = ['/api/', '/_/', '/_app/version.json'];

// Cached on first use rather than up front: stable paths that survive a build.
const RUNTIME_CACHED = ['/sounds/', '/icons/'];

// Large and never requested at runtime: source maps and the leftover sample sound.
const SKIP = [/\.map$/, /\/sounds\/test\.mp3$/];

const PRECACHE = new Set([...build, ...files.filter((file) => !SKIP.some((re) => re.test(file)))]);

self.addEventListener('install', (event) => {
	if (DEV) {
		// A worker registered against the dev server would cache Vite's module URLs and
		// break it, so drop everything and remove itself.
		event.waitUntil(self.skipWaiting());
		return;
	}

	event.waitUntil(
		(async () => {
			const cache = await caches.open(CACHE);

			await Promise.all(
				[APP_SHELL, ...PRECACHE].map(async (path) => {
					try {
						await cache.add(new Request(path, { cache: 'reload' }));
					} catch {
						// A single unavailable asset must not abort the install.
					}
				}),
			);
		})(),
	);
});

self.addEventListener('activate', (event) => {
	event.waitUntil(
		(async () => {
			const stale = (await caches.keys()).filter(
				(key) => key.startsWith('kairos-') && key !== CACHE,
			);

			await Promise.all(stale.map((key) => caches.delete(key)));

			if (DEV) {
				await self.registration.unregister();
				return;
			}

			await self.clients.claim();
		})(),
	);
});

self.addEventListener('message', (event) => {
	if (event.data === 'SKIP_WAITING') {
		self.skipWaiting();
	}
});

self.addEventListener('fetch', (event) => {
	const request = event.request;

	if (DEV || request.method !== 'GET') return;

	const url = new URL(request.url);

	if (url.origin !== self.location.origin) return;
	if (NETWORK_ONLY.some((prefix) => url.pathname.startsWith(prefix))) return;

	if (request.mode === 'navigate') {
		event.respondWith(app_shell(request));
	} else if (
		PRECACHE.has(url.pathname) ||
		RUNTIME_CACHED.some((prefix) => url.pathname.startsWith(prefix))
	) {
		event.respondWith(cached(request));
	}
});

/**
 * Answers navigations from the cached shell. The shell is never refreshed here on
 * purpose: it is only replaced together with the hashed assets it references, when a
 * new worker takes over. Serving fresh HTML against an older cache would give a page
 * that references bundles the cache does not hold.
 */
async function app_shell(request: Request): Promise<Response> {
	const shell = await caches.match(APP_SHELL);

	if (shell) return shell;

	try {
		return await fetch(request);
	} catch {
		return offline_notice();
	}
}

async function cached(request: Request): Promise<Response> {
	const hit = await caches.match(request);

	if (hit) return hit;

	const response = await fetch(request);

	if (response.ok && !response.headers.get('content-type')?.includes('text/html')) {
		const cache = await caches.open(CACHE);

		await cache.put(request, response.clone());
	}

	return response;
}

function offline_notice(): Response {
	const html = `<!doctype html>
<html lang="en">
	<head>
		<meta charset="utf-8" />
		<meta name="viewport" content="width=device-width, initial-scale=1" />
		<title>Kairos</title>
		<style>
			body { margin: 0; min-height: 100dvh; display: grid; place-content: center; gap: 1rem;
				font-family: system-ui, sans-serif; text-align: center; padding: 2rem; background: #1c1917; color: #f5f5f4; }
			p { max-width: 24rem; line-height: 1.5; opacity: 0.8; }
			button { font: inherit; padding: 0.5rem 1rem; border-radius: 0.5rem; border: 0; cursor: pointer; }
		</style>
	</head>
	<body>
		<h1>Kairos is offline</h1>
		<p>This page has not been saved for offline use yet. Reconnect to the server, then reload.</p>
		<button onclick="location.reload()">Reload</button>
	</body>
</html>`;

	return new Response(html, {
		status: 503,
		headers: { 'content-type': 'text/html; charset=utf-8' },
	});
}
