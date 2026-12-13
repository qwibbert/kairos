// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/environment', () => ({ browser: true, building: false, dev: true, version: 'test' }));
vi.mock('$app/state', () => ({ updated: { current: false, check: async () => false } }));

const MARKER = 'kairos-update-reload';

describe('update notice state', () => {
	beforeEach(async () => {
		window.sessionStorage.clear();

		const { update_state } = await import('$lib/updates.svelte');

		update_state.required = false;
		update_state.reason = 'deployment';
		update_state.page_version = null;
		update_state.server_version = null;
		update_state.reload_attempted = false;
	});

	it('records both versions from a version-mismatch rejection', async () => {
		const { mark_update_required, update_state } = await import('$lib/updates.svelte');

		mark_update_required('server', { page: '0.10.0', server: '0.10.1' });

		expect(update_state.required).toBe(true);
		expect(update_state.reason).toBe('server');
		expect(update_state.page_version).toBe('0.10.0');
		expect(update_state.server_version).toBe('0.10.1');
		expect(update_state.reload_attempted).toBe(false);
	});

	it('stands its ground while a reload has not been tried yet', async () => {
		const { mark_update_required, update_state } = await import('$lib/updates.svelte');

		mark_update_required('server', { page: '0.10.0', server: '0.10.1' });

		// Nothing was reloaded for this page version, so there is no evidence yet that
		// reloading is pointless.
		expect(update_state.reload_attempted).toBe(false);
	});

	it('reports that reloading did not help when the same page version comes back', async () => {
		const { mark_update_required, update_state } = await import('$lib/updates.svelte');

		window.sessionStorage.setItem(MARKER, '0.10.0');
		mark_update_required('server', { page: '0.10.0', server: '0.10.1' });

		expect(update_state.reload_attempted).toBe(true);
	});

	it('does not carry an old reload attempt onto a new page version', async () => {
		const { mark_update_required, update_state } = await import('$lib/updates.svelte');

		window.sessionStorage.setItem(MARKER, '0.10.0');
		mark_update_required('server', { page: '0.10.1', server: '0.10.0' });

		expect(update_state.reload_attempted).toBe(false);
	});

	it('never marks a deployment notice as a failed reload', async () => {
		const { mark_update_required, update_state } = await import('$lib/updates.svelte');

		window.sessionStorage.setItem(MARKER, '0.10.0');
		mark_update_required('deployment');

		expect(update_state.reason).toBe('deployment');
		expect(update_state.reload_attempted).toBe(false);
	});
});
