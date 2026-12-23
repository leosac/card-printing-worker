const path = require('path');
const fs = require('fs');
const { randomUUID } = require("crypto");
var sanitize = require("sanitize-filename");

/**
 * Basic implementation of a repository service.
 * This works only for worker instance with short lifetime or few templates.
 * More performant/robust implementation would be required otherwise.
 */
class RepositoryService {
    constructor(container) {
        this.container = container;
        this.logger = container.get('logger');
        this.folder = process.env.TEMPLATE_REPOSITORY;
        this.load();
    }

    static getTemplates(folder) {
        const templates = new Map();
        if (fs.existsSync(folder)) {
            const files = fs.readdirSync(folder);
            files.forEach(file => {
                var fpath = path.parse(file);
                if (fpath.ext.toLowerCase() === ".json") {
                    const fullfile = path.join(folder, file);
                    const json = fs.readFileSync(fullfile, { encoding: 'utf8' });
                    const tpl = JSON.parse(json);
                    let revision = undefined;
                    const stats = fs.statSync(fullfile);
                    if (stats.mtime) {
                        revision = stats.mtime.getTime() / 1000;
                    }
                    templates.set(fpath.name.toLowerCase(), { revision: revision, content: tpl });
                }
            });
        } else {
            throw new Error("The repository folder `" + folder + "` doesn't exist.");
        }
        return templates;
    }

    load() {
        try {
            if (this.folder !== undefined) {
                this.logger.info("Loading template from repository folder `"+ this.folder +"`...");
                this.templates = RepositoryService.getTemplates(this.folder);
            } else {
                this.templates = new Map();
            }
        } catch(error) {
            this.logger.error(error);
        }
    }

    store(template, templateId, revision = undefined) {
        if (templateId === undefined) {
            templateId = randomUUID();
        } else {
            templateId = sanitize(templateId);
        }
        if (this.folder !== undefined) {
            if (fs.existsSync(this.folder)) {
                const fullfile = path.join(this.folder, templateId + '.json');
                fs.writeFileSync(fullfile, JSON.stringify(template));
            } else {
                throw new Error("The repository folder `" + this.folder + "` doesn't exist.");
            }
        }
        if (revision == undefined) {
            revision = new Date().getTime() / 1000;
        }
        this.templates.set(templateId.toLowerCase(), {revision: revision, content: template});
        return templateId;
    }

    get(templateId, revision = undefined) {
        if (this.templates) {
            const tpl = this.templates.get(templateId.toLowerCase());
            if (tpl !== undefined) {
                if (revision == undefined || tpl.revision >= revision) {
                    return tpl.content;
                }
            }
        } else {
            this.logger.error("The template list is not initialized.");
        }

        return undefined;
    }

    getFields(templateId) {
        const template = this.get(templateId);
        if (template === null) {
            return undefined;
        }

        let fields = [];
        if (template.sides.front) {
            fields = fields.concat(this.getFieldsFromCardSide(template.sides.front));
        }
        if (template.sides.back) {
            fields = fields.concat(this.getFieldsFromCardSide(template.sides.back));
        }
        return fields;
    }

    getFieldsFromCardSide(side) {
        return side.fields.filter(f => f.name !== undefined && f.name !== "").map(f => ({
            name: f.name,
            type: this.normalizeWorkerType(f.type),
            value: f.value
        }));
    }

    normalizeWorkerType(type) {
        return type;
    }

    /**
     * Templates of a provisioning bundle: loaded in memory only (never written to the repository folder), and the former bundle's
     * templates it no longer holds removed, in one step.
     */
    applyBundle(templates, removeIds) {
        if (!this.templates) {
            this.templates = new Map();
        }
        for (const id of removeIds) {
            this.templates.delete(id.toLowerCase());
        }
        for (const tpl of templates) {
            this.templates.set(tpl.id.toLowerCase(), { revision: tpl.revision, content: tpl.content });
        }
    }

    getAllIds() {
        return Array.from(this.templates.keys());
    }
}

module.exports = RepositoryService;