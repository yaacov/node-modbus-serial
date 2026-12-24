"use strict";

const expect = require("chai").expect;
const handlers = require("./../../servers/servertcp_handler");
require("./../../utils/buffer_bit")();

const ERROR = { modbusErrorCode: 2 };

// FC15: write 3 coils at address 5
const FC15 = Buffer.from("010f0005000301050000", "hex");
// FC16: write registers 5, 6 and 7
const FC16 = Buffer.from("011000050003060001000200030000", "hex");

function call(handler, request, vector) {
    const results = [];
    handler(request, vector, 1, function(err, response) {
        results.push(err || response.toString("hex", 2, 6));
    });

    // handlers with Promises answer in a later tick
    return new Promise(resolve => setTimeout(() => resolve(results), 20));
}

describe("Modbus server write errors", function() {
    describe("FC15 with setCoilArray", function() {
        it("should answer once with the values written", async function() {
            let written;
            const setCoilArray = (addr, values, unitID) => { written = [addr, values, unitID]; };
            expect(await call(handlers.forceMultipleCoils, FC15, { setCoilArray })).to.deep.equal(["00050003"]);
            expect(written).to.deep.equal([5, [true, false, true], 1]);
        });

        it("should report a synchronous error", async function() {
            const setCoilArray = () => { throw ERROR; };
            expect(await call(handlers.forceMultipleCoils, FC15, { setCoilArray })).to.deep.equal([ERROR]);
        });

        it("should report a rejected Promise", async function() {
            const setCoilArray = () => Promise.reject(ERROR);
            expect(await call(handlers.forceMultipleCoils, FC15, { setCoilArray })).to.deep.equal([ERROR]);
        });

        it("should wait for the callback", async function() {
            const success = (addr, values, unitID, cb) => { setImmediate(cb, null); };
            const failure = (addr, values, unitID, cb) => { setImmediate(cb, ERROR); };
            expect(await call(handlers.forceMultipleCoils, FC15, { setCoilArray: success })).to.deep.equal(["00050003"]);
            expect(await call(handlers.forceMultipleCoils, FC15, { setCoilArray: failure })).to.deep.equal([ERROR]);
        });
    });

    describe("FC16 with setRegister", function() {
        it("should answer once when all registers are written", async function() {
            const setRegister = () => {};
            expect(await call(handlers.writeMultipleRegisters, FC16, { setRegister })).to.deep.equal(["00050003"]);
        });

        it("should report an error of any register", async function() {
            const sync = addr => { if (addr === 7) throw ERROR; };
            const promise = async addr => { if (addr === 7) throw ERROR; };
            const callback = (addr, value, unitID, cb) => { cb(addr === 7 ? ERROR : null); };
            for (const setRegister of [sync, promise, callback]) {
                expect(await call(handlers.writeMultipleRegisters, FC16, { setRegister })).to.deep.equal([ERROR]);
            }
        });
    });

    describe("FC16 with setRegisterArray", function() {
        it("should answer once when all registers are written", async function() {
            const setRegisterArray = () => {};
            expect(await call(handlers.writeMultipleRegisters, FC16, { setRegisterArray })).to.deep.equal(["00050003"]);
        });
    });
});
