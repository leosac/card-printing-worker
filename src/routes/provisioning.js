module.exports = function(app, container) {
    const auth = container.get('auth');
    const provisioning = container.get('provisioning');

    /**
     * @openapi
     * /provisioning/sync:
     *   post:
     *     description: Read the provisioning bundle again soon (e.g. asked by the server after a template change). 404 when provisioning is off.
     *     tags:
     *       - provisioning
     *     security:
     *       - bearerAuth: []
     *     responses:
     *       202:
     *         description: The sync is scheduled.
     */
    app.post('/provisioning/sync', auth.authenticateToken, auth.checkGlobalPermission, (req, res) => {
        if (!provisioning.enabled) {
            return res.sendStatus(404);
        }
        provisioning.requestSync();
        res.sendStatus(202);
    });

    /**
     * @openapi
     * /provisioning:
     *   get:
     *     description: Provisioning status (bundle revision, last sync, last error). 404 when provisioning is off.
     *     tags:
     *       - provisioning
     *     security:
     *       - bearerAuth: []
     *     responses:
     *       200:
     *         description: The status.
     */
    app.get('/provisioning', auth.authenticateToken, auth.checkGlobalPermission, (req, res) => {
        if (!provisioning.enabled) {
            return res.sendStatus(404);
        }
        res.json(provisioning.status);
    });
}
