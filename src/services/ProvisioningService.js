const fs = require('fs');
const crypto = require('crypto');

const FORMAT = 'cps-worker-bundle/2';
const BUNDLE_PATH = 'api/WorkerProvisioning/Bundle';
const TEMPLATE_PATH = 'api/WorkerProvisioning/Template/';
const TOKEN_HEADER = 'X-Worker-Token';

/** A bundle refused: bad format, signature missing or wrong, not for this worker, older than the one applied. */
class BundleError extends Error {}

/**
 * Keeps the worker's templates in step with its bundle from the Credential Provisioning Server (team page, Workers tab):
 * the signed manifest pulled with the worker's provisioning token (ETag, unchanged = 304) or read from a downloaded file; only the
 * template contents the worker does not have yet are fetched, by their SHA-256, and checked against the manifest; checked (signature
 * against the pinned public keys, format, fragment type, never older than the one applied) and applied as a whole once everything is
 * there. Templates loaded another way (repository folder, API) are left alone. Same bundle format as the C# workers (Server.Contracts
 * WorkerBundleEnvelope, read by base-worker).
 *
 * Settings: PROVISIONING_SERVER, PROVISIONING_TOKEN or PROVISIONING_TOKEN_FILE, PROVISIONING_BUNDLE (file, when no server),
 * PROVISIONING_PUBLIC_KEYS (comma-separated PEM file paths, or one PEM), PROVISIONING_INTERVAL (seconds, default 300, 0 = only
 * at start and on request).
 */
class ProvisioningService {
    constructor(container, env = process.env, fetchImpl = globalThis.fetch) {
        this.logger = container.get('logger');
        this.repository = container.get('repository');
        this.fetch = fetchImpl;
        this.server = env.PROVISIONING_SERVER || undefined;
        this.bundleFile = env.PROVISIONING_BUNDLE || undefined;
        this.token = env.PROVISIONING_TOKEN || (env.PROVISIONING_TOKEN_FILE ? fs.readFileSync(env.PROVISIONING_TOKEN_FILE, { encoding: 'utf8' }).trim() : undefined);
        this.interval = env.PROVISIONING_INTERVAL !== undefined ? Number(env.PROVISIONING_INTERVAL) : 300;
        this.fragmentType = 'Print';
        this.publicKeys = ProvisioningService.readPublicKeys(env.PROVISIONING_PUBLIC_KEYS);
        this.templateIds = new Set();
        // Parsed contents of the applied templates by SHA-256: an unchanged template is never fetched again
        this.contents = new Map();
        this.status = { revision: null, generatedUtc: null, lastSyncUtc: null, lastAppliedUtc: null, lastError: null, syncPending: false, templates: 0, keys: 0 };
        this.timer = undefined;
        this.running = undefined;
        if (this.server && !this.token) {
            throw new Error('PROVISIONING_SERVER needs the worker\'s provisioning token (PROVISIONING_TOKEN or PROVISIONING_TOKEN_FILE).');
        }
    }

    get enabled() {
        return !!(this.server || this.bundleFile);
    }

    static readPublicKeys(value) {
        if (!value || !value.trim()) {
            return [];
        }
        if (value.trim().startsWith('-----BEGIN')) {
            return [crypto.createPublicKey(value)];
        }
        return value.split(',').map(p => p.trim()).filter(p => p).map(p => crypto.createPublicKey(fs.readFileSync(p, { encoding: 'utf8' })));
    }

    static hash(content) {
        return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
    }

    /** Refuses a template content that does not match the hash the signed manifest gives. */
    static checkContent(template, content) {
        if (ProvisioningService.hash(content) !== String(template.sha256).toLowerCase()) {
            throw new BundleError(`The content of template ${template.id} does not match its hash in the bundle.`);
        }
    }

    /**
     * The manifest of an envelope, and the contents of a downloaded bundle (null when pulled): the manifest's signature must verify
     * with one of the pinned keys when there are any; contents are checked against its hashes when used.
     */
    static read(envelopeJson, publicKeys) {
        let envelope;
        try {
            envelope = JSON.parse(envelopeJson);
        } catch (error) {
            throw new BundleError('The bundle is not valid JSON.');
        }
        if (!envelope || envelope.format !== FORMAT || typeof envelope.payload !== 'string' || !envelope.payload) {
            throw new BundleError(`Not a ${FORMAT} bundle.`);
        }
        const payload = Buffer.from(envelope.payload, 'base64');
        if (publicKeys.length > 0) {
            const signature = envelope.signature;
            if (!signature) {
                throw new BundleError('The bundle is not signed, but signing keys are pinned: the server must sign bundles (key management service with a signing key).');
            }
            if (!publicKeys.some(key => ProvisioningService.verify(payload, signature, key))) {
                throw new BundleError(`The bundle signature (key ${signature.keyId}) does not verify with the pinned keys.`);
            }
        }
        let bundle;
        try {
            bundle = JSON.parse(payload.toString('utf8'));
        } catch (error) {
            throw new BundleError('The bundle payload is not valid.');
        }
        if (!bundle || bundle.format !== FORMAT || !Array.isArray(bundle.templates)) {
            throw new BundleError(`Not a ${FORMAT} bundle.`);
        }
        return { manifest: bundle, contents: envelope.contents || null };
    }

