import { browser, dev } from '$app/environment';
import { updated } from '$app/state';

export type UpdateReason = 'deployment' | 'server';

/**
 * Set when the app knows its bundle is out of date: either a newer deployment was
 * published (`deployment`), or the backend rejected a request because the client
 * version no longer matches (`server`).
 */
export const update_state = $state<{
	required: boolean;
	reason: UpdateReason;
	page_version: string | null;
	server_version: string | null;
	reload_attempted: boolean;
}>({
	required: false,
	reason: 'deployment',
	page_version: null,
	server_version: null,
	reload_attempted: false,
});

const RELOAD_MARKER = 'kairos-update-reload';

function marker_value(page_version: string | null): string {
	return page_version ?? __KAIROS_VERSION__;
}

function read_marker(): string | null {
	try {
		return sessionStorage.getItem(RELOAD_MARKER);
	} catch {
		return null;
	}
}

let registration: ServiceWorkerRegistration | null = null;
let started = false;
let applying = false;

export function mark_update_required(
	reason: UpdateReason = 'deployment',
	versions: { page?: string | null; server?: string | null } = {},
) {
	update_state.reason = reason;
	update_state.required = true;
	update_state.page_version = versions.page ?? null;
	update_state.server_version = versions.server ?? null;

	// A mismatch that survives a reload is a build problem, not a stale tab, and the
	// notice has to become dismissable so the app stays usable.
	update_state.reload_attempted =
		reason === 'server' && read_marker() === marker_value(update_state.page_version);
}

export async function init_updates(): Promise<void> {
	if (!browser || started) return;

	started = true;

	window.addEventListener('online', recheck);
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'visible') recheck();
	});

	// The dev server must never be served by a service worker.
	if (dev || !('serviceWorker' in navigator)) return;

	navigator.serviceWorker.addEventListener('controllerchange', () => {
		if (applying) location.reload();
	});

	// The built worker is a single self-contained script, so it is registered as a
	// classic worker: module workers are newer and not supported everywhere.
	registration = await navigator.serviceWorker
		.register('/service-worker.js', { updateViaCache: 'none' })
		.catch(() => null);

	// Catch a bundle that is already stale on this load, without waiting for the poll.
	recheck();
}

/**
 * Reloads onto the new bundle. A waiting worker has to hand over first, which triggers
 * `controllerchange` and the reload from there. When nothing is waiting yet the browser
 * is asked for a fresh copy, because reloading on its own would serve the same shell.
 */
export async function apply_update(): Promise<void> {
	if (!browser) return;

	applying = true;

	try {
		sessionStorage.setItem(RELOAD_MARKER, marker_value(update_state.page_version));
	} catch {
		// Storage can be unavailable; the reload still happens.
	}

	const active = registration ?? (await navigator.serviceWorker?.getRegistration());
	const waiting = active ? await wait_for_waiting(active, 5000) : null;

	if (waiting?.state === 'installed') {
		waiting.postMessage('SKIP_WAITING');
		setTimeout(() => location.reload(), 3000);
	} else {
		location.reload();
	}
}

function recheck() {
	void updated.check();
}

/** Forces a check for a new worker and resolves once one is installed and waiting. */
async function wait_for_waiting(
	active: ServiceWorkerRegistration,
	timeout: number,
): Promise<ServiceWorker | null> {
	try {
		await active.update();
	} catch {
		// Offline: nothing new to install.
	}

	if (active.waiting) return active.waiting;

	const installing = active.installing;

	if (!installing) return null;

	return new Promise((resolve) => {
		const finish = (value: ServiceWorker | null) => {
			clearTimeout(timer);
			resolve(value);
		};

		const timer = setTimeout(() => finish(null), timeout);

		installing.addEventListener('statechange', () => {
			if (installing.state === 'installed') finish(active.waiting ?? installing);
			else if (installing.state === 'redundant') finish(null);
		});
	});
}
