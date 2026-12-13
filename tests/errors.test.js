const { sendInternalError } = require('../src/routes/errors');

function mockResponse(headersSent = false) {
    const res = {
        headersSent: headersSent,
        req: { method: 'POST', path: '/auth' },
        statusCode: 200,
        body: undefined,
        ended: false,
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; return this; },
        end() { this.ended = true; return this; }
    };
    return res;
}

describe('sendInternalError', () => {
    it('does not expose error details to the client', () => {
        const logs = [];
        const logger = { error: (m) => logs.push(m) };
        const error = Object.assign(new Error("ENOENT: no such file or directory, open '/run/secrets/cpw_api_key'"), {
            errno: -2, code: 'ENOENT', syscall: 'open', path: '/run/secrets/cpw_api_key'
        });
        const res = mockResponse();

        sendInternalError(res, logger, error);

        expect(res.statusCode).toBe(500);
        expect(res.body).toEqual({ error: 'Internal server error' });
        expect(JSON.stringify(res.body)).not.toContain('secrets');
        // Details are kept in the server log
        expect(logs).toHaveLength(1);
        expect(logs[0]).toContain('POST /auth');
        expect(logs[0]).toContain('/run/secrets/cpw_api_key');
    });

    it('logs non Error values', () => {
        const logs = [];
        sendInternalError(mockResponse(), { error: (m) => logs.push(m) }, 'boom');
        expect(logs[0]).toContain('boom');
    });

    it('only ends the response when headers were already sent', () => {
        const res = mockResponse(true);
        sendInternalError(res, { error: () => {} }, new Error('late failure'));
        expect(res.ended).toBe(true);
        expect(res.body).toBeUndefined();
        expect(res.statusCode).toBe(200);
    });
});
