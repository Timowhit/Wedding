/**
 * Post-deploy smoke test (CLD-078): a few public pages of the live site, read-only. It sends no
 * cookies, never signs in and only makes GET requests, so it changes nothing and sees no one's data.
 */

/** Public pages every release must serve. */
const SMOKE_PATHS = Object.freeze(['/', '/login', '/robots.txt', '/sitemap.xml']);
/** How long one page may take before the check counts it as down. */
const SMOKE_TIMEOUT_MS = 15000;
const HTTP_OK = 200;

/**
 * What is wrong with one page's answer, or null when it is fine: it must be a 200 (not a
 * redirect) and carry the Content-Security-Policy header the app sets on every response.
 * @param {string} path
 * @param {{status: number, headers: {get: (name: string) => string|null}}} response
 * @returns {string|null}
 */
const smokeProblem = (path, response) => {
    if (response.status !== HTTP_OK) return `${path} answered ${response.status}, not ${HTTP_OK}`;
    if (!response.headers.get('content-security-policy')) return `${path} has no Content-Security-Policy header`;
    return null;
};

/**
 * Requests each smoke page of a site and lists what failed.
 * @param {string} baseUrl - The site's address, such as APP_URL (no trailing slash needed).
 * @param {{fetch?: typeof fetch, timeoutMs?: number}} [options] - fetch is injectable for tests.
 * @returns {Promise<string[]>} One line per failed page; empty when every page passed.
 */
const runSmoke = async (baseUrl, { fetch: get = fetch, timeoutMs = SMOKE_TIMEOUT_MS } = {}) => {
    const base = new URL(baseUrl);
    const problems = [];
    for (const path of SMOKE_PATHS) {
        try {
            const response = await get(new URL(path, base), {
                method: 'GET',
                redirect: 'manual',
                headers: { Accept: 'text/html,*/*' },
                signal: AbortSignal.timeout(timeoutMs)
            });
            const problem = smokeProblem(path, response);
            if (problem) problems.push(problem);
        } catch (error) {
            problems.push(`${path} did not answer (${error.name}${error.cause?.code ? `: ${error.cause.code}` : ''})`);
        }
    }
    return problems;
};

export { SMOKE_PATHS, smokeProblem, runSmoke };
