import { RxReplicationState, replicateRxCollection } from 'rxdb/plugins/replication';
import { Subject } from 'rxjs';

import { client } from '../../lib/pocketbase/';
import { subscribe_realtime } from '../../lib/pocketbase/realtime';
import { db } from '../db';
import type { SessionDocType } from './define.svelte';

export let sessions_sync_state: RxReplicationState<SessionDocType, unknown> | null = null;

/**
 * Whether session replication should be suspended. Kept apart from the replication state
 * because `db.ts` creates that state 10 ms after the first render, so a suspend asked for
 * during resume-on-load would otherwise land on a null state and be lost, leaving the
 * resumed session pushing once per write.
 */
let sync_suspended = false;

const sessions_stream$ = new Subject();

function setup_sessions_subscription() {
	subscribe_realtime(
		client?.authStore.record?.id + '_sessions',
		({ event: e }) => {
			sessions_stream$.next({
				documents: e.documents,
				checkpoint: e.checkpoint,
			});
		},
		{
			headers: { Version: __KAIROS_VERSION__ },
			on_resync: () => sessions_stream$.next('RESYNC'),
		},
	);
}

/**
 * Suspends session replication while a session is ticking, because every tick writes
 * the elapsed time and would otherwise be pushed to the server once per second.
 */
export async function suspend_sessions_sync(): Promise<void> {
	sync_suspended = true;

	await sessions_sync_state?.pause();
}

/**
 * Resumes session replication. Does nothing while nobody is signed in, since there is
 * no user to replicate to.
 */
export async function resume_sessions_sync(): Promise<void> {
	sync_suspended = false;

	if (client?.authStore.isValid && client.authStore.record?.id) {
		await sessions_sync_state?.start();
	}
}

export async function setup_sessions_sync() {
	sessions_sync_state = replicateRxCollection({
		collection: db.sessions,
		replicationIdentifier: 'sessions-sync',
		autoStart: false,
		push: {
			async handler(change_rows) {
				if (change_rows.length > 0) {
					try {
						const raw_response = await client.send('/api/sessions/push', {
							method: 'POST',
							headers: {
								Accept: 'application/json',
								'Content-Type': 'application/json',
								Version: __KAIROS_VERSION__,
							},
							body: { change_rows },
						});

						return raw_response;
					} catch (err) {
						if (err.status == 424) {
							const entity_id = err.response?.context?.entity_id;
							const affected = change_rows.findLast(
								(v) => v.newDocumentState.id == entity_id,
							);

							if (affected) {
								const session_id = affected.newDocumentState.id;
								const local_doc = await db.sessions.findOne(session_id).exec();

								if (
									err.response?.message ==
									'The course relation was not found in the upstream database.'
								) {
									// The session's vine_course references a course that was
									// deleted upstream. Clear the reference locally and retry
									// without it, so the session itself is preserved.
									if (local_doc) {
										await local_doc.incrementalModify((s) => {
											s.vine_course = undefined;
											s.updated_at = new Date().toISOString().replace('T', ' ');
											return s;
										});
									}

									const fixed_change_rows = change_rows.map((row) => {
										if (row.newDocumentState.id != session_id) return row;
										const state = { ...row.newDocumentState };
										delete state.vine_course;
										return { ...row, newDocumentState: state };
									});

									return await client.send('/api/sessions/push', {
										method: 'POST',
										headers: {
											Accept: 'application/json',
											'Content-Type': 'application/json',
											Version: __KAIROS_VERSION__,
										},
										body: { change_rows: fixed_change_rows },
									});
								} else if (
									err.response?.message ==
									'The parent relation was not found in the upstream database.'
								) {
									// The session's vine_id references a vine that does not
									// exist upstream. Clear the vine reference locally and
									// retry without it, so the session itself is preserved.
									if (local_doc) {
										await local_doc.incrementalModify((s) => {
											s.vine_id = undefined;
											s.vine_title = undefined;
											s.vine_type = undefined;
											s.vine_course = undefined;
											s.updated_at = new Date().toISOString().replace('T', ' ');
											return s;
										});
									}

									const fixed_change_rows = change_rows.map((row) => {
										if (row.newDocumentState.id != session_id) return row;
										const state = { ...row.newDocumentState };
										delete state.vine_id;
										delete state.vine_title;
										delete state.vine_type;
										delete state.vine_course;
										return { ...row, newDocumentState: state };
									});

									return await client.send('/api/sessions/push', {
										method: 'POST',
										headers: {
											Accept: 'application/json',
											'Content-Type': 'application/json',
											Version: __KAIROS_VERSION__,
										},
										body: { change_rows: fixed_change_rows },
									});
								}
							}
						}

						throw err;
					}
				} else {
					return [];
				}
			},
		},
		pull: {
			async handler(checkpoint_or_null: SessionDocType, batch_size: number) {
				const updated_at = new Date(checkpoint_or_null?.updated_at ?? 0).getTime();
				const id = checkpoint_or_null ? checkpoint_or_null.id : '';

				const response = await client?.send('/api/sessions/pull', {
					query: { updated_at, batch_size, id },
					headers: { Version: __KAIROS_VERSION__ },
				});

				return {
					documents: response.documents,
					checkpoint: response.checkpoint,
				};
			},
			stream$: sessions_stream$.asObservable(),
		},
	});

	sessions_sync_state.error$.subscribe((err) => console.error(err));

	if (client?.authStore.isValid && client.authStore.record?.id) {
		setup_sessions_subscription();

		// A session that was active when the page loaded suspends replication before this
		// point, while there is no state to suspend yet.
		if (!sync_suspended) {
			await sessions_sync_state?.start();
		}
	}

	client?.authStore.onChange(async (token) => {
		if (token) {
			setup_sessions_subscription();

			if (!sync_suspended) {
				await sessions_sync_state?.start();
			}
		} else {
			await sessions_sync_state?.pause();
		}
	});
}
