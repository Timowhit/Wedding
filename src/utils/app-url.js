/**
 * The site's own address for links that leave it (emails, copied links): APP_URL when set,
 * otherwise this request's protocol and host.
 * @param {import('express').Request} req
 * @returns {string} Without a trailing slash.
 */
const appUrl = (req) => (process.env.APP_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');

export { appUrl };
