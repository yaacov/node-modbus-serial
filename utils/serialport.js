"use strict";

/**
 * Load the optional `serialport` package on demand.
 *
 * Keeping the literal `require("serialport")` inside a `try/catch` allows
 * static bundlers (such as `bun build --compile`) to build when the optional
 * dependency is omitted, while still bundling it when present and rethrowing
 * the original error at runtime if loading fails.
 *
 * @returns {Object} The `serialport` module exports.
 */
function requireSerialPort() {
    let serialport;
    let loadError;
    let hasError = false;

    try {
        serialport = require("serialport");
    } catch (err) {
        hasError = true;
        loadError = err;
    }

    if (hasError) {
        throw loadError;
    }

    return serialport;
}

module.exports = requireSerialPort;
