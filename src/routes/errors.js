/**
 * Log an unexpected error server side and answer with a generic 500 response.
 * The error itself (message, stack, file paths, system error codes...) is never sent to the client.
 */
function sendInternalError(res, logger, error) {
    const detail = (error && error.stack) || (error && error.message) || String(error);
    logger.error(`${res.req ? `${res.req.method} ${res.req.path}: ` : ''}${detail}`);
    if (res.headersSent) {
        res.end();
        return;
    }
    res.status(500);
    res.json({ error: 'Internal server error' });
}

module.exports = { sendInternalError };
