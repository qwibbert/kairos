import { RxReplicationState, replicateRxCollection } from 'rxdb/plugins/replication';
import { Subject } from 'rxjs';
import { VineError } from 'src/vines/errors';
import { Vine } from 'src/vines/vine';

import { client } from '../../lib/pocketbase/';
import { subscribe_realtime } from '../../lib/pocketbase/realtime';
import { db } from '../db';
import { VineType } from '../vines/define';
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
						if (
							err.status == 424 &&
							err.response.message == 'The course relation was not found in the upstream database.'
						) {
							const affected_vine = change_rows.findLast(
								(v) => v.newDocumentState.id == err.entity_id,
							);

							// This error implies that the user tried to link a course that has been deleted from upstream.
							// We should inform the user and reset the affected vine to a task type

							const db_vine = await Vine.getVine(err.entity_id);

							if (db_vine instanceof VineError) {
								// TODO: error handling
							} else {
								await db_vine.update({
									type: VineType.Task,
									course_id: undefined,
									course_code: undefined,
									course_instructor: undefined,
									course_title: undefined,
									course_weight: undefined,
								});
							}

							// Remove the problematic record from the change rows
							const fixed_change_rows = change_rows.filter(
								(row) =>
									row.newDocumentState.id != affected_vine?.newDocumentState.id &&
									row.newDocumentState.course_id,
							);

							const raw_response = await client?.send('/api/vines/push', {
								method: 'POST',
								headers: {
									Accept: 'application/json',
									'Content-Type': 'application/json',
									Version: __KAIROS_VERSION__,
								},
								body: { fixed_change_rows },
							});

							return raw_response;
						} else if (
							err.status == 424 &&
							err.response.message == 'The parent relation was not found in the upstream database.'
						) {
							const affected_vine = change_rows.findLast(
								(v) => v.newDocumentState.id == err.response.context.entity_id,
							);

							async function try_upload(parent_id: string) {
								// Check if the parent exists in the local database
								const local = await Vine.getVine(parent_id);

								if (local instanceof VineError) {
								} else {
									// Try to upload the parent to upstream
									try {
										await client
											.collection('vines')
											.create({ ...local.doc!.toJSON(), user: client?.authStore.record?.id });
									} catch (err_) {
										if (err_.code == 404) {
											// Recursive parent uploading
											await try_upload(local.doc!.parent_id!);
										}
									}
								}
							}

							await try_upload(affected_vine!.newDocumentState.parent_id!);

							try {
								const raw_response = await client.send('/api/vines/push', {
									method: 'POST',
									headers: {
										Accept: 'application/json',
										'Content-Type': 'application/json',
										Version: __KAIROS_VERSION__,
									},
									body: { change_rows },
								});

								return raw_response;
							} catch {
								// Trying to upload the parents did not work, remove the parent relation and inform the user
								const db_vine = await Vine.getVine(err.entity_id);

								if (db_vine instanceof VineError) {
									// TODO: error handling
								} else {
									await db_vine.update({
										parent_id: '',
									});
								}

								// Remove the problematic record from the change rows
								const fixed_change_rows = change_rows.filter(
									(row) => row.newDocumentState.id != affected_vine?.newDocumentState.id,
								);

								const raw_response = await client?.send('/api/vines/push', {
									method: 'POST',
									headers: {
										Accept: 'application/json',
										'Content-Type': 'application/json',
										Version: __KAIROS_VERSION__,
									},
									body: { fixed_change_rows },
								});

								return raw_response;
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
