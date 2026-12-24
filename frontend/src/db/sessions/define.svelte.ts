/* eslint-disable svelte/prefer-svelte-reactivity */
import { DateTime } from 'luxon';
import {
	type ExtractDocumentTypeFromTypedRxJsonSchema,
	type RxCollection,
	type RxDocument,
	type RxJsonSchema,
	toTypedRxJsonSchema,
} from 'rxdb';
import { to_db_timestamp } from 'src/lib/time';
import { Settings } from 'src/settings/settings.svelte';
import type { VineTreeNode } from 'src/vines/vine-tree.svelte';

import { db, kairos_state } from '../db';
import type { VinesDocument } from '../vines/define';
import { resume_sessions_sync, suspend_sessions_sync } from './client';
import { SessionError, SessionErrorFactory, SessionErrorType } from './errors';

export const session_schema_literal = {
	version: 2,
	title: 'session',
	keyCompression: false,
	primaryKey: 'id',
	type: 'object',
	properties: {
		id: {
			type: 'string',
			maxLength: 100,
		},
		date_finished: {
			type: 'number',
			minimum: 0,
		},
		pauses: {
			type: 'array',
			items: {
				type: 'object',
				properties: {
					timestamp: {
						type: 'string',
						format: 'date-time',
					},
					duration: {
						type: 'number',
						minimum: 0,
					},
				},
			},
		},
		paused_at: {
			type: 'number',
			minimum: 0,
		},
		time_end: {
			type: 'number',
		},
		time_target: {
			type: 'number',
			minimum: 0,
		},
		time_elapsed: {
			type: 'object',
		},
		status: {
			type: 'string',
			maxLength: 100,
		},
		created_at: {
			type: 'string',
			format: 'date-time',
			maxLength: 100,
		},
		updated_at: {
			type: 'string',
			format: 'date-time',
			maxLength: 100,
		},
		pomo_type: {
			type: 'string',
			maxLength: 100,
		},
		cycle: {
			type: 'number',
			minimum: 0,
		},
		active_tab: {
			type: 'string',
		},
		vine_id: {
			type: 'string',
		},
		vine_title: {
			type: 'string',
		},
		vine_type: {
			type: 'string',
		},
		vine_course: {
			type: 'string',
		},
		goal: {
			type: 'string',
		},
		locked_by: {
			type: 'string',
		},
	},
	required: ['id', 'time_target', 'status', 'created_at', 'pomo_type', 'cycle'],
	indexes: ['status', 'pomo_type', 'created_at'],
} as const;

const schema_typed = toTypedRxJsonSchema(session_schema_literal);

export type SessionDocType = ExtractDocumentTypeFromTypedRxJsonSchema<typeof schema_typed>;

export const session_schema: RxJsonSchema<SessionDocType> = session_schema_literal;

export type SessionDocMethods = {
	start: () => Promise<SessionDocument>;
	pause: () => Promise<SessionDocument>;
	skip: (override_type?: PomoType, vine?: VineTreeNode) => Promise<SessionDocument | null>;
	next: (override_type?: PomoType, vine?: VineTreeNode) => Promise<SessionDocument | null>;
	get_time_elapsed: () => number;
	get_remaining_seconds: (now?: number) => number;
	upload: () => Promise<void>;
};

export type SessionDocument = RxDocument<SessionDocType, SessionDocMethods>;

export type SessionCollectionMethods = {
	/** Creates a new session with the provided options
	 * @throws An instance of {@link SessionError}
	 */
	new: (opts: SessionNewOpts) => Promise<SessionDocument | null>;
	/**
	 * Get the last created session with an active state
	 */
	get_active: () => Promise<SessionDocument | null>;
	/**
	 * Get the last session with a resumable state
	 */
	get_last_resumable: () => Promise<SessionDocument | null>;
};

export type SessionCollection = RxCollection<
	SessionDocType,
	SessionDocMethods,
	SessionCollectionMethods
>;

export type SessionNewOpts = {
	time_target: number;
	pomo_type: PomoType;
	cycle: number;
	vine?: VineTreeNode;
};

type TimerInterval = string;

export enum PomoType {
	Pomo = 'POMO',
	ShortBreak = 'SHORT_BREAK',
	LongBreak = 'LONG_BREAK',
}

export enum SessionStatus {
	Active = 'ACTIVE',
	Paused = 'PAUSED',
	Ready = 'READY',
	Inactive = 'INACTIVE',
	Skipped = 'SKIPPED',
	Interrupted = 'INTERRUPTED',
}