    /** ES256 is r | s (IEEE P1363), RS256 PKCS#1 v1.5, both SHA-256; false for a key of another algorithm. */
    static verify(payload, signature, key) {
        const value = Buffer.from(signature.value || '', 'base64');
        try {
            if (signature.algorithm === 'ES256' && key.asymmetricKeyType === 'ec') {
                return crypto.verify('sha256', payload, { key, dsaEncoding: 'ieee-p1363' }, value);
            }
            if (signature.algorithm === 'RS256' && key.asymmetricKeyType === 'rsa') {
                return crypto.verify('sha256', payload, { key, padding: crypto.constants.RSA_PKCS1_PADDING }, value);
            }
        } catch (error) {
            return false;
        }
        return false;
    }

    /**
     * Applies a checked manifest with the template contents it names (raw JSON text by SHA-256, each checked); false when it is the
     * one already applied.
     */
    apply(bundle, contents) {
        const parsed = new Map();
        for (const t of bundle.templates) {
            const sha = String(t.sha256).toLowerCase();
            if (!parsed.has(sha)) {
                const content = contents instanceof Map ? contents.get(sha) : contents[sha];
                if (content === undefined) {
                    throw new BundleError(`The content of template ${t.id} is missing.`);
                }
                parsed.set(sha, this.parse(t, content));
            }
        }
        return this.applyParsed(bundle, parsed);
    }

    parse(template, content) {
        ProvisioningService.checkContent(template, content);
        try {
            return JSON.parse(content);
        } catch (error) {
            throw new BundleError(`Template ${template.id} cannot be read.`);
        }
    }

    applyParsed(bundle, parsed) {
        if (bundle.fragmentType && bundle.fragmentType.toLowerCase() !== this.fragmentType.toLowerCase()) {
            throw new BundleError(`The bundle is for ${bundle.fragmentType} workers, not ${this.fragmentType}.`);
        }
        if (bundle.revision === this.status.revision) {
            return false;
        }
        // Never back to an older bundle (a replayed or stale file)
        if (this.status.generatedUtc && Date.parse(bundle.generatedUtc) < Date.parse(this.status.generatedUtc)) {
            throw new BundleError(`The bundle was generated on ${bundle.generatedUtc}, before the one applied (${this.status.generatedUtc}).`);
        }
        const templates = bundle.templates.map(t => ({ id: String(t.id), revision: t.revision, content: parsed.get(String(t.sha256).toLowerCase()) }));
        const ids = new Set(templates.map(t => t.id.toLowerCase()));
        this.repository.applyBundle(templates, [...this.templateIds].filter(id => !ids.has(id)));
        this.templateIds = ids;
        this.contents = parsed;
        this.status.revision = bundle.revision;
        this.status.generatedUtc = bundle.generatedUtc;
        this.status.lastAppliedUtc = new Date().toISOString();
        this.status.templates = templates.length;
        this.status.keys = (bundle.keys || []).length;
        this.logger.info(`Provisioning bundle ${String(bundle.revision).substring(0, 12)} applied: ${templates.length} templates.`);
        return true;
    }

    /**
     * The parsed content of every template of the manifest: those already applied, from a downloaded bundle, or fetched by hash;
     * null when the server no longer has one (changed since the manifest).
     */
    async resolveContents(document) {
        const parsed = new Map();
        for (const t of document.manifest.templates) {
            const sha = String(t.sha256).toLowerCase();
            if (parsed.has(sha)) {
                continue;
            }
            if (this.contents.has(sha)) {
                parsed.set(sha, this.contents.get(sha));
                continue;
            }
            let content;
            if (document.contents) {
                content = document.contents[sha];
                if (content === undefined) {
                    throw new BundleError(`The bundle file lacks the content of template ${t.id}.`);
                }
            } else {
                content = await this.fetchContent(t);
                if (content === null) {
                    return null;
                }
            }
            parsed.set(sha, this.parse(t, content));
        }
        return parsed;
    }

