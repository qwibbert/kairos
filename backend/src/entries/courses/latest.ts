const MAX_CODES = 500;

/**
 * Returns the most recent catalogue record for each requested course code.
 *
 * Used to detect whether an imported course vine is out of date: courses are
 * stored once per academic year, so a vine whose `course_id` no longer matches
 * the newest record for its `course_code` has newer metadata available.
 *
 * Every record also carries `latest_academic_year`, the newest year in the
 * catalogue of its institution. A record older than that is a course the
 * institution no longer offers.
 */
export default function (e: core.RequestEvent) {
    const query = e.requestInfo().query;

    const codes = (query.codes ?? "")
        .split(",")
        .map((code) => code.trim())
        .filter((code) => code !== "");
    const institution = (query.institution ?? "").trim();

    if (codes.length === 0) {
        return e.json(200, { items: [] });
    }

    if (codes.length > MAX_CODES) {
        return e.json(400, {
            message: `Too many course codes requested, the maximum is ${MAX_CODES}.`,
        });
    }

    const conditions = ["instr(',' || {:codes} || ',', ',' || course_code || ',') > 0"];
    const params: { [key: string]: string | number } = { codes: codes.join(",") };

    if (institution) {
        conditions.push("institution = {:institution}");
        params.institution = institution;
    }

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
                WHERE ${conditions.join(" AND ")}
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
            ORDER BY c.course_code COLLATE NOCASE`
        )
        .bind(params)
        .all(rows);

    const items: {
        id: string;
        title: string;
        course_code: string;
        instructor: string;
        weight: number;
        academic_year: number;
        latest_academic_year: number;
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
        });
    }

    e.json(200, { items });
}
