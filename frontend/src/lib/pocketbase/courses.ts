import { client } from './';

const LATEST_BATCH_SIZE = 200;

export interface CourseMetadata {
	id: string;
	title: string;
	course_code: string;
	instructor: string;
	weight: number;
	academic_year: number;
}

export interface CourseSearchItem extends CourseMetadata {
	/** Newest academic year present in the catalogue of the course's institution. */
	latest_academic_year: number;
	years: number[];
}

/**
 * The newest catalogue record of a course, plus the newest academic year present
 * in the catalogue of its institution. A record older than that belongs to a
 * course the institution no longer offers.
 */
export interface CourseLatest extends CourseMetadata {
	latest_academic_year: number;
}

export interface CourseSearchResult {
	page: number;
	perPage: number;
	totalItems: number;
	totalPages: number;
	items: CourseSearchItem[];
}

export interface CourseSearchParams {
	q: string;
	institution?: string;
	page?: number;
	per_page?: number;
}

export type CourseMetadataField = 'title' | 'instructor' | 'weight';

export interface CourseMetadataChange {
	field: CourseMetadataField;
	previous: string | number;
	current: string | number;
}

/**
 * Searches the course catalogue of an institution.
 *
 * Courses are stored once per academic year, so the backend collapses them into
 * a single result per course, using the most recent year in which the course
 * matched the search.
 */
export async function search_courses({
	q,
	institution,
	page = 1,
	per_page = 5,
}: CourseSearchParams): Promise<CourseSearchResult> {
	if (!client) {
		throw new Error('No backend connection available.');
	}

	return await client.send<CourseSearchResult>('/api/courses/search', {
		method: 'GET',
		query: { q, institution, page, per_page },
	});
}

/**
 * Fetches the most recent catalogue record of every requested course code,
 * keyed by course code.
 *
 * An imported course vine stores the record it was imported from, so a vine with
 * a newer record available holds outdated metadata.
 */
export async function fetch_latest_courses(
	codes: string[],
	institution?: string,
): Promise<{ [course_code: string]: CourseLatest }> {
	if (!client) {
		throw new Error('No backend connection available.');
	}

	const latest: { [course_code: string]: CourseLatest } = {};

	for (let i = 0; i < codes.length; i += LATEST_BATCH_SIZE) {
		const batch = codes.slice(i, i + LATEST_BATCH_SIZE);

		if (batch.length === 0) {
			continue;
		}

		const response = await client.send<{ items: CourseLatest[] }>('/api/courses/latest', {
			method: 'GET',
			query: { codes: batch.join(','), institution },
		});

		for (const item of response.items) {
			// A course code can exist for multiple institutions, keep the newest.
			const known = latest[item.course_code];

			if (!known || item.academic_year > known.academic_year) {
				latest[item.course_code] = item;
			}
		}
	}

	return latest;
}

/**
 * Fetches the catalogue record an imported course vine is based on.
 *
 * Used to show the academic year a vine's metadata originates from, which the
 * vine itself does not store. Returns undefined when the record no longer exists.
 */
export async function fetch_course_record(
	course_id: string | undefined,
): Promise<CourseMetadata | undefined> {
	if (!client || !course_id) {
		return undefined;
	}

	try {
		const record = await client.collection('courses').getOne(course_id);

		return {
			id: record.id,
			title: record.title,
			course_code: record.course_code,
			instructor: record.instructor,
			weight: record.weight ?? 0,
			academic_year: record.academic_year ?? 0,
		};
	} catch {
		return undefined;
	}
}

/**
 * Returns whether the newest catalogue record of a course differs from the record
 * an imported vine is based on.
 */
export function course_update_available(
	course_id: string | undefined,
	latest: CourseMetadata | undefined,
): boolean {
	return !!latest && latest.id !== course_id;
}

/**
 * Returns whether a course is no longer offered by its institution, meaning its
 * newest catalogue record predates the newest academic year of that catalogue.
 */
export function course_discontinued(
	record: { academic_year: number; latest_academic_year: number } | undefined,
): boolean {
	return !!record && record.academic_year < record.latest_academic_year;
}

/**
 * Lists the metadata fields that changed between the values stored on a vine and
 * the newest catalogue record of that course.
 */
export function course_metadata_changes(
	snapshot: { title: string; instructor: string; weight: number },
	latest: CourseMetadata,
): CourseMetadataChange[] {
	const changes: CourseMetadataChange[] = [];

	if (snapshot.title !== latest.title) {
		changes.push({ field: 'title', previous: snapshot.title, current: latest.title });
	}

	if (snapshot.instructor !== latest.instructor) {
		changes.push({
			field: 'instructor',
			previous: snapshot.instructor,
			current: latest.instructor,
		});
	}

	if (snapshot.weight !== latest.weight) {
		changes.push({ field: 'weight', previous: snapshot.weight, current: latest.weight });
	}

	return changes;
}
