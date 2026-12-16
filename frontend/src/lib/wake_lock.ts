import type { AppState } from './context';

export type WakeLockResult = 'held' | 'unsupported' | 'failed';

/**
 * Asks the platform for a screen wake lock and keeps `app_state.wake_lock` honest.
 *
 * The browser drops the lock as soon as the page is hidden, without touching our
 * reference to it. The sentinel is therefore discarded on its own `release` event:
 * acquisition is skipped while `app_state.wake_lock` is set, so a stale reference would
 * mean no wake lock is ever asked for again during that session.
 */
export async function request_wake_lock(app_state: AppState): Promise<WakeLockResult> {
	if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return 'unsupported';
	if (app_state.wake_lock) return 'held';

	const wake_lock = navigator.wakeLock;

	try {
		const lock = await wake_lock.request('screen');

		lock.addEventListener('release', () => {
			if (app_state.wake_lock === lock) app_state.wake_lock = null;
		});

		app_state.wake_lock = lock;

		return 'held';
	} catch {
		return 'failed';
	}
}

export async function release_wake_lock(app_state: AppState): Promise<void> {
	const lock = app_state.wake_lock;
	if (!lock) return;

	app_state.wake_lock = null;

	await lock.release();
}

/**
 * Re-acquires the wake lock when the page becomes visible again, since a lock can only be
 * requested while the document is visible and the platform drops it while it is not.
 */
export function watch_wake_lock(app_state: AppState): void {
	document.addEventListener('visibilitychange', async () => {
		if (document.visibilityState !== 'visible') return;
		if (!app_state.timer_interval) return;

		await request_wake_lock(app_state);
	});
}