export interface Pauses {
	timestamp: Date;
	duration: number;
}

export const session_doc_methods: SessionDocMethods = {
	start: async function (this: SessionDocument): Promise<SessionDocument> {
		if (
			this.status == SessionStatus.Ready ||
			this.status == SessionStatus.Active ||
			this.status == SessionStatus.Skipped
		) {
			throw SessionErrorFactory.invalid_state(
				'session has a non-resumeable state',
				'session.start',
				this.id,
				{ status: this.status },
			);
		}

		if (this.time_target <= 0) {
			throw SessionErrorFactory.invalid_time(
				`Tried to start a session with a target time ${this.time_target == 0 ? 'equal to' : 'less than'} zero (${this.time_target})`,
				'session.start',
				this.id,
				{ time_target: this.time_target },
			);
		}

		await suspend_sessions_sync();

		if (this.status == SessionStatus.Paused) {
			if (this.paused_at) {
				const paused_at = this.paused_at;
				const duration = pause_duration_seconds(paused_at);

				return await this.incrementalModify((s) => {
					s.status = SessionStatus.Active;

					s.pauses = [
						...(s.pauses ?? []),
						{
							timestamp: new Date(paused_at).toISOString().replace('T', ' '),
							duration,
						},
					];
					s.updated_at = new Date().toISOString().replace('T', ' ');
					s.time_end = Date.now() + (this.time_target - this.get_time_elapsed()) * 1000;
					return s;
				});
			} else {
				throw SessionErrorFactory.invalid_pause('session.start', this.id, {
					paused_at: this.paused_at,
				});
			}
		} else if (this.status == SessionStatus.Interrupted) {
			return await this.incrementalUpdate({
				$set: {
					status: SessionStatus.Active,
					updated_at: new Date().toISOString().replace('T', ' '),
					time_end: Date.now() + (this.time_target - this.get_time_elapsed()) * 1000,
				},
			});
		} else {
			return await this.incrementalUpdate({
				$set: {
					status: SessionStatus.Active,
					updated_at: new Date().toISOString().replace('T', ' '),
					time_end: Date.now() + this.time_target * 1000,
				},
			});
		}
	},
	pause: async function (this: SessionDocument): Promise<SessionDocument> {
		// Read from the newest revision: the page's handle can be behind on writes
		// made from outside the timer (travel buttons, sync pulls), and pausing
		// against a stale `time_end` would record the wrong elapsed time.
		const latest = this.getLatest();

		if (latest.status != SessionStatus.Active) {
			throw SessionErrorFactory.invalid_state(
				'tried to pause an non-active session',
				'session.start',
				latest.id,
				{ status: latest.status },
			);
		}

		await resume_sessions_sync();

		// Calculate remaining time based on actual time, not tick count
		const remaining_ms = Math.max(0, (latest.time_end ?? 0) - Date.now());
		// Round elapsed to the nearest second; deriving it from ceiled remaining
		// time would under-count by up to a full second.
		const elapsed_seconds = Math.min(
			latest.time_target,
			Math.max(0, Math.round(latest.time_target - remaining_ms / 1000)),
		);

		const time_elapsed = attribute_elapsed(
			latest.time_elapsed as Record<string, number>,
			elapsed_seconds,
		);

		return await latest.incrementalUpdate({
			$set: {
				status: SessionStatus.Paused,
				time_elapsed,
				paused_at: Date.now(),
				updated_at: new Date().toISOString().replace('T', ' '),
			},
		});
	},
	skip: async function (
		this: SessionDocument,
		override_type?: PomoType,
		vine?: VineTreeNode,
	): Promise<SessionDocument | null> {
		// Read from the newest revision: the page's handle can be behind on writes
		// made from outside the timer (travel buttons, sync pulls), and skipping
		// against a stale `time_end` would record the wrong elapsed time.
		const latest = this.getLatest();

		if (latest.status == SessionStatus.Ready) {
			throw SessionErrorFactory.invalid_state(
				'cannot skip an already finished session',
				'session.skip',
				latest.id,
				{ status: latest.status },
			);
		}

		await resume_sessions_sync();

		let updated: SessionDocument;

		if (latest.status == SessionStatus.Paused && latest.paused_at) {
			const paused_at = latest.paused_at;

			updated = await latest.incrementalModify((s) => {
				s.pauses?.push({
					timestamp: new Date(paused_at).toISOString().replace('T', ' '),
					duration: pause_duration_seconds(paused_at),
				});
				s.status = SessionStatus.Skipped;
				s.updated_at = new Date().toISOString().replace('T', ' ');
				return s;
			});
		} else {
			// Calculate remaining time based on actual time, not tick count
			const remaining_ms = Math.max(0, (latest.time_end ?? 0) - Date.now());
			// Round elapsed to the nearest second; deriving it from ceiled
			// remaining time would under-count by up to a full second.
			const elapsed_seconds = Math.min(
				latest.time_target,
				Math.max(0, Math.round(latest.time_target - remaining_ms / 1000)),
			);

			const time_elapsed = attribute_elapsed(
				latest.time_elapsed as Record<string, number>,
				elapsed_seconds,
			);

			updated = await latest.incrementalModify((s) => {
				s.status = SessionStatus.Skipped;
				s.time_elapsed = time_elapsed;
				// An active session was never paused, so it must not carry a
				// paused_at timestamp. Clear any stale value left behind by a
				// previous pause/resume cycle.
				s.paused_at = undefined;
				s.updated_at = new Date().toISOString().replace('T', ' ');
				return s;
			});
		}

		return await updated.next(override_type, vine);
	},
	next: async function (
		this: SessionDocument,
		override_type?: PomoType,
		vine?: VineTreeNode,
	): Promise<SessionDocument | null> {
		// Determine what the next session type should be
		const next_type = override_type ?? get_next_session_type(this.pomo_type, this.cycle);

		// Get time and cycle for the next session
		const { time, cycle } = await get_session_config(next_type, this.cycle);

		// Create the next session
		return await this.collection.new({
			time_target: time,
			pomo_type: next_type,
			cycle,
			vine,
		} as SessionNewOpts);
	},
	/**
	 * Sum of the day buckets of this document's newest revision, read from the document
	 * cache, so a handle that is behind on writes still reports the current total.
	 */
	get_time_elapsed: function (this: SessionDocument): number {
		return total_elapsed_seconds(this.getLatest().time_elapsed as Record<string, number>);
	},
	/**
	 * Seconds left in the session.
	 *
	 * While the session runs this counts down from `time_end`, which is the only field that
	 * says how much time is actually left; `time_elapsed` is written every few seconds at
	 * most, so reading it for the countdown would make the display stutter with the write
	 * schedule. Once the session is no longer running, `time_end` stops being maintained and
	 * the recorded elapsed time is the accurate one.
	 */
	get_remaining_seconds: function (this: SessionDocument, now = Date.now()): number {
		const remaining =
			this.status == SessionStatus.Active && this.time_end
				? Math.ceil((this.time_end - now) / 1000)
				: this.time_target - total_elapsed_seconds(this.time_elapsed as Record<string, number>);

		return Math.min(this.time_target, Math.max(0, remaining));
	},
};