    /** A template content by its hash; null when the server no longer has it (404). */
    async fetchContent(template) {
        const url = new URL(TEMPLATE_PATH + template.id + '/' + template.sha256, this.server.endsWith('/') ? this.server : this.server + '/');
        const response = await this.fetch(url.toString(), { headers: { [TOKEN_HEADER]: this.token }, signal: AbortSignal.timeout(60000) });
        if (response.status === 404) {
            return null;
        }
        if (response.status === 401) {
            throw new BundleError('The server refused the provisioning token (revoked or replaced): give the worker its new token.');
        }
        if (response.status !== 200) {
            throw new BundleError(`The server answered ${response.status} ${response.statusText} for template ${template.id}.`);
        }
        return await response.text();
    }

    /** The envelope JSON; null when the server answers it did not change (304). */
    async readEnvelope() {
        if (!this.server) {
            if (!this.bundleFile || !fs.existsSync(this.bundleFile)) {
                throw new BundleError(`The bundle file \`${this.bundleFile}\` does not exist.`);
            }
            return fs.readFileSync(this.bundleFile, { encoding: 'utf8' });
        }
        const headers = { [TOKEN_HEADER]: this.token };
        if (this.status.revision) {
            headers['If-None-Match'] = `"${this.status.revision}"`;
        }
        const url = new URL(BUNDLE_PATH, this.server.endsWith('/') ? this.server : this.server + '/');
        const response = await this.fetch(url.toString(), { headers, signal: AbortSignal.timeout(60000) });
        if (response.status === 304) {
            return null;
        }
        if (response.status === 401) {
            throw new BundleError('The server refused the provisioning token (revoked or replaced): give the worker its new token.');
        }
        if (response.status !== 200) {
            throw new BundleError(`The server answered ${response.status} ${response.statusText}.`);
        }
        return await response.text();
    }

    /** Reads the bundle once and applies it when it changed; true when applied. The former bundle stays applied on any error. */
    async sync() {
        if (this.running) {
            return await this.running;
        }
        this.running = (async () => {
            try {
                // A template changed between the manifest and its content: read the manifest again, once
                for (let attempt = 1; ; attempt++) {
                    const json = await this.readEnvelope();
                    if (json === null) {
                        this.status.lastError = null;
                        return false;
                    }
                    const document = ProvisioningService.read(json, this.publicKeys);
                    if (document.manifest.revision === this.status.revision) {
                        this.status.lastError = null;
                        return false;
                    }
                    const parsed = await this.resolveContents(document);
                    if (parsed === null) {
                        if (attempt < 2) {
                            continue;
                        }
                        throw new BundleError('Templates keep changing while the bundle is read: it will be read again later.');
                    }
                    const applied = this.applyParsed(document.manifest, parsed);
                    this.status.lastError = null;
                    return applied;
                }
            } catch (error) {
                this.status.lastError = error.message;
                throw error;
            } finally {
                this.status.lastSyncUtc = new Date().toISOString();
            }
        })();
        try {
            return await this.running;
        } finally {
            this.running = undefined;
        }
    }

    /** Syncs at start, then every PROVISIONING_INTERVAL seconds and on each request. */
    start() {
        if (!this.enabled) {
            return;
        }
        if (this.server && !this.server.toLowerCase().startsWith('https://')) {
            this.logger.warn('The provisioning server is not reached over HTTPS.');
        }
        if (this.publicKeys.length === 0) {
            this.logger.warn('No provisioning public key is pinned (PROVISIONING_PUBLIC_KEYS): bundle signatures are not checked.');
        }
        this.logger.info(`Provisioning from ${this.server || this.bundleFile}.`);
        this.schedule(0);
    }

    schedule(delaySeconds) {
        clearTimeout(this.timer);
        this.timer = setTimeout(async () => {
            this.status.syncPending = false;
            try {
                await this.sync();
            } catch (error) {
                this.logger.warn('Provisioning sync failed: ' + error.message);
            }
            if (this.interval > 0) {
                this.schedule(this.interval);
            }
        }, delaySeconds * 1000);
        this.timer.unref?.();
    }

    /** Asks for a sync soon (POST /provisioning/sync). A render already started keeps its template, so it is applied at once. */
    requestSync() {
        this.status.syncPending = true;
        this.schedule(0);
    }

    stop() {
        clearTimeout(this.timer);
        this.timer = undefined;
    }
}

ProvisioningService.BundleError = BundleError;
module.exports = ProvisioningService;
