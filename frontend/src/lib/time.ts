import type { DateTime } from 'luxon';

/**
 * Formats a moment the way the database stores timestamps: in UTC, with the `T` replaced
 * by a space (`2024-01-15 22:00:00.000Z`).
 *
 * Every timestamp that is compared against a stored one has to go through here. A Luxon
 * value that is still in the local zone serialises with an offset instead, and comparing
 * that string against a stored UTC string shifts the whole window by the UTC offset.
 */
export function to_db_timestamp(value: DateTime): string {
	return value.toUTC().toISO()!.replace('T', ' ');
}
