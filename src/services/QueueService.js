const { randomUUID } = require("crypto");

/**
 * Basic implementation of a queue per template service.
 * Items are kept in a Map (O(1) lookup) and are always removed eventually:
 * - after being rendered (scheduleRemove, small delay to allow retries),
 * - or when never rendered, once older than QUEUE_ITEM_TTL seconds (default 1h).
 */
class QueueService {
    constructor(container) {
        this.container = container;
        this.logger = container.get('logger');
        this.queue = new Map();

        const ttl = parseInt(process.env.QUEUE_ITEM_TTL, 10);
        this.itemTtl = (Number.isInteger(ttl) && ttl > 0 ? ttl : 3600) * 1000;
        this.purgeTimer = setInterval(() => this.purgeExpired(), Math.min(this.itemTtl, 60000));
        // Do not keep the process alive only for the purge timer
        this.purgeTimer.unref();
    }

    add(templateId, credential, context) {
        var item = {
            id: randomUUID(),
            templateId: templateId,
            credential: credential,
            context: context,
            removing: false,
            created: Date.now()
        };
        this.queue.set(item.id, item);
        return item.id;
    }

    get(templateId, itemId) {
        const item = this.queue.get(itemId);
        return (item !== undefined && item.templateId == templateId) ? item : undefined;
    }

    scheduleRemove(templateId, itemId, timeout) {
        var item = this.get(templateId, itemId);
        if (item === undefined) {
            return;
        }
        item.removing = true;
        const timer = setTimeout(() => {
            this.remove(templateId, itemId);
        }, timeout);
        timer.unref();
    }

    remove(templateId, itemId) {
        if (this.get(templateId, itemId) !== undefined) {
            this.queue.delete(itemId);
        }
    }

    purgeExpired(now = Date.now()) {
        let purged = 0;
        for (const [id, item] of this.queue) {
            if (now - item.created > this.itemTtl) {
                this.queue.delete(id);
                purged++;
            }
        }
        if (purged > 0) {
            this.logger.info(`${purged} expired item(s) purged from the queue.`);
        }
        return purged;
    }

    get size() {
        return this.queue.size;
    }
}

module.exports = QueueService;
