/**
 * Who is making a change, for the money history: the signed-in person and their name as it is now.
 * @param {import('express').Request} req - Signed in.
 * @returns {{userId: string, name: string}}
 */
const actorOf = (req) => ({ userId: req.session.user.id, name: req.session.user.name });

export { actorOf };
