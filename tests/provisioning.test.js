const crypto = require('crypto');
const ProvisioningService = require('../src/services/ProvisioningService');
const RepositoryService = require('../src/services/RepositoryService');

const logger = { info: () => {}, warn: () => {}, error: () => {} };

function container() {
    const repository = new RepositoryService({ get: () => logger });
    repository.templates.set('local', { revision: 1, content: { mine: true } });
    const services = { logger, repository };
    return { get: name => services[name] };
}

const content = value => JSON.stringify({ name: value });
const sha = text => crypto.createHash('sha256').update(text, 'utf8').digest('hex');

/** A manifest and the contents it names. */
function bundle(revision, generatedUtc, templates, fragmentType = 'Print') {
    const contents = {};
    templates.forEach(([, value]) => { contents[sha(content(value))] = content(value); });
    const manifest = {
        format: 'cps-worker-bundle/2', revision, fragmentType, generatedUtc, includesKeyValues: false, keys: [],
        templates: templates.map(([id, value]) => ({ id, revision: 1700000000, sha256: sha(content(value)), variants: [] }))
    };
    return { manifest, contents };
}

function seal(manifest, sign, contents = null) {
    const payload = Buffer.from(JSON.stringify(manifest), 'utf8');
    const envelope = { format: 'cps-worker-bundle/2', payload: payload.toString('base64'), signature: null, contents };
    if (sign) {
        envelope.signature = sign(payload);
    }
    return JSON.stringify(envelope);
}