export const session_collection_methods: SessionCollectionMethods = {
	new: async function (
		this: SessionCollection,
		opts: SessionNewOpts,
	): Promise<SessionDocument | null> {
		if (opts.time_target <= 0) {
			throw new SessionError({
				name: SessionErrorType.INVALID_TIME,
				message: `Provided time should be larger than 0 seconds.`,
				context: {
					operation: 'session.new',
					timestamp: new Date(),
					additional_data: {
						time_target: opts.time_target,
					},
				},
			});
		} else if (opts.time_target > 999 * 60) {
			throw new SessionError({
				name: SessionErrorType.INVALID_TIME,
				message: `Provided time should be less than or equal 999 minutes.`,
				context: {
					operation: 'session.new',
					timestamp: new Date(),
					additional_data: {
						time_target: opts.time_target,
					},
				},
			});
		}

		const session: SessionDocType = {
			id: crypto.randomUUID(),
			date_finished: undefined,
			pauses: [],
			time_target: opts.time_target,
			time_elapsed: {},
			status: SessionStatus.Inactive,
			created_at: new Date().toISOString().replace('T', ' '),
			updated_at: new Date().toISOString().replace('T', ' '),
			pomo_type: opts.pomo_type,
			cycle: opts.cycle,
			paused_at: undefined,
			vine_id: opts.vine?.getDocProp('id'),
			vine_title: opts.vine?.getDocProp('title'),
			vine_type: opts.vine?.getDocProp('type'),
			vine_course: opts.vine?.getDocProp('course_id'),
			locked_by: kairos_state.get('client_id'),
		};

		// TODO: normalize RxDB errors
		return await this.insertIfNotExists(session);
	},
	get_active: async function (this: SessionCollection): Promise<SessionDocument | null> {
		return await this.findOne({
			selector: {
				status: { $eq: SessionStatus.Active },
			},
			sort: [{ created_at: 'desc' }],
		}).exec();
	},
	get_last_resumable: async function (this: SessionCollection): Promise<SessionDocument | null> {
		return await this.findOne({
			selector: {
				$and: [
					{
						$or: [
							{ status: { $eq: SessionStatus.Active } },
							{ status: { $eq: SessionStatus.Paused } },
							{ status: { $eq: SessionStatus.Inactive } },
							{ status: { $eq: SessionStatus.Interrupted } },
						],
					},
					{ updated_at: { $gt: to_db_timestamp(DateTime.now().minus({ hours: 8 })) } },
					{ locked_by: { $eq: kairos_state.get('client_id') } },
				],
			},
			sort: [{ created_at: 'desc' }],
		}).exec();
	},
};

