const DEFAULT_PER_PAGE = 5;
const MAX_PER_PAGE = 50;

type CourseRow = {
    id: string;
    title: string;
    course_code: string;
    instructor: string;
    weight: number;
    academic_year: number;
};

type YearRow = {
    course_code: string;
    academic_year: number;
};

/**
 * Course catalogue search that collapses the per-academic-year records into a
 * single result per course.
 *
 * Courses are stored once per academic year, so a plain record query returns the
 * same course multiple times. This endpoint returns only the most recent
 * academic year in which a course matched the search, together with the list of
 * years in which the course exists.
 *
 * Every result also carries `latest_academic_year`, the newest year in the
 * catalogue of its institution, so a result older than that is a course the
 * institution no longer offers.
 */
export default function (e: core.RequestEvent) {
    const query = e.requestInfo().query;

    const page = Math.max(parseInt(query.page ?? "1", 10) || 1, 1);
    const per_page = Math.min(
        Math.max(parseInt(query.per_page ?? String(DEFAULT_PER_PAGE), 10) || DEFAULT_PER_PAGE, 1),
        MAX_PER_PAGE
    );
    const search = (query.q ?? "").trim();
    const institution = (query.institution ?? "").trim();

    const conditions: string[] = [];
    const params: { [key: string]: string | number } = {};

    if (institution) {
        conditions.push("institution = {:institution}");
        params.institution = institution;
    }

    if (search) {
        conditions.push(
            "(title LIKE {:search} OR course_code LIKE {:search} OR instructor LIKE {:search})"
        );
        params.search = `%${search}%`;
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const count_row = new DynamicModel({ total: 0 });
    $app
        .db()
        .newQuery(
            `SELECT COUNT(*) AS total FROM (
                SELECT institution, course_code FROM courses ${where} GROUP BY institution, course_code
            )`
        )
        .bind(params)
        .one(count_row);

    const total_items = count_row.total;
    const total_pages = total_items === 0 ? 0 : Math.ceil(total_items / per_page);

    const rows = arrayOf(
        new DynamicModel({
            id: "",
            title: "",
            course_code: "",
            instructor: "",
            weight: 0,
            academic_year: 0,
            latest_academic_year: 0,
        })
    );

    if (total_items > 0) {
        $app
            .db()
            .newQuery(
                `SELECT c.id AS id, c.title AS title, c.course_code AS course_code,
                        c.instructor AS instructor, COALESCE(c.weight, 0) AS weight,
                        COALESCE(c.academic_year, 0) AS academic_year,
                        COALESCE(catalogue.academic_year, c.academic_year, 0) AS latest_academic_year
                FROM courses c
                INNER JOIN (
                    SELECT institution, course_code, MAX(academic_year) AS academic_year
                    FROM courses
                    ${where}
                    GROUP BY institution, course_code
                ) AS latest
                    ON c.institution = latest.institution
                    AND c.course_code = latest.course_code
                    AND c.academic_year = latest.academic_year
                LEFT JOIN (
                    SELECT institution, MAX(academic_year) AS academic_year
                    FROM courses
                    GROUP BY institution
                ) AS catalogue ON c.institution = catalogue.institution
                ORDER BY c.title COLLATE NOCASE, c.course_code
                LIMIT {:limit} OFFSET {:offset}`
            )
            .bind({ ...params, limit: per_page, offset: (page - 1) * per_page })
            .all(rows);
    }

    const codes: string[] = [];
    for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        if (row) {
            codes.push(row.course_code);
        }
    }

    const years_by_code: { [course_code: string]: number[] } = {};
    if (codes.length > 0) {
        const year_conditions = ["instr(',' || {:codes} || ',', ',' || course_code || ',') > 0"];
        const year_params: { [key: string]: string | number } = { codes: codes.join(",") };

        if (institution) {
            year_conditions.push("institution = {:institution}");
            year_params.institution = institution;
        }

        const year_rows = arrayOf(new DynamicModel({ course_code: "", academic_year: 0 }));
        $app
            .db()
            .newQuery(
                `SELECT course_code, academic_year FROM courses
                WHERE ${year_conditions.join(" AND ")}
                ORDER BY academic_year ASC`
            )
            .bind(year_params)
            .all(year_rows);

        for (let i = 0; i < year_rows.length; i++) {
            const year_row = year_rows[i];
            if (!year_row) {
                continue;
            }

            const known = years_by_code[year_row.course_code];
            if (known) {
                known.push(year_row.academic_year);
            } else {
                years_by_code[year_row.course_code] = [year_row.academic_year];
            }
        }
    }

    const items: {
        id: string;
        title: string;
        course_code: string;
        instructor: string;
        weight: number;
        academic_year: number;
        latest_academic_year: number;
        years: number[];
    }[] = [];

    for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        if (!row) {
            continue;
        }

        items.push({
            id: row.id,
            title: row.title,
            course_code: row.course_code,
            instructor: row.instructor,
            weight: row.weight,
            academic_year: row.academic_year,
            latest_academic_year: row.latest_academic_year,
            years: years_by_code[row.course_code] ?? [row.academic_year],
        });
    }

    e.json(200, {
        page,
        perPage: per_page,
        totalItems: total_items,
        totalPages: total_pages,
        items,
    });
}
