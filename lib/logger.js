/**
 * Simple Logger Utility
 * Standardizes logging with timestamps and log levels.
 */

const levels = {
    INFO: 'INFO',
    WARN: 'WARN',
    ERROR: 'ERROR',
    DEBUG: 'DEBUG'
};

class Logger {
    constructor(prefix = '') {
        this.prefix = prefix ? `[${prefix}] ` : '';
    }

    _format(level, message) {
        const timestamp = new Date().toISOString();
        return `[${timestamp}] ${level} ${this.prefix}${message}`;
    }

    info(message, ...args) {
        console.log(this._format(levels.INFO, message), ...args);
    }

    warn(message, ...args) {
        console.warn(this._format(levels.WARN, message), ...args);
    }

    error(message, error = null) {
        const msg = this._format(levels.ERROR, message);
        if (error) {
            console.error(msg, error);
        } else {
            console.error(msg);
        }
    }

    debug(message, ...args) {
        if (process.env.DEBUG === 'true') {
            console.debug(this._format(levels.DEBUG, message), ...args);
        }
    }
}

module.exports = new Logger();
module.exports.Logger = Logger;