/**
 * Total number of seconds recorded across the day buckets of a session.
 */
export function total_elapsed_seconds(
	time_elapsed: Record<string, number> | null | undefined,
): number {
	return Object.values(time_elapsed ?? {}).reduce((total, elapsed) => total + (elapsed ?? 0), 0);
}

/**
 * Spreads the elapsed time of a session over the days it was studied on.
 *
 * `time_elapsed` is keyed by `Date.toDateString()` and is expected to add up to the
 * total number of seconds the session has been running. Only the difference between
 * the stored total and `total_seconds` is attributed to today, so a session that
 * spans midnight keeps yesterday's share instead of counting it twice.
 */
export function attribute_elapsed(
	time_elapsed: Record<string, number> | null | undefined,
	total_seconds: number,
	now = new Date(),
): Record<string, number> {
	const buckets: Record<string, number> = { ...(time_elapsed ?? {}) };
	const delta = total_seconds - total_elapsed_seconds(buckets);

	if (delta === 0) return buckets;

	const today = now.toDateString();
	// Repairing an already inflated document should never produce negative study time
	buckets[today] = Math.max(0, (buckets[today] ?? 0) + delta);

	return buckets;
}

/**
 * Length of a pause in seconds, the unit used by the rest of the session document
 * (`time_target`, `time_elapsed`). Resuming a session used to record milliseconds here
 * while skipping one recorded seconds, which only shows once something reads it back.
 */
function pause_duration_seconds(paused_at: number): number {
	return Math.floor((Date.now() - paused_at) / 1000);
}

function get_next_session_type(current_type: PomoType, cycle: number): PomoType {
	if (current_type === PomoType.Pomo) {
		// After a pomodoro, decide break type based on cycle
		return cycle > 0 && cycle % 4 === 0 ? PomoType.LongBreak : PomoType.ShortBreak;
	} else {
		// After any break, next is always a pomodoro
		return PomoType.Pomo;
	}
}

/**
 * Session length in seconds per type, mirroring the `default` declared for each time setting
 * on the settings schema. The schema fills those defaults in on every write, so these only
 * apply to a settings document that lost a field, where falling back to anything else would
 * start a session of the wrong length.
 */
export const session_time_defaults: Record<PomoType, number> = {
	[PomoType.Pomo]: 25 * 60,
	[PomoType.ShortBreak]: 5 * 60,
	[PomoType.LongBreak]: 15 * 60,
};

async function get_session_config(
	type: PomoType,
	current_cycle: number,
): Promise<{ time: number; cycle: number }> {
	switch (type) {
		case PomoType.Pomo:
			return {
				time: (await Settings.readSetting('pomo_time')) ?? session_time_defaults[PomoType.Pomo],
				cycle: current_cycle + 1,
			};
		case PomoType.ShortBreak:
			return {
				time:
					(await Settings.readSetting('short_break_time')) ??
					session_time_defaults[PomoType.ShortBreak],
				cycle: current_cycle,
			};
		case PomoType.LongBreak:
			return {
				time:
					(await Settings.readSetting('long_break_time')) ??
					session_time_defaults[PomoType.LongBreak],
				cycle: current_cycle,
			};
		default:
			throw new Error(`Unknown PomoType: ${type}`);
	}
}