const ec = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const other = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const es256 = privateKey => payload => ({ keyId: 'k1', algorithm: 'ES256', value: crypto.sign('sha256', payload, { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64') });
const rs256 = payload => ({ keyId: 'k2', algorithm: 'RS256', value: crypto.sign('sha256', payload, rsa.privateKey).toString('base64') });

/** A fake server: the manifest of `state.current`, contents by hash. */
function server(state) {
    const requests = [];
    const fetch = async (url, options) => {
        requests.push({ url, headers: options.headers });
        if (state.status !== 200) return { status: state.status, statusText: 'x', text: async () => '' };
        if (url.endsWith('/Bundle')) {
            if (options.headers['If-None-Match'] === `"${state.current.manifest.revision}"`) return { status: 304, statusText: 'Not Modified', text: async () => '' };
            const manifest = state.manifests ? state.manifests.shift() : state.current.manifest;
            return { status: 200, statusText: 'OK', text: async () => seal(manifest) };
        }
        const text = state.current.contents[url.split('/').pop()];
        return text === undefined ? { status: 404, statusText: 'Not Found', text: async () => '' } : { status: 200, statusText: 'OK', text: async () => text };
    };
    return { fetch, requests };
}

describe('ProvisioningService', () => {
    it('checks the manifest signature against the pinned keys', () => {
        const { manifest } = bundle('r1', '2026-12-23T08:00:00Z', [['a', 'A']]);
        const pinned = [ec.publicKey];

        expect(ProvisioningService.read(seal(manifest, es256(ec.privateKey)), pinned).manifest.revision).toBe('r1');
        expect(ProvisioningService.read(seal(manifest, rs256), [ec.publicKey, rsa.publicKey]).manifest.revision).toBe('r1');
        expect(() => ProvisioningService.read(seal(manifest, es256(other.privateKey)), pinned)).toThrow(ProvisioningService.BundleError);
        expect(() => ProvisioningService.read(seal(manifest), pinned)).toThrow(/not signed/);
        expect(ProvisioningService.read(seal(manifest), []).manifest.revision).toBe('r1');

        const envelope = JSON.parse(seal(manifest, es256(ec.privateKey)));
        envelope.payload = Buffer.from(JSON.stringify(bundle('r1', '2026-12-23T08:00:00Z', [['a', 'evil']]).manifest)).toString('base64');
        expect(() => ProvisioningService.read(JSON.stringify(envelope), pinned)).toThrow(/does not verify/);
        expect(() => ProvisioningService.read('{"format":"cps-worker-bundle/1","payload":"e30="}', [])).toThrow(ProvisioningService.BundleError);
    });

    it('reads pinned keys from PEM files or one PEM', () => {
        expect(ProvisioningService.readPublicKeys(ec.publicKey.export({ type: 'spki', format: 'pem' }))).toHaveLength(1);
        expect(ProvisioningService.readPublicKeys('')).toHaveLength(0);
    });

    it('replaces what the former bundle loaded and leaves the rest alone', () => {
        const c = container();
        const service = new ProvisioningService(c, { PROVISIONING_BUNDLE: 'x' });
        const repository = c.get('repository');

        const first = bundle('r1', '2026-12-23T08:00:00Z', [['A', 'a'], ['B', 'b']]);
        expect(service.apply(first.manifest, first.contents)).toBe(true);
        expect(repository.get('a', 1700000000)).toEqual({ name: 'a' });
        expect(service.apply(first.manifest, first.contents)).toBe(false);

        const second = bundle('r2', '2026-12-23T08:01:00Z', [['A', 'a2']]);
        expect(service.apply(second.manifest, second.contents)).toBe(true);
        expect(repository.get('a')).toEqual({ name: 'a2' });
        expect(repository.get('b')).toBeUndefined();
        expect(repository.get('local')).toEqual({ mine: true });

        const older = bundle('r0', '2026-12-23T07:00:00Z', [['B', 'old']]);
        expect(() => service.apply(older.manifest, older.contents)).toThrow(/before the one applied/);
        const rfid = bundle('r3', '2026-12-23T09:00:00Z', [['C', 'c']], 'RFID');
        expect(() => service.apply(rfid.manifest, rfid.contents)).toThrow(/RFID/);
        const forged = bundle('r4', '2026-12-23T09:00:00Z', [['A', 'a4']]);
        forged.contents[forged.manifest.templates[0].sha256] = content('not what the manifest says');
        expect(() => service.apply(forged.manifest, forged.contents)).toThrow(/hash/);
        expect(service.status.revision).toBe('r2');
    });

    it('fetches only the contents it does not have', async () => {
        const state = { status: 200, current: bundle('r1', '2026-12-23T08:00:00Z', [['A', 'a'], ['B', 'b']]) };
        const { fetch, requests } = server(state);
        const c = container();
        const service = new ProvisioningService(c, { PROVISIONING_SERVER: 'https://cps.example', PROVISIONING_TOKEN: 'cpswt_secret' }, fetch);

        await expect(service.sync()).resolves.toBe(true);
        expect(requests[0].url).toBe('https://cps.example/api/WorkerProvisioning/Bundle');
        expect(requests.every(r => r.headers['X-Worker-Token'] === 'cpswt_secret')).toBe(true);
        expect(requests).toHaveLength(3);

        await expect(service.sync()).resolves.toBe(false);
        expect(requests).toHaveLength(4);
        expect(requests[3].headers['If-None-Match']).toBe('"r1"');

        state.current = bundle('r2', '2026-12-23T08:01:00Z', [['A', 'a'], ['B', 'b2']]);
        requests.length = 0;
        await expect(service.sync()).resolves.toBe(true);
        expect(requests).toHaveLength(2);
        expect(requests[1].url).toBe(`https://cps.example/api/WorkerProvisioning/Template/B/${sha(content('b2'))}`);
        expect(c.get('repository').get('b')).toEqual({ name: 'b2' });

        state.status = 401;
        await expect(service.sync()).rejects.toThrow(/token/);
        expect(service.status.lastError).toMatch(/token/);
        expect(c.get('repository').get('b')).toEqual({ name: 'b2' });
    });

    it('reads the manifest again when a template changed meanwhile', async () => {
        const fresh = bundle('r2', '2026-12-23T08:01:00Z', [['A', 'new']]);
        const stale = bundle('r1', '2026-12-23T08:00:00Z', [['A', 'old']]);
        const state = { status: 200, current: fresh, manifests: [stale.manifest, fresh.manifest] };
        const { fetch } = server(state);
        const c = container();
        const service = new ProvisioningService(c, { PROVISIONING_SERVER: 'https://cps.example', PROVISIONING_TOKEN: 't' }, fetch);

        await expect(service.sync()).resolves.toBe(true);
        expect(c.get('repository').get('a')).toEqual({ name: 'new' });
        expect(service.status.revision).toBe('r2');
    });

    it('reads a downloaded bundle with its contents', async () => {
        const fs = require('fs');
        const os = require('os');
        const path = require('path');
        const file = path.join(os.tmpdir(), crypto.randomUUID() + '.json');
        const b = bundle('r1', '2026-12-23T08:00:00Z', [['A', 'a']]);
        fs.writeFileSync(file, seal(b.manifest, null, b.contents));
        try {
            const c = container();
            const service = new ProvisioningService(c, { PROVISIONING_BUNDLE: file });
            await expect(service.sync()).resolves.toBe(true);
            expect(c.get('repository').get('a')).toEqual({ name: 'a' });
        } finally {
            fs.unlinkSync(file);
        }
    });

    it('needs a token to pull from a server', () => {
        expect(() => new ProvisioningService(container(), { PROVISIONING_SERVER: 'https://cps.example' })).toThrow(/token/);
        expect(new ProvisioningService(container(), {}).enabled).toBe(false);
    });
});
