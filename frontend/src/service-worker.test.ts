// Exercises the built worker (npm run build) with stubbed browser globals; the
// suite skips itself when there is no build output to load.
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

const ORIGIN = 'http://localhost:8090';
const OUTPUT = '.svelte-kit/output/client';
const BUILT = `${OUTPUT}/service-worker.js`;
const SHELL = '<!doctype html><html><body>kairos shell</body></html>';

/** Mirrors the real Cache: relative keys resolve against the worker's scope. */
function key_for(request: Request | string) {
	return new URL(typeof request === 'string' ? request : request.url, ORIGIN).href;
}

class FakeCache {
	store = new Map<string, Response>();

	constructor(private fetcher: (request: Request) => Promise<Response>) {}

	async add(request: Request | string) {
		const response = await this.fetcher(request as Request);

		if (!response.ok) throw new Error(`add failed for ${key_for(request)}`);

		this.store.set(key_for(request), response);
	}

	async put(request: Request | string, response: Response) {
		this.store.set(key_for(request), response);
	}

	async match(request: Request | string) {
		return this.store.get(key_for(request));
	}
}

function load_service_worker() {
	const cache_map = new Map<string, FakeCache>();
	const fetch_stub = vi.fn();

	function open(name: string) {
		if (!cache_map.has(name)) cache_map.set(name, new FakeCache(fetch_stub));

		return cache_map.get(name)!;
	}

	const caches = {
		open,
		async keys() {
			return [...cache_map.keys()];
		},
		async delete(name: string) {
			return cache_map.delete(name);
		},
		async match(request: Request | string) {
			for (const cache of cache_map.values()) {
				const hit = cache.store.get(key_for(request));

				if (hit) return hit;
			}

			return undefined;
		},
	};

	const listeners: Record<string, (event: any) => void> = {};
	const skipped = vi.fn();
	const claimed = vi.fn();
	const location = { origin: ORIGIN, pathname: '/service-worker.js' };

	const self = {
		addEventListener: (type: string, handler: (event: any) => void) => {
			listeners[type] = handler;
		},
		skipWaiting: skipped,
		clients: { claim: claimed },
		location,
	};

	const code = readFileSync(BUILT, 'utf-8');

	new Function(
		'self',
		'caches',
		'fetch',
		'location',
		'Response',
		'Request',
		'URL',
		'setTimeout',
		'clearTimeout',
		code,
	)(self, caches, fetch_stub, location, Response, ScopeRequest, URL, setTimeout, clearTimeout);

	async function dispatch(type: string, event: any = {}) {
		let waited: Promise<unknown> | undefined;

		listeners[type]({ ...event, waitUntil: (promise: Promise<unknown>) => (waited = promise) });

		await waited;
	}

	async function fetch_through(request: Request) {
		let responded: Promise<Response> | undefined;

		listeners['fetch']({
			request,
			respondWith: (response: Promise<Response>) => (responded = response),
		});

		return { intercepted: responded !== undefined, response: responded };
	}

	return {
		cache_map,
		caches,
		listeners,
		skipped,
		claimed,
		fetch_stub,
		dispatch,
		fetch_through,
	};
}

/** undici refuses to build a navigate-mode Request, and the worker only reads these fields. */
function request_for(path: string, mode = 'no-cors') {
	return { url: `${ORIGIN}${path}`, method: 'GET', mode } as unknown as Request;
}

class ScopeRequest extends Request {
	constructor(input: string | Request, init?: RequestInit) {
		super(typeof input === 'string' ? `${ORIGIN}${input}` : input, init);
	}
}

function html(body = SHELL) {
	return new Response(body, {
		status: 200,
		headers: { 'content-type': 'text/html; charset=utf-8' },
	});
}

function asset() {
	return new Response('asset', { status: 200, headers: { 'content-type': 'text/javascript' } });
}

async function serve_anything(request: Request | string) {
	const url = new URL(typeof request === 'string' ? request : request.url, ORIGIN);

	if (url.pathname === '/') return html();
	if (url.pathname.endsWith('.png')) {
		return new Response('png', { status: 200, headers: { 'content-type': 'image/png' } });
	}

	return asset();
}

function cached_paths(sw: ReturnType<typeof load_service_worker>) {
	const [cache] = sw.cache_map.values();

	return [...cache.store.keys()].map((url) => new URL(url).pathname);
}

