import { client } from './';

export interface CourseSearchItem {
	id: string;
	title: string;
	course_code: string;
	instructor: string;
	weight: number;
	academic_year: number;
	years: number[];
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
