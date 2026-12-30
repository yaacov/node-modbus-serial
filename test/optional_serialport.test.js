"use strict";

const { execFileSync } = require("child_process");
const fs = require("fs");
const Module = require("module");
const path = require("path");
const expect = require("chai").expect;
const mockery = require("mockery");

const REPO_ROOT = path.join(__dirname, "..");
const HELPER_PATH = path.join("utils", "serialport.js");

function collectSourceFiles(relPath, out) {
    const absPath = path.join(REPO_ROOT, relPath);
    const stat = fs.statSync(absPath);
    if (stat.isDirectory()) {
        for (const entry of fs.readdirSync(absPath)) {
            collectSourceFiles(path.join(relPath, entry), out);
        }
    } else if (relPath.endsWith(".js")) {
        out.push(relPath);
    }
}

function stripComments(source) {
    return source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
}

function withSerialPortLoadError(errToThrow, fn) {
    const originalLoad = Module._load;
    Module._load = function(request, parent, isMain) {
        if (request === "serialport") {
            throw errToThrow;
        }
        return originalLoad.call(this, request, parent, isMain);
    };

    try {
        return fn();
    } finally {
        Module._load = originalLoad;
    }
}

describe("Optional serialport loading", function() {
    describe("utils/serialport helper", function() {
        it("should return the serialport module when available", function() {
            const fakeSerialPort = { SerialPort: function FakeSerialPort() {} };
            mockery.resetCache();
            mockery.enable({ warnOnReplace: false, useCleanCache: true, warnOnUnregistered: false });
            try {
                mockery.registerMock("serialport", fakeSerialPort);
                const requireSerialPort = require("../utils/serialport");
                expect(requireSerialPort()).to.equal(fakeSerialPort);
            } finally {
                mockery.deregisterAll();
                mockery.disable();
            }
        });

        it("should rethrow MODULE_NOT_FOUND errors unchanged when serialport is missing", function() {
            const requireSerialPort = require("../utils/serialport");
            const missingErr = new Error("Cannot find module 'serialport'");
            missingErr.code = "MODULE_NOT_FOUND";

            let caught = null;
            withSerialPortLoadError(missingErr, function() {
                try {
                    requireSerialPort();
                } catch (err) {
                    caught = err;
                }
            });

            expect(caught).to.equal(missingErr);
            expect(caught.code).to.equal("MODULE_NOT_FOUND");
        });

        it("should not swallow unexpected dependency-loading errors", function() {
            const requireSerialPort = require("../utils/serialport");
            const unexpectedErr = new Error("Unexpected native binding failure");
            unexpectedErr.code = "ERR_DLOPEN_FAILED";

            let caught = null;
            withSerialPortLoadError(unexpectedErr, function() {
                try {
                    requireSerialPort();
                } catch (err) {
                    caught = err;
                }
            });

            expect(caught).to.equal(unexpectedErr);
            expect(caught.code).to.equal("ERR_DLOPEN_FAILED");
        });
    });

    describe("centralized require invariant", function() {
        it("should keep require('serialport') centralized in utils/serialport.js", function() {
            const files = [];
            for (const entry of ["index.js", "apis", "ports", "servers", "utils", "worker"]) {
                collectSourceFiles(entry, files);
            }

            const directRequirePattern = /require\s*\(\s*["']serialport["']\s*\)/;
            const offenders = [];
            for (const relPath of files) {
                if (relPath === HELPER_PATH) {
                    continue;
                }
                const content = stripComments(fs.readFileSync(path.join(REPO_ROOT, relPath), "utf8"));
                if (directRequirePattern.test(content)) {
                    offenders.push(relPath);
                }
            }

            expect(
                offenders,
                "Expected all require('serialport') calls to go through utils/serialport.js"
            ).to.deep.equal([]);
        });
    });

    describe("runtime behavior without serialport", function() {
        it("should load exports, run TestPort, and fail only when serial APIs are called", function() {
            const script = [
                "\"use strict\";",
                "const assert = require(\"assert\");",
                "const Module = require(\"module\");",
                "const originalLoad = Module._load;",
                "Module._load = function(request, parent, isMain) {",
                "    if (request === \"serialport\") {",
                "        const err = new Error(\"Cannot find module 'serialport'\");",
                "        err.code = \"MODULE_NOT_FOUND\";",
                "        throw err;",
                "    }",
                "    return originalLoad.call(this, request, parent, isMain);",
                "};",
                "const ModbusRTU = require(" + JSON.stringify(path.join(REPO_ROOT, "index.js")) + ");",
                "assert.strictEqual(typeof ModbusRTU, \"function\");",
                "assert.strictEqual(ModbusRTU.default, ModbusRTU);",
                "assert.strictEqual(typeof ModbusRTU.TestPort, \"function\");",
                "assert.strictEqual(typeof ModbusRTU.TcpPort, \"function\");",
                "assert.strictEqual(typeof ModbusRTU.TcpRTUBufferedPort, \"function\");",
                "assert.strictEqual(typeof ModbusRTU.TelnetPort, \"function\");",
                "assert.strictEqual(typeof ModbusRTU.C701Port, \"function\");",
                "assert.strictEqual(typeof ModbusRTU.ServerTCP, \"function\");",
                "assert.strictEqual(typeof ModbusRTU.getPorts, \"function\");",
                "assert.strictEqual(ModbusRTU.RTUBufferedPort, undefined);",
                "assert.strictEqual(ModbusRTU.ServerSerial, undefined);",
                "const client = new ModbusRTU();",
                "for (const fn of [",
                "    () => ModbusRTU.getPorts(),",
                "    () => client.connectRTU(\"/dev/null\", {}),",
                "    () => client.connectRTUBuffered(\"/dev/null\", {}),",
                "    () => client.connectAsciiSerial(\"/dev/null\", {})",
                "]) {",
                "    assert.throws(fn, (err) => err && err.code === \"MODULE_NOT_FOUND\" && /serialport/.test(err.message));",
                "}",
                "async function main() {",
                "    const testClient = new ModbusRTU(new ModbusRTU.TestPort());",
                "    await new Promise((resolve, reject) => testClient.open((err) => err ? reject(err) : resolve()));",
                "    testClient.setID(1);",
                "    const testRead = await testClient.readHoldingRegisters(8, 3);",
                "    assert.deepStrictEqual(testRead.data, [0xa12b, 0xffff, 0xb21a]);",
                "    await new Promise((resolve) => testClient.close(resolve));",
                "    console.log(\"NO_SERIALPORT_OK\");",
                "}",
                "main().catch((err) => { console.error(err); process.exit(1); });"
            ].join("\n");

            const stdout = execFileSync(process.execPath, ["-e", script], {
                encoding: "utf8",
                timeout: 10000
            });
            expect(stdout.trim()).to.equal("NO_SERIALPORT_OK");
        });
    });
});