// The worker is only testable once the frontend has been built.
const build_version = existsSync(`${OUTPUT}/_app/version.json`)
	? JSON.parse(readFileSync(`${OUTPUT}/_app/version.json`, 'utf-8')).version
	: '';

describe.skipIf(!existsSync(BUILT))('service worker', () => {
	it('precaches the build, the shell and static files, but not maps or the sample sound', async () => {
		const sw = load_service_worker();

		sw.fetch_stub.mockImplementation(serve_anything);
		await sw.dispatch('install');

		const paths = cached_paths(sw);

		expect(paths).toContain('/');
		expect(paths.some((path) => path.startsWith('/_app/immutable/'))).toBe(true);
		expect(paths).toContain('/sounds/click.wav');
		expect(paths).toContain('/icons/icon-192.png');
		expect(paths).toContain('/manifest.webmanifest');
		expect(paths).not.toContain('/sounds/test.mp3');
		expect(paths.some((path) => path.endsWith('.map'))).toBe(false);
	});

	it('serves the cached shell for a navigation when the network is gone', async () => {
		const sw = load_service_worker();

		sw.fetch_stub.mockImplementation(serve_anything);
		await sw.dispatch('install');

		sw.fetch_stub.mockRejectedValue(new Error('offline'));

		const { intercepted, response } = await sw.fetch_through(request_for('/vines', 'navigate'));
		const served = await response!;

		expect(intercepted).toBe(true);
		expect(served.status).toBe(200);
		expect(await served.text()).toBe(SHELL);
	});

	it('serves the cached shell for navigations without asking the network', async () => {
		const sw = load_service_worker();

		sw.fetch_stub.mockImplementation(serve_anything);
		await sw.dispatch('install');

		// The shell is replaced together with its assets by a new worker, never on its own.
		sw.fetch_stub.mockClear();

		const { response } = await sw.fetch_through(request_for('/vines', 'navigate'));

		expect(await (await response!).text()).toBe(SHELL);
		expect(sw.fetch_stub).not.toHaveBeenCalled();
	});

	it('explains itself when a navigation cannot be served from cache or network', async () => {
		const sw = load_service_worker();

		sw.fetch_stub.mockRejectedValue(new Error('offline'));

		const { response } = await sw.fetch_through(request_for('/vines', 'navigate'));
		const served = await response!;

		expect(served.status).toBe(503);
		expect(await served.text()).toContain('Kairos is offline');
	});

	it('leaves unrelated same-origin requests alone', async () => {
		const sw = load_service_worker();

		for (const path of ['/favicon.ico', '/robots.txt', '/_app/version.json']) {
			const { intercepted } = await sw.fetch_through(request_for(path));

			expect(intercepted, path).toBe(false);
		}
	});

	it('never intercepts the api, the admin ui or the version file', async () => {
		const sw = load_service_worker();

		for (const path of ['/api/courses/search', '/api/vines/push', '/_/', '/_app/version.json']) {
			const { intercepted } = await sw.fetch_through(request_for(path));

			expect(intercepted, path).toBe(false);
		}
	});

	it('answers precached assets from the cache without touching the network', async () => {
		const sw = load_service_worker();

		sw.fetch_stub.mockImplementation(serve_anything);
		await sw.dispatch('install');

		const cached = cached_paths(sw).find(
			(path) => path.startsWith('/_app/immutable/') && path.endsWith('.js'),
		);

		expect(cached).toBeDefined();

		sw.fetch_stub.mockClear();
		sw.fetch_stub.mockRejectedValue(new Error('offline'));

		const { response } = await sw.fetch_through(request_for(cached!));

		expect((await response!).status).toBe(200);
		expect(sw.fetch_stub).not.toHaveBeenCalled();
	});

	it('drops stale cache versions on activate and claims clients', async () => {
		const sw = load_service_worker();

		sw.fetch_stub.mockImplementation(serve_anything);
		await sw.dispatch('install');
		await sw.caches.open('kairos-stale');

		await sw.dispatch('activate');

		expect([...sw.cache_map.keys()]).toEqual([`kairos-${build_version}`]);
		expect(sw.claimed).toHaveBeenCalled();
	});

	it('activates a waiting worker on SKIP_WAITING', () => {
		const sw = load_service_worker();

		sw.listeners['message']({ data: 'SKIP_WAITING' });

		expect(sw.skipped).toHaveBeenCalled();
	});
});
