// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from 'vitest';

const offline_toasts: string[] = [];
const opened_modals: unknown[] = [];

vi.mock('$app/environment', () => ({ browser: true, building: false, dev: false, version: 'x' }));
vi.mock('$app/paths', () => ({
	base: '',
	assets: '',
	resolve: (path: string) => `http://127.0.0.1:9${path}`,
}));
vi.mock('$lib/toasts', () => ({
	push_toast: (type: string, message: { header?: string; text?: string }) => {
		offline_toasts.push(`${type}: ${message.header} / ${message.text}`);
	},
}));
vi.mock('svelte-modals', () => ({
	modals: { open: (component: unknown) => opened_modals.push(component) },
}));
vi.mock('$lib/updates.svelte', () => ({ mark_update_required: vi.fn() }));
vi.mock('./login-register.svelte', () => ({ default: {} }));

function token(hours: number) {
	const part = (payload: object) => Buffer.from(JSON.stringify(payload)).toString('base64url');
	return `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ exp: Math.floor(Date.now() / 1000) + hours * 3600 })}.sig`;
}

describe('offline boot with a stored session', () => {
	beforeAll(() => {
		window.localStorage.setItem(
			'pocketbase_auth',
			JSON.stringify({
				token: token(24),
				record: {
					id: 'u1',
					email: 'a@b.c',
					surname: 'Quinten',
					collectionId: 'users',
					collectionName: 'users',
				},
			}),
		);
	});

	it('keeps the persisted session when the refresh cannot reach the backend', async () => {
		const { client } = await import('./index');

		expect(client).toBeTruthy();
		expect(client!.authStore.token.length).toBeGreaterThan(0);
		expect(client!.authStore.record?.id).toBe('u1');
		expect(client!.authStore.isValid).toBe(true);
		expect(offline_toasts).toEqual([]);
		expect(opened_modals).toEqual([]);
		expect(window.localStorage.getItem('pocketbase_auth')).toContain('u1');
	});

	it('treats a stopped backend as offline even when the browser is online', async () => {
		const { probe_server } = await import('./index');
		const { network_state } = await import('$lib/network.svelte');

		expect(navigator.onLine).toBe(true);

		await probe_server();

		expect(network_state.online).toBe(true);
		expect(network_state.server_reachable).toBe(false);
	});

	it('lifts the restrictions again once the backend answers', async () => {
		const { client, probe_server } = await import('./index');
		const { network_state, offline } = await import('$lib/network.svelte');

		await probe_server();

		expect(offline()).toBe(true);

		const spy = vi
			.spyOn(client!.health, 'check')
			.mockResolvedValue({ code: 200, message: 'API is healthy.', data: {} } as never);

		await probe_server();

		expect(network_state.server_reachable).toBe(true);
		expect(offline()).toBe(false);

		spy.mockRestore();
	});
});
